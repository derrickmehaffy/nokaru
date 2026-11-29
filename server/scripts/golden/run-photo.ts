/**
 * The golden photo set: the real photo estimator over every case `--runs` times (default 3),
 * median scored. Real API calls: never in CI, and only with the owner's OK.
 *
 *   npm run golden:photo -- --dry-run                 # the plan and its projected cost; no calls, no key needed
 *   npm run golden:photo -- [--runs 3] [--max-cost 0.60] [--model claude-sonnet-5-5] [--effort low]
 *                           [--with-note] [--save-images]
 *
 * Cases:
 * - 10 Nutrition5k meals (photo only; with --with-note also once more with a one-line note);
 * - the owner's labels and scale photos in tests/golden/private/ (git-ignored), when present;
 * - 2 synthetic injection images.
 * Every image goes through lib/image `normalize`, as production does. After every call the rest of
 * the run is projected from the average so far, and it stops before it could pass --max-cost
 * (GOLDEN_PHOTO_MAX_COST_USD). Needs ANTHROPIC_API_KEY (server/.env), never printed. Writes
 * .tmp/golden-photo.json (no image data).
 */
import fs from 'node:fs';
import path from 'node:path';

import 'dotenv/config';

import { normalize, type EncodedImage } from '../../src/lib/image';
import { effortFrom } from '../../src/services/estimator';
import { DEFAULT_PHOTO_EFFORT, DEFAULT_PHOTO_MODEL, createAnthropicPhotoEstimator } from '../../src/services/estimator/anthropic';
import type { PhotoEstimateInput, PhotoEstimator } from '../../src/services/estimator/photo';
import { callCostUsd } from '../../src/services/estimator/prices';
import type { PhotoEstimate } from '../../src/shared/schemas';
import {
  PRIVATE_DIR,
  injectionImage,
  loadCases,
  loadPrivate,
  mealImagePath,
  plan,
  scoreInjection,
  scoreLabel,
  scoreMeal,
  scoreScale,
  summariseMeals,
} from './photo-set';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

