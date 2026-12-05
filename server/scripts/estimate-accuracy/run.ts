/**
 * E4: an offline accuracy test of the meal estimator on public data (docs/ops/estimate-accuracy-e4.md).
 * The OWNER runs it by hand, with a separate key in the shell environment:
 *
 *   cd server && npx ts-node --transpile-only scripts/estimate-accuracy/run.ts [--data-dir ~/nokaru-e4-<date>]
 *     [--photos 100] [--typed 100] [--runs 3] [--cap 25] [--max-consecutive-failures 5]
 *
 * - Refuses CI, NODE_ENV=production, a missing ANTHROPIC_API_KEY, and a data directory inside the repo.
 * - Reads the key from the environment only and never prints or writes it. Loads no .env file, boots
 *   no Strapi, touches no database and reads no user data: only the committed public fixture.
 * - Its own ledger (ledger.json in the run directory) holds a hard $25 cap: each call reserves its
 *   worst case first and is refused past the cap; after 10 calls the projected total must be under it.
 * - Writes report.md and aggregates.json (aggregates only) in the run directory. On any stop it writes
 *   the partial report and exits 1; the same command resumes.
 */
import fs from 'node:fs';
import path from 'node:path';

import Anthropic from '@anthropic-ai/sdk';

import { MAX_IMAGE_BYTES, normalize, sniffType, type EncodedImage } from '../../src/lib/image';
import { createEstimator, errorInfo } from '../../src/services/estimator';
import { DEFAULT_PHOTO_EFFORT, DEFAULT_PHOTO_MODEL, DEFAULT_TEXT_EFFORT, DEFAULT_TEXT_MODEL, sdkAdapter, type SdkLike } from '../../src/services/estimator/anthropic';
import { createPhotoEstimator, type PhotoClientLike } from '../../src/services/estimator/photo';
import { DEFAULT_PHOTO_MEAL_FACTOR } from '../../src/shared/photo-calibration';
import { imageUrlOf, loadFixture, pickDishes, type Dish } from './fixtures';
import { dataDirRefusal, defaultDataDir, envRefusal, redact } from './guards';
import { HARD_CAP_USD, Ledger } from './ledger';
import { runAccuracy, taggedSdk } from './runner';

export interface Args {
  dataDir: string;
  photos: number;
  typed: number;
  runs: number;
  cap: number;
  maxConsecutiveFailures: number;
}

const INTS: Record<string, { key: keyof Args; min: number; max: number }> = {
  '--photos': { key: 'photos', min: 0, max: 100 },
  '--typed': { key: 'typed', min: 0, max: 100 },
  '--runs': { key: 'runs', min: 1, max: 5 },
  '--max-consecutive-failures': { key: 'maxConsecutiveFailures', min: 1, max: 50 },
};

/** The command line, or a message saying what is wrong with it. */
export function parseArgs(argv: string[], now = new Date()): Args | string {
  const args: Args = { dataDir: defaultDataDir(now), photos: 100, typed: 100, runs: 3, cap: HARD_CAP_USD, maxConsecutiveFailures: 5 };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) return `${flag} needs a value`;
    if (flag === '--data-dir') args.dataDir = path.resolve(value.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
    else if (flag === '--cap') {
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0 || n > HARD_CAP_USD) return `--cap must be a number above 0 and at most ${HARD_CAP_USD}`;
      args.cap = n;
    } else if (INTS[flag]) {
      const { key, min, max } = INTS[flag];
      const n = Number(value);
      if (!Number.isInteger(n) || n < min || n > max) return `${flag} must be a whole number from ${min} to ${max}`;
      (args[key] as number) = n;
    } else return `Unknown option ${flag}`;
  }
  if (args.photos + args.typed === 0) return 'Nothing to run: --photos and --typed are both 0';
  return args;
}

export interface MainDeps {
  /** An SDK client for the key (the real Anthropic SDK by default; tests pass a fake). */
  makeSdk?: (apiKey: string, timeoutMs: number) => SdkLike;
  /** Fetches a URL's bytes (global fetch by default). */
  fetchBytes?: (url: string) => Promise<Buffer>;
  out?: (line: string) => void;
  err?: (line: string) => void;
  interrupted?: () => boolean;
  now?: () => Date;
}

const realSdk = (apiKey: string, timeoutMs: number): SdkLike => new Anthropic({ apiKey, maxRetries: 1, timeout: timeoutMs }) as unknown as SdkLike;

const realFetch = async (url: string): Promise<Buffer> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: 'error' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > MAX_IMAGE_BYTES) throw new Error('image too large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('image too large');
  return buf;
};

