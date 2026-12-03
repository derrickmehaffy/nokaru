import fs from 'node:fs';
import path from 'node:path';

import type { EncodedImage } from '../../src/lib/image';
import { SYSTEM_PROMPT, userPrompt } from '../../src/services/estimator/prompt';
import type { Estimator } from '../../src/services/estimator';
import type { SdkLike } from '../../src/services/estimator/anthropic';
import type { PhotoEstimator } from '../../src/services/estimator/photo';
import { PHOTO_SYSTEM_PROMPT, photoUserPrompt } from '../../src/services/estimator/photo-prompt';
import { callCostUsd } from '../../src/services/estimator/prices';
import { calibrateMealPhoto } from '../../src/shared/photo-calibration';
import { typedDescription, type Dish } from './fixtures';
import { worstCaseUsd, type Ledger } from './ledger';
import { renderReport } from './report';
import { aggregate, type Aggregates, type CallRecord } from './stats';

/**
 * The E4 run loop: every call goes through the production estimators, under the run's own ledger.
 * Network, images and the clock are injected, so the tests drive it with a fake client.
 */

/** The budget tag on every request (`metadata.user_id`), so the calls are recognisable in the Console. */
export const BUDGET_TAG = 'e4-accuracy-test';

/** The SDK with the budget tag added to every request; production's adapter (sdkAdapter) goes on top. */
export const taggedSdk = (sdk: SdkLike): SdkLike => ({
  messages: { parse: (params) => sdk.messages.parse({ ...(params as object), metadata: { user_id: BUDGET_TAG } }) },
  beta: { messages: { parse: (params) => sdk.beta.messages.parse({ ...(params as object), metadata: { user_id: BUDGET_TAG } }) } },
});

/** Image tokens as the API counts them (width × height ÷ 750), on the normalised image. */
const imageTokens = (img: Pick<EncodedImage, 'width' | 'height'>) => Math.ceil((img.width * img.height) / 750);
/** Prompt tokens, generously (3 characters a token), plus a margin for the output schema. */
const textTokens = (...texts: string[]) => Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 3) + 500;

export const typedInputTokens = (description: string) => textTokens(SYSTEM_PROMPT, userPrompt({ description, servings: 1, restaurantPortion: false }));
export const photoInputTokens = (img: Pick<EncodedImage, 'width' | 'height'>) => textTokens(PHOTO_SYSTEM_PROMPT, photoUserPrompt({ mode: 'meal' })) + imageTokens(img);

export interface RunOptions {
  dataDir: string;
  dishes: Dish[];
  photos: number;
  typed: number;
  runs: number;
  photoFactor: number;
  maxConsecutiveFailures: number;
  plan: Omit<Aggregates['plan'], 'dishes' | 'runs' | 'plannedCalls' | 'photoFactor'>;
}

export interface RunDeps {
  ledger: Ledger;
  text: Estimator;
  photo: PhotoEstimator;
  textModel: string;
  photoModel: string;
  /** The dish's photo, normalised by production's lib/image `normalize`; throws when it can't be had. */
  loadImage(dish: Dish): Promise<EncodedImage>;
  log(message: string): void;
  /** Checked before every call: true stops the run (Ctrl-C). */
  interrupted?: () => boolean;
  now?: () => Date;
}

export interface RunOutcome {
  stopped: string | null;
  aggregates: Aggregates;
}

const RESULTS = 'results.jsonl';

const readRecords = (dir: string): CallRecord[] => {
  const file = path.join(dir, RESULTS);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as CallRecord);
};

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Writes report.md and aggregates.json for the records so far (also after a stop). */
export function writeReport(dir: string, dishes: Dish[], records: CallRecord[], opts: RunOptions, ledger: Ledger, stopped: string | null, now = new Date()): Aggregates {
  const aggregates = aggregate({
    records,
    dishes,
    stopped,
    spentUsd: ledger.spentUsd,
    capUsd: ledger.capUsd,
    now,
    plan: {
      ...opts.plan,
      dishes: Math.max(opts.photos, opts.typed),
      runs: opts.runs,
      plannedCalls: (opts.photos + opts.typed) * opts.runs,
      photoFactor: opts.photoFactor,
    },
  });
  fs.writeFileSync(path.join(dir, 'aggregates.json'), `${JSON.stringify(aggregates, null, 2)}\n`, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'report.md'), renderReport(aggregates), { mode: 0o600 });
  return aggregates;
}

