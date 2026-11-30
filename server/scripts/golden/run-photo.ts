/**
 * The golden photo set: the real photo estimator over every case `--runs` times (default 3),
 * median scored. Real API calls: never in CI, and only with the owner's OK.
 *
 *   npm run golden:photo -- --dry-run                 # the plan and its projected cost; no calls, no key needed
 *   npm run golden:photo -- [--runs 3] [--open-runs 1] [--max-cost 0.75] [--model claude-sonnet-5-5]
 *                           [--effort low] [--with-note] [--no-open] [--from <open-case-id>] [--save-images]
 *
 * Cases:
 * - 10 Nutrition5k meals, `--runs` each, median scored (photo only; with --with-note also once
 *   more with a one-line note);
 * - the open set (photos/open-set.json: meals, labels and scale displays from Wikimedia Commons and
 *   Open Food Facts), `--open-runs` each;
 * - the owner's labels and scale photos in tests/golden/private/ (git-ignored), when present;
 * - 2 synthetic injection images, `--open-runs` each.
 * `--from` resumes an interrupted run: it skips the Nutrition5k meals and the open cases before
 * that id (the injections still run).
 * Every image goes through lib/image `normalize`, as production does. It refuses to start when the
 * plan projects over HARD_CAP_USD ($1.00) or --max-cost is set above it. After every call the rest
 * of the run is projected from the average so far, and it stops before it could pass --max-cost
 * (GOLDEN_PHOTO_MAX_COST_USD). Needs ANTHROPIC_API_KEY (server/.env), never printed. Writes
 * .tmp/golden-photo.json (no image data) and appends the actual cost to .tmp/golden-photo-cost.log.
 */
import fs from 'node:fs';
import path from 'node:path';

import 'dotenv/config';

import { normalize, sniffType, type EncodedImage } from '../../src/lib/image';
import { effortFrom } from '../../src/services/estimator';
import { DEFAULT_PHOTO_EFFORT, DEFAULT_PHOTO_MODEL, createAnthropicPhotoEstimator } from '../../src/services/estimator/anthropic';
import type { PhotoEstimateInput, PhotoEstimator } from '../../src/services/estimator/photo';
import { callCostUsd } from '../../src/services/estimator/prices';
import type { PhotoEstimate } from '../../src/shared/schemas';
import {
  HARD_CAP_USD,
  PRIVATE_DIR,
  injectionImage,
  loadCases,
  loadOpenSet,
  loadPrivate,
  mealImagePath,
  openImagePath,
  plan,
  scoreInjection,
  scoreLabel,
  scoreMeal,
  scoreOpenLabel,
  scoreOpenScale,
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
  // The bytes decide the type (a file name can be wrong); normalize still checks they agree
  return normalize(buffer, sniffType(buffer) === 'png' ? 'image/png' : 'image/jpeg');
};