/** Runs E4. Returns the exit code: 0 done, 1 stopped early (partial report written), 2 refused to start. */
export async function main(argv: string[], env: NodeJS.ProcessEnv, deps: MainDeps = {}): Promise<number> {
  const key = env.ANTHROPIC_API_KEY;
  // Everything printed passes through redact: nothing is meant to carry the key, this makes sure
  const out = (line: string) => (deps.out ?? ((l: string) => process.stdout.write(`${l}\n`)))(redact(line, key));
  const err = (line: string) => (deps.err ?? ((l: string) => process.stderr.write(`${l}\n`)))(redact(line, key));

  const refusal = envRefusal(env);
  if (refusal) {
    err(`E4 refused to start: ${refusal}`);
    return 2;
  }
  const args = parseArgs(argv, deps.now?.());
  if (typeof args === 'string') {
    err(`E4 refused to start: ${args}`);
    return 2;
  }
  const dirRefusal = dataDirRefusal(args.dataDir);
  if (dirRefusal) {
    err(`E4 refused to start: ${dirRefusal}`);
    return 2;
  }

  let fixture;
  try {
    fixture = loadFixture();
  } catch (error) {
    err(`E4 refused to start: ${error instanceof Error ? error.message : 'the fixture could not be read'}`);
    return 2;
  }
  const dishes = pickDishes(fixture.dishes, Math.max(args.photos, args.typed));

  fs.mkdirSync(args.dataDir, { recursive: true, mode: 0o700 });
  const ledger = Ledger.open(path.join(args.dataDir, 'ledger.json'), args.cap);

  const makeSdk = deps.makeSdk ?? realSdk;
  const onError = (info: { name: string; status?: number }) => err(`  API error: ${info.name}${info.status ? ` ${info.status}` : ''}`);
  // Production's adapter (fallbacks on for models that have them) over the tagged SDK; production's
  // timeouts (30 s text, 60 s photo) and one retry
  const textAdapter = sdkAdapter(taggedSdk(makeSdk(key as string, 30_000)), DEFAULT_TEXT_MODEL);
  const photoAdapter = sdkAdapter(taggedSdk(makeSdk(key as string, 60_000)), DEFAULT_PHOTO_MODEL);
  const text = createEstimator({ client: textAdapter.client, model: DEFAULT_TEXT_MODEL, effort: DEFAULT_TEXT_EFFORT, formatFor: textAdapter.formatFor as never, onError });
  const photo = createPhotoEstimator({
    client: photoAdapter.client as unknown as PhotoClientLike,
    model: DEFAULT_PHOTO_MODEL,
    effort: DEFAULT_PHOTO_EFFORT,
    formatFor: photoAdapter.formatFor as never,
    onError,
  });

  const fetchBytes = deps.fetchBytes ?? realFetch;
  const imageDir = path.join(args.dataDir, 'images');
  const loadImage = async (dish: Dish): Promise<EncodedImage> => {
    const file = path.join(imageDir, `${dish.id}.png`);
    let buf: Buffer;
    if (fs.existsSync(file)) buf = fs.readFileSync(file);
    else {
      buf = await fetchBytes(imageUrlOf(fixture, dish.id));
      if (sniffType(buf) !== 'png') throw new Error('not a PNG');
      fs.mkdirSync(imageDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, buf, { mode: 0o600 });
    }
    return normalize(buf, 'image/png');
  };

  out(`E4: ${args.photos} photos + ${args.typed} typed meals × ${args.runs} runs = ${(args.photos + args.typed) * args.runs} calls, cap $${ledger.capUsd.toFixed(2)}.`);
  out(`Run directory: ${args.dataDir}`);

  let outcome;
  try {
    outcome = await runAccuracy(
      {
        dataDir: args.dataDir,
        dishes,
        photos: args.photos,
        typed: args.typed,
        runs: args.runs,
        photoFactor: DEFAULT_PHOTO_MEAL_FACTOR,
        maxConsecutiveFailures: args.maxConsecutiveFailures,
        plan: { photoModel: DEFAULT_PHOTO_MODEL, textModel: DEFAULT_TEXT_MODEL, photoEffort: DEFAULT_PHOTO_EFFORT, textEffort: DEFAULT_TEXT_EFFORT },
      },
      { ledger, text, photo, textModel: DEFAULT_TEXT_MODEL, photoModel: DEFAULT_PHOTO_MODEL, loadImage, log: out, interrupted: deps.interrupted, now: deps.now }
    );
  } catch (error) {
    const info = errorInfo(error);
    err(`E4 stopped on an unexpected error (${info.name}). Spent so far: $${ledger.spentUsd.toFixed(2)}. Run the same command again to resume.`);
    return 1;
  }

  out(`Spent $${ledger.spentUsd.toFixed(2)} of $${ledger.capUsd.toFixed(2)}.`);
  out(`Report: ${path.join(args.dataDir, 'report.md')} and aggregates.json. Share only those two files.`);
  if (outcome.stopped) {
    err(`E4 stopped early: ${outcome.stopped}`);
    err('A partial report was written.');
    return 1;
  }
  out('E4 finished.');
  return 0;
}

if (require.main === module) {
  let interrupted = false;
  process.on('SIGINT', () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    process.stderr.write('Stopping after the current call (Ctrl-C again to quit at once)...\n');
  });
  main(process.argv.slice(2), process.env, { interrupted: () => interrupted }).then(
    (code) => process.exit(code),
    () => {
      process.stderr.write('E4 failed to run.\n');
      process.exit(1);
    }
  );
}