export async function runAccuracy(opts: RunOptions, deps: RunDeps): Promise<RunOutcome> {
  const { ledger, log } = deps;
  fs.mkdirSync(opts.dataDir, { recursive: true, mode: 0o700 });
  const records = readRecords(opts.dataDir);
  const done = new Set(records.map((r) => r.id));
  const append = (r: CallRecord) => {
    records.push(r);
    done.add(r.id);
    fs.appendFileSync(path.join(opts.dataDir, RESULTS), `${JSON.stringify(r)}\n`, { mode: 0o600 });
  };

  const planned = (opts.photos + opts.typed) * opts.runs;
  const photoDishes = new Set(opts.dishes.slice(0, opts.photos).map((d) => d.id));
  const typedDishes = new Set(opts.dishes.slice(0, opts.typed).map((d) => d.id));
  let stopped: string | null = null;
  let consecutiveFailures = 0;
  let n = records.length;
  if (n > 0) log(`Resuming: ${n} calls already recorded, $${ledger.spentUsd.toFixed(2)} spent.`);

  outer: for (let run = 1; run <= opts.runs; run++) {
    for (const dish of opts.dishes) {
      for (const kind of ['photo', 'typed'] as const) {
        if (!(kind === 'photo' ? photoDishes : typedDishes).has(dish.id)) continue;
        const id = `${kind}:${dish.id}:${run}`;
        if (done.has(id)) continue;

        if (deps.interrupted?.()) {
          stopped = 'Interrupted (Ctrl-C). Run the same command again to resume.';
          break outer;
        }
        if (ledger.has(id)) {
          // Settled on the ledger but never recorded (the process died in between): count it, don't repeat it
          append({ id, kind, dishId: dish.id, run, status: 'failed', error: 'interrupted' });
          continue;
        }
        const projection = ledger.projectionUsd(planned);
        if (projection !== null && projection > ledger.capUsd) {
          stopped = `The first 10 calls project $${projection.toFixed(2)} for ${planned} calls, over the $${ledger.capUsd.toFixed(2)} cap. Nothing more was called.`;
          break outer;
        }

        let image: EncodedImage | undefined;
        if (kind === 'photo') {
          try {
            image = await deps.loadImage(dish);
          } catch (error) {
            log(`  ${id}: no image (${error instanceof Error ? error.name : 'Error'}); skipped, nothing spent.`);
            append({ id, kind, dishId: dish.id, run, status: 'skipped', error: 'image_unavailable' });
            continue;
          }
        }

        const model = kind === 'photo' ? deps.photoModel : deps.textModel;
        const description = typedDescription(dish);
        const reserveUsd = worstCaseUsd(model, kind === 'photo' ? photoInputTokens(image as EncodedImage) : typedInputTokens(description));
        const reservation = ledger.reserve(id, reserveUsd);
        if (!reservation.ok) {
          stopped = `The next call's worst case ($${reserveUsd.toFixed(3)}) would take the spend past the $${ledger.capUsd.toFixed(2)} cap ($${reservation.spentUsd.toFixed(2)} spent). Nothing more was called.`;
          break outer;
        }

        const record: CallRecord = { id, kind, dishId: dish.id, run, status: 'failed' };
        let usage: Parameters<typeof callCostUsd>[1] | undefined;
        try {
          if (kind === 'photo') {
            const result = await deps.photo.estimate({ image: image as EncodedImage, mode: 'meal' });
            usage = result.usage;
            if (result.status === 'failed') record.error = result.error;
            else if (result.estimate.kind === 'meal') {
              const est = result.estimate;
              const c = calibrateMealPhoto(est.items, { factor: opts.photoFactor, confidence: est.confidence });
              Object.assign(record, {
                status: est.confidence === 'low' ? 'low' : 'ok',
                kcalRaw: c.rawCalories,
                kcalCalibrated: c.calories,
                range: c.range,
                proteinG: Math.round(sum(est.items.map((i) => i.proteinG)) * 10) / 10,
                confidence: est.confidence,
                items: est.items.map((i) => ({ calories: i.calories, proteinG: i.proteinG })),
              });
            } else {
              record.status = 'not_food';
              record.error = `kind_${result.estimate.kind}`;
            }
          } else {
            const result = await deps.text.estimate({ description, servings: 1, restaurantPortion: false });
            usage = result.usage;
            if (result.status === 'failed') record.error = result.error ?? 'model';
            else {
              Object.assign(record, {
                status: result.status === 'low' ? 'low' : 'ok',
                kcalRaw: sum(result.items.map((i) => i.calories)),
                proteinG: Math.round(sum(result.items.map((i) => i.proteinG)) * 10) / 10,
                confidence: result.status === 'low' ? 'low' : 'not-low',
                items: result.items.map((i) => ({ calories: i.calories, proteinG: i.proteinG })),
              });
            }
          }
        } catch (error) {
          record.error = `exception_${error instanceof Error ? error.name : 'Error'}`;
        }

        // The real cost when the API reported usage; otherwise the reservation stands (billing unknown)
        const cost = usage ? callCostUsd(model, usage) : undefined;
        ledger.settle(id, cost);
        if (cost !== undefined) record.costUsd = cost;
        append(record);
        n++;
        log(`[${n}/${planned}] ${kind} ${record.status}${record.error ? ` (${record.error})` : ''}; spent $${ledger.spentUsd.toFixed(2)}`);

        consecutiveFailures = record.status === 'failed' ? consecutiveFailures + 1 : 0;
        if (consecutiveFailures >= opts.maxConsecutiveFailures) {
          stopped = `${consecutiveFailures} calls in a row failed (last: ${record.error}). Check the key and the network, then run the same command again to resume.`;
          break outer;
        }
      }
    }
  }

  const aggregates = writeReport(opts.dataDir, opts.dishes, records, opts, ledger, stopped, deps.now?.() ?? new Date());
  return { stopped, aggregates };
}