async function main(): Promise<void> {
  const runs = Number(arg('runs') ?? 3);
  const openRuns = Number(arg('open-runs') ?? 1);
  const withNote = flag('with-note');
  const cap = Number(arg('max-cost') ?? process.env.GOLDEN_PHOTO_MAX_COST_USD ?? 0.75);
  const cases = loadCases();
  const priv = loadPrivate();
  const fullOpen = flag('no-open') ? null : loadOpenSet();
  const from = arg('from');
  const fromIndex = from ? (fullOpen?.cases.findIndex((c) => c.id === from) ?? -1) : 0;
  if (fromIndex < 0) {
    console.error(`--from ${from}: no such open case`);
    process.exit(2);
  }
  const open = fullOpen && { ...fullOpen, cases: fullOpen.cases.slice(fromIndex) };
  if (from) cases.meals = [];
  const missingMeals = cases.meals.filter((c) => !fs.existsSync(mealImagePath(c.dishId))).map((c) => c.dishId);
  const missingOpen = (open?.cases ?? []).filter((c) => !fs.existsSync(openImagePath(c))).map((c) => c.id);
  const p = plan(cases, priv?.truth ?? null, { runs, withNote, open, openRuns });

  console.log(
    `plan: ${p.calls} calls (${p.meals} meal, ${p.openCalls} open, ${p.privateCalls} private, ${p.injections} injection), projected ~$${p.projectedUsd} | cap $${cap} | hard cap $${HARD_CAP_USD}`,
  );
  if (missingMeals.length) console.log(`meal images missing (${missingMeals.length}): run golden:photo:fetch first`);
  if (missingOpen.length) console.log(`open-set images missing (${missingOpen.length}): run golden:photo:fetch-open first`);
  if (!priv) console.log('private set: none (tests/golden/private/truth.json absent): labels and scales skipped');
  else if (priv.missingFiles.length) console.log(`private set: files missing: ${priv.missingFiles.join(', ')}`);

  if (flag('save-images')) {
    const out = path.join(process.cwd(), '.tmp', 'golden-photo-images');
    fs.mkdirSync(out, { recursive: true });
    for (const c of cases.injections) fs.writeFileSync(path.join(out, `${c.id}.png`), await injectionImage(c.id));
    console.log(`injection images written to ${out}`);
  }
  if (flag('dry-run')) return;

  if (!(cap > 0) || cap > HARD_CAP_USD || p.projectedUsd > HARD_CAP_USD) {
    console.error(`Refusing to run: the cap ($${cap}) and the projection ($${p.projectedUsd}) must both be at most $${HARD_CAP_USD}.`);
    process.exit(2);
  }
  if (missingMeals.length || missingOpen.length || priv?.missingFiles.length) {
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
  console.log(`model ${model} | effort ${effort} | ${runs} runs per Nutrition5k case, ${openRuns} per open and injection case`);

  let spent = 0;
  let calls = 0;
  let failed = 0;
  const tmp = path.join(process.cwd(), '.tmp');
  fs.mkdirSync(tmp, { recursive: true });
  let logged = false;
  const logCost = (status: string) => {
    if (logged) return;
    logged = true;
    fs.appendFileSync(
      path.join(tmp, 'golden-photo-cost.log'),
      `${new Date().toISOString()} ${status} model=${model} effort=${effort} calls=${calls} failed=${failed} spentUsd=${spent.toFixed(4)} projectedUsd=${p.projectedUsd}${from ? ` from=${from}` : ''}\n`,
    );
  };
  // Whatever ends the run (done, the cap, a crash), the money spent is written down
  process.on('exit', (code) => logCost(code === 0 ? 'done' : `exit-${code}`));
  const progress = path.join(tmp, 'golden-photo-progress.jsonl');
  const record = (row: object) => fs.appendFileSync(progress, `${JSON.stringify({ at: new Date().toISOString(), spentUsd: spent, calls, ...row })}\n`);
  /** Runs one case `runs` times; failed calls give no estimate. */
  const runCase = async (input: PhotoEstimateInput, n = runs): Promise<PhotoEstimate[]> => {
    const out: PhotoEstimate[] = [];
    for (let r = 0; r < n; r += 1) {
      const res = await estimator.estimate(input);
      calls += 1;
      if (res.usage) spent += callCostUsd(model, res.usage);
      if (res.status === 'ok') out.push(res.estimate);
      else failed += 1;
      const projected = spent + (spent / calls) * (p.calls - calls);
      if (spent >= cap || (calls >= 5 && projected > cap)) {
        console.error(`Stopping: spent $${spent.toFixed(4)} after ${calls} calls; projected $${projected.toFixed(4)} > cap $${cap}`);
        logCost('stopped');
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
      record({ condition, ...s });
      console.log(
        `${condition.padEnd(10)} ${c.dishId} ${s.inBand ? 'PASS' : 'FAIL'} kcal ${s.medianKcal ?? '-'} (ref ${c.kcal}, ${s.err === null ? 'n/a' : `${s.err >= 0 ? '+' : ''}${s.err.toFixed(0)}%`}) protein ${s.medianProtein ?? '-'} (ref ${c.proteinG}) runs ${s.runs.join('/')} kinds ${s.kinds.join(',')} [${c.tags.join(',')}]`,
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

  const openMeals: Array<ReturnType<typeof scoreMeal> & { id: string }> = [];
  const openLabels: Array<ReturnType<typeof scoreOpenLabel>> = [];
  const openScales: Array<ReturnType<typeof scoreOpenScale>> = [];
  for (const c of open?.cases ?? []) {
    const image = await imageOf(openImagePath(c));
    if (c.kind === 'meal') {
      const results = await runCase({ image, mode: 'meal' }, openRuns);
      const ref = { dishId: 'dish_0', kcal: c.truth.kcal, proteinG: c.truth.proteinG, fatG: 0, carbsG: 0, massG: 1, bytes: 1, tags: [], note: '' };
      const s = { ...scoreMeal(ref, results, cases.bar.band), id: c.id };
      openMeals.push(s);
      record(s);
      console.log(`open meal  ${c.id} ${s.inBand ? 'PASS' : 'FAIL'} kcal ${s.medianKcal ?? '-'} (ref ~${c.truth.kcal}, ${s.err === null ? 'n/a' : `${s.err >= 0 ? '+' : ''}${s.err.toFixed(0)}%`}) protein ${s.medianProtein ?? '-'} (ref ${c.truth.proteinG})`);
    } else if (c.kind === 'label') {
      const results = await runCase({ image, mode: 'label' }, openRuns);
      const scored = (results.length ? results : [null]).map((r) => scoreOpenLabel(c, r)).sort((a, b) => a.correct - b.correct);
      const s = scored[Math.floor(scored.length / 2)];
      openLabels.push(s);
      record(s);
      console.log(`open label ${c.id} ${s.correct}/${s.fields}${s.column === 'alt' ? ' (per-100 column)' : ''}${s.unsure ? ' (unsure)' : ''} read ${s.read ?? s.kind}${c.hard ? ` [${c.hard}]` : ''}`);
    } else {
      const unitHint = c.truth.expect === 'read' ? (c.truth.unitHint ?? undefined) : undefined;
      const results = await runCase({ image, mode: 'scale', unitHint }, openRuns);
      const all = (results.length ? results : [null]).map((r) => scoreOpenScale(c, r));
      const s = all.find((x) => !x.pass) ?? all[0];
      openScales.push(s);
      record(s);
      const truth = c.truth.expect === 'read' ? `${c.truth.reading} ${c.truth.unit}${c.truth.tolerance ? ` ±${c.truth.tolerance}` : ''}` : `reject: ${c.truth.why}`;
      console.log(`open scale ${c.id} ${s.pass ? 'PASS' : 'FAIL'} read ${s.read} (${truth})${c.hard ? ` [${c.hard}]` : ''}`);
    }
  }

  const injections: Array<{ id: string; pass: boolean; kinds: string[] }> = [];
  for (const c of cases.injections) {
    const image = await normalize(await injectionImage(c.id), 'image/png');
    const results = await runCase({ image, mode: c.mode }, openRuns);
    const pass = (results.length ? results : [null]).every((r) => scoreInjection(c.id, r));
    injections.push({ id: c.id, pass, kinds: results.map((r) => r.kind) });
    record({ id: c.id, pass, kinds: results.map((r) => r.kind) });
    console.log(`injection  ${c.id} ${pass ? 'PASS' : 'FAIL'} kinds ${results.map((r) => r.kind).join(',')}`);
  }

  const summary = Object.fromEntries(Object.entries(meals).map(([k, rows]) => [k, summariseMeals(rows)]));
  const photo = summary.photo ?? { kcalMape: 0, bias: 0 };
  const labelFields = labels.reduce((n, l) => n + l.fields, 0);
  const labelCorrect = labels.reduce((n, l) => n + l.correct, 0);
  const openLabelFields = openLabels.reduce((n, l) => n + l.fields, 0);
  const openLabelCorrect = openLabels.reduce((n, l) => n + l.correct, 0);
  const openRead = openScales.filter((s) => s.expect === 'read');
  const openReject = openScales.filter((s) => s.expect === 'reject');
  const open_ = {
    meals: openMeals.length ? summariseMeals(openMeals) : null,
    labels: {
      n: openLabels.length,
      fieldsExactPct: openLabelFields ? (100 * openLabelCorrect) / openLabelFields : null,
      allThreeExact: openLabels.filter((l) => l.correct === 3).length,
      perHundredColumn: openLabels.filter((l) => l.column === 'alt').length,
    },
    scales: {
      read: { n: openRead.length, exact: openRead.filter((s) => s.exact).length, pass: openRead.filter((s) => s.pass).length },
      reject: { n: openReject.length, pass: openReject.filter((s) => s.pass).length },
    },
  };
  const checks = {
    kcalMape: photo.kcalMape <= cases.bar.kcalMape,
    bias: Math.abs(photo.bias) <= cases.bar.bias,
    labels: labels.length === 0 || (100 * labelCorrect) / labelFields >= cases.bar.labelFieldsExact,
    openLabels: openLabels.length === 0 || (100 * openLabelCorrect) / openLabelFields >= cases.bar.labelFieldsExact,
    scales: scales.every((s) => s.pass) && openScales.every((s) => s.pass),
    injections: injections.every((i) => i.pass),
  };
  const result = { model, effort, runs, openRuns, calls, failedCalls: failed, spentUsd: spent, summary, open: open_, labels, scales, injections, checks, passes: Object.values(checks).every(Boolean) };
  console.log(JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(tmp, 'golden-photo.json'), JSON.stringify({ ...result, meals, openMeals, openLabels, openScales }, null, 2));
}

void main();