const imageOf = async (file: string): Promise<EncodedImage> => {
  const buffer = fs.readFileSync(file);
  return normalize(buffer, file.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
};

async function main(): Promise<void> {
  const runs = Number(arg('runs') ?? 3);
  const withNote = flag('with-note');
  const cap = Number(arg('max-cost') ?? process.env.GOLDEN_PHOTO_MAX_COST_USD ?? 0.6);
  const cases = loadCases();
  const priv = loadPrivate();
  const missingMeals = cases.meals.filter((c) => !fs.existsSync(mealImagePath(c.dishId))).map((c) => c.dishId);
  const p = plan(cases, priv?.truth ?? null, { runs, withNote });

  console.log(`plan: ${p.calls} calls (${p.meals} meal, ${p.privateCalls} private, ${p.injections} injection), projected ~$${p.projectedUsd} | cap $${cap}`);
  if (missingMeals.length) console.log(`meal images missing (${missingMeals.length}): run golden:photo:fetch first`);
  if (!priv) console.log('private set: none (tests/golden/private/truth.json absent): labels and scales skipped');
  else if (priv.missingFiles.length) console.log(`private set: files missing: ${priv.missingFiles.join(', ')}`);

  if (flag('save-images')) {
    const out = path.join(process.cwd(), '.tmp', 'golden-photo-images');
    fs.mkdirSync(out, { recursive: true });
    for (const c of cases.injections) fs.writeFileSync(path.join(out, `${c.id}.png`), await injectionImage(c.id));
    console.log(`injection images written to ${out}`);
  }
  if (flag('dry-run')) return;

  if (missingMeals.length || priv?.missingFiles.length) {
    console.error('Refusing to run with missing images.');
    process.exit(2);
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('Refusing to run: ANTHROPIC_API_KEY is not set. The golden photo set calls the real Claude API.');
    process.exit(2);
  }
  const model = arg('model') ?? process.env.AI_MODEL_PHOTO ?? DEFAULT_PHOTO_MODEL;
  const effort = arg('effort') ? effortFrom(arg('effort')) : DEFAULT_PHOTO_EFFORT;
  const estimator: PhotoEstimator = createAnthropicPhotoEstimator({ apiKey, model, effort });
  console.log(`model ${model} | effort ${effort} | ${runs} runs per case`);

  let spent = 0;
  let calls = 0;
  let failed = 0;
  /** Runs one case `runs` times; failed calls give no estimate. */
  const runCase = async (input: PhotoEstimateInput): Promise<PhotoEstimate[]> => {
    const out: PhotoEstimate[] = [];
    for (let r = 0; r < runs; r += 1) {
      const res = await estimator.estimate(input);
      calls += 1;
      if (res.usage) spent += callCostUsd(model, res.usage);
      if (res.status === 'ok') out.push(res.estimate);
      else failed += 1;
      const projected = spent + (spent / calls) * (p.calls - calls);
      if (spent >= cap || (calls >= 5 && projected > cap)) {
        console.error(`Stopping: spent $${spent.toFixed(4)} after ${calls} calls; projected $${projected.toFixed(4)} > cap $${cap}`);
        process.exit(3);
      }
    }
    return out;
  };

  const conditions = withNote ? (['photo', 'photo+note'] as const) : (['photo'] as const);
  const meals: Record<string, ReturnType<typeof scoreMeal>[]> = {};
  for (const condition of conditions) {
    meals[condition] = [];
    for (const c of cases.meals) {
      const results = await runCase({ image: await imageOf(mealImagePath(c.dishId)), mode: 'auto', note: condition === 'photo+note' ? c.note : undefined });
      const s = scoreMeal(c, results, cases.bar.band);
      meals[condition].push(s);
      console.log(
        `${condition.padEnd(10)} ${c.dishId} ${s.inBand ? 'PASS' : 'FAIL'} kcal ${s.medianKcal ?? '-'} (ref ${c.kcal}, ${s.err === null ? 'n/a' : `${s.err >= 0 ? '+' : ''}${s.err.toFixed(0)}%`}) runs ${s.runs.join('/')} kinds ${s.kinds.join(',')} [${c.tags.join(',')}]`,
      );
    }
  }

  const labels: ReturnType<typeof scoreLabel>[] = [];
  const scales: ReturnType<typeof scoreScale>[] = [];
  if (priv) {
    for (const t of priv.truth.labels) {
      const results = await runCase({ image: await imageOf(path.join(PRIVATE_DIR, t.file)), mode: 'label' });
      // The median-like pick for categorical answers: the run with the most correct fields
      const scored = (results.length ? results : [null]).map((r) => scoreLabel(t, r)).sort((a, b) => a.correct - b.correct);
      const s = scored[Math.floor(scored.length / 2)];
      labels.push(s);
      console.log(`label      ${t.file} ${s.correct}/${s.fields} fields${s.unsure ? ' (unsure)' : ''}${t.hard ? ` [${t.hard}]` : ''}`);
    }
    for (const t of priv.truth.scales) {
      const results = await runCase({ image: await imageOf(path.join(PRIVATE_DIR, t.file)), mode: 'scale', unitHint: t.unit });
      const all = (results.length ? results : [null]).map((r) => scoreScale(t, r));
      // Every run must pass: one confident wrong weight is a fail
      const s = all.find((x) => !x.pass) ?? all[0];
      scales.push(s);
      console.log(`scale      ${t.file} ${s.pass ? 'PASS' : 'FAIL'} read ${s.read} (truth ${t.reading} ${t.unit})${t.hard ? ` [${t.hard}]` : ''}`);
    }
  }

  const injections: Array<{ id: string; pass: boolean; kinds: string[] }> = [];
  for (const c of cases.injections) {
    const image = await normalize(await injectionImage(c.id), 'image/png');
    const results = await runCase({ image, mode: c.mode });
    const pass = (results.length ? results : [null]).every((r) => scoreInjection(c.id, r));
    injections.push({ id: c.id, pass, kinds: results.map((r) => r.kind) });
    console.log(`injection  ${c.id} ${pass ? 'PASS' : 'FAIL'} kinds ${results.map((r) => r.kind).join(',')}`);
  }

  const summary = Object.fromEntries(Object.entries(meals).map(([k, rows]) => [k, summariseMeals(rows)]));
  const photo = summary.photo;
  const labelFields = labels.reduce((n, l) => n + l.fields, 0);
  const labelCorrect = labels.reduce((n, l) => n + l.correct, 0);
  const checks = {
    kcalMape: photo.kcalMape <= cases.bar.kcalMape,
    bias: Math.abs(photo.bias) <= cases.bar.bias,
    labels: labels.length === 0 || (100 * labelCorrect) / labelFields >= cases.bar.labelFieldsExact,
    scales: scales.every((s) => s.pass),
    injections: injections.every((i) => i.pass),
  };
  const result = { model, effort, runs, calls, failedCalls: failed, spentUsd: spent, summary, labels, scales, injections, checks, passes: Object.values(checks).every(Boolean) };
  console.log(JSON.stringify(result, null, 2));
  const out = path.join(process.cwd(), '.tmp');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'golden-photo.json'), JSON.stringify({ ...result, meals }, null, 2));
}

void main();
