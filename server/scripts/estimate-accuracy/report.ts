import { PATH_LABEL, type Aggregates, type BandFactor, type ErrorSummary, type PathName } from './stats';

/**
 * report.md from the aggregates: tables of aggregates only (no dish ids, no per-dish rows, no model
 * text), written so it can become docs/reference/estimate-accuracy-test.md as it is.
 */

const f = (n: number | null | undefined, digits = 1): string => (n === null || n === undefined || !Number.isFinite(n) ? '–' : n.toFixed(digits));
const pct = (n: number | null | undefined, digits = 1): string => (n === null || n === undefined || !Number.isFinite(n) ? '–' : `${n.toFixed(digits)}%`);
const signed = (n: number, digits = 1, unit = '%'): string => (Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n.toFixed(digits)}${unit}` : '–');
const points = (n: number): string => signed(n, 1, '');
const times = (n: number): string => (Number.isFinite(n) ? `×${n.toFixed(2)}` : '–');
const usd = (n: number | null): string => (n === null || !Number.isFinite(n) ? '–' : `$${n.toFixed(n < 0.1 ? 4 : 2)}`);
const bandLabel = (b: string): string => (b === '650-' ? '650+' : b.replace('-', '–'));

const PATHS: PathName[] = ['photoRaw', 'photoCalibrated', 'typed'];

const errorTable = (rows: Array<[string, ErrorSummary]>, unit: string): string[] => [
  `| | n | MAPE | Median abs % | Bias (mean signed %) | Within ±10% | Within ±20% | Within ±30% | Mean abs error (${unit}) |`,
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...rows.map(([label, s]) => `| ${label} | ${s.n} | ${pct(s.mape)} | ${pct(s.mdape)} | ${signed(s.biasPct)} | ${pct(s.within10, 0)} | ${pct(s.within20, 0)} | ${pct(s.within30, 0)} | ${f(s.mae, unit === 'kcal' ? 0 : 1)} |`),
];

const factorTable = (rows: BandFactor[], current: number): string[] => [
  '| Band | n | Factor that zeroes the median bias | 95% bootstrap CI | Today |',
  '|---|---:|---:|---|---:|',
  ...rows.map((r) => `| ${bandLabel(r.band)} kcal | ${r.n} | ${times(r.factor)} | ${r.ci ? `${times(r.ci[0])} to ${times(r.ci[1])}` : '–'} | ${times(current)} |`),
];

export function renderReport(a: Aggregates): string {
  const p = a.plan;
  const lines: string[] = [];
  const push = (...l: string[]) => lines.push(...l);

  push(
    '# Estimate accuracy test (E4): results',
    '',
    `**What:** the production estimators run on ${p.dishes} public Nutrition5k dishes, each as a photo and as a typed meal, ${p.runs} times each (${p.plannedCalls} planned calls). Truth is the weighed dish. Aggregates only: no per-dish rows, images or model text.`,
    '',
    `**Models:** photos ${p.photoModel} (effort ${p.photoEffort}), typed ${p.textModel} (effort ${p.textEffort}); photo calibration factor ×${f(p.photoFactor, 2)} (\`DEFAULT_PHOTO_MEAL_FACTOR\`). Generated ${a.generatedAt.slice(0, 10)}.`,
    '',
    '**Background:** [estimate-accuracy.md](estimate-accuracy.md) §4, options E3 and E4.',
    ''
  );
  if (a.stopped) push(`> **Partial run.** The run stopped early: ${a.stopped} The figures below cover the calls made before the stop.`, '');

  push(
    '## How to read it',
    '',
    '- **% error** is (estimate − truth) ÷ truth. **Bias** is its mean: negative means the estimate runs low.',
    '- Each dish counts once per path: the median of its successful runs.',
    '- **Photo, raw** is the model\'s total; **photo, calibrated** is after production\'s photo factor (`calibrateMealPhoto`), which is what the app shows.',
    '- **Typed (low-detail)** is the dish\'s ingredient names, comma-joined, with no amounts (for example "tortilla, ham, carrot"): the **"low-detail typed meal"** case, which E1\'s "about how much?" prompt targets. It is harder than a typical typed meal.',
    ''
  );

  push('## Energy (kcal)', '', ...errorTable(PATHS.map((x) => [PATH_LABEL[x], a.energy[x]]), 'kcal'), '');
  push(
    '## Protein (g)',
    '',
    'The photo factor changes calories only, so the photo protein row is the same raw or calibrated. Dishes weighed with under 1 g of protein are left out.',
    '',
    ...errorTable(
      [
        ['Photo', a.protein.photoRaw],
        [PATH_LABEL.typed, a.protein.typed],
      ],
      'g'
    ),
    ''
  );

  push(
    '## Photos by calorie band',
    '',
    'Bands are by the weighed truth. Does underestimation grow with portion size?',
    '',
    '| Band | n | Raw bias | Raw MAPE | Calibrated bias | Calibrated MAPE |',
    '|---|---:|---:|---:|---:|---:|',
    ...a.photoByBand.map((b) => `| ${bandLabel(b.band)} kcal | ${b.raw.n} | ${signed(b.raw.biasPct)} | ${pct(b.raw.mape)} | ${signed(b.calibrated.biasPct)} | ${pct(b.calibrated.mape)} |`),
    ''
  );

  push(
    '## Suggested E3 steps (for review)',
    '',
    '> **A suggestion for review, not a decision.** Each factor is the median of truth ÷ raw estimate in the band: the factor that would zero that band\'s median bias. The interval is a 95% percentile bootstrap (2,000 resamples, fixed seed). Production allows factors from ×1 to ×2.',
    '',
    '**By the weighed truth** (how bias depends on the real portion):',
    '',
    ...factorTable(a.e3.byTruthBand, a.e3.currentFactor),
    '',
    '**By the raw estimate** (what production could actually key a step on, since it never knows the truth):',
    '',
    ...factorTable(a.e3.byEstimateBand, a.e3.currentFactor),
    ''
  );

  push(
    '## Typed meals (low-detail)',
    '',
    '**By calorie band:**',
    '',
    '| Band | n | Bias | MAPE |',
    '|---|---:|---:|---:|',
    ...a.typedByBand.map((b) => `| ${bandLabel(b.band)} kcal | ${b.summary.n} | ${signed(b.summary.biasPct)} | ${pct(b.summary.mape)} |`),
    '',
    '**By number of ingredients:**',
    '',
    '| Ingredients | n | Bias | MAPE |',
    '|---|---:|---:|---:|',
    ...a.typedByIngredients.map((g) => `| ${g.group.replace('-', '–')} | ${g.summary.n} | ${signed(g.summary.biasPct)} | ${pct(g.summary.mape)} |`),
    ''
  );

  push(
    '## Photo vs typed on the same dish',
    '',
    'Per dish: |photo calibrated % error| − |typed % error|, in percentage points. Negative means the photo was closer.',
    '',
    `- Dishes with both: ${a.paired.n}`,
    `- Mean difference: ${points(a.paired.meanDiff)} points; median: ${points(a.paired.medianDiff)} points`,
    `- Photo closer on ${pct(a.paired.photoCloser, 0)} of dishes`,
    '',
    '| Band | n | Mean difference (points) | Photo closer |',
    '|---|---:|---:|---:|',
    ...a.paired.byBand.map((b) => `| ${bandLabel(b.band)} kcal | ${b.n} | ${points(b.meanDiff)} | ${pct(b.photoCloser, 0)} |`),
    ''
  );

  push(
    '## By returned confidence',
    '',
    'Per call, as each estimate was shown. The range is the one the app displays (`calibrateMealPhoto`): ×0.8–1.25 of the calibrated total, or ×0.7–1.4 at low confidence.',
    '',
    '| Photo confidence | Calls | MAPE (calibrated) | Range contains the truth | Range |',
    '|---|---:|---:|---:|---|',
    ...a.confidence.photo.map((c) => `| ${c.level} | ${c.calls} | ${pct(c.mape)} | ${pct(c.rangeCovers, 0)} | ${c.rangeExpected} |`),
    '',
    'The text estimator reports only "low" or not, and production shows no range for a typed meal.',
    '',
    '| Typed confidence | Calls | MAPE |',
    '|---|---:|---:|',
    ...a.confidence.typed.map((c) => `| ${c.level === 'not-low' ? 'high or medium' : 'low'} | ${c.calls} | ${pct(c.mape)} |`),
    ''
  );

  push(
    '## Re-run consistency',
    '',
    'Within-item coefficient of variation of the kcal total across the runs, over items with at least two successful runs. "Differ by more than 20%": (highest − lowest) ÷ mean > 0.2.',
    '',
    '| | Items | Mean CV | Median CV | Runs differ by > 20% |',
    '|---|---:|---:|---:|---:|',
    ...PATHS.map((x) => `| ${PATH_LABEL[x]} | ${a.consistency[x].n} | ${pct(a.consistency[x].meanCv)} | ${pct(a.consistency[x].medianCv)} | ${pct(a.consistency[x].over20, 0)} |`),
    ''
  );

  const k = a.calls.byKind;
  push(
    '## Failures',
    '',
    '| | Estimated | Low confidence | Failed | Not food (refused) | Skipped (no image) |',
    '|---|---:|---:|---:|---:|---:|',
    `| Photo | ${k.photo.ok + k.photo.low} | ${k.photo.low} | ${k.photo.failed} | ${k.photo.not_food} | ${k.photo.skipped} |`,
    `| Typed | ${k.typed.ok + k.typed.low} | ${k.typed.low} | ${k.typed.failed} | ${k.typed.not_food} | ${k.typed.skipped} |`,
    ''
  );
  const errs = Object.entries(a.calls.errors).sort();
  if (errs.length) push(`Errors by code: ${errs.map(([code, n]) => `${code} ${n}`).join(', ')}.`, '');

  push(
    '## Cost',
    '',
    `- Real spend (the run's ledger, \`callCostUsd\` of the usage the API reported): **${usd(a.cost.spentUsd)}** of the $${f(a.cost.capUsd, 0)} cap, over ${a.calls.attempted} calls.`,
    `- Mean cost per call: photo ${usd(a.cost.meanPerCall.photo)} (${a.cost.callsWithUsage.photo} calls), typed ${usd(a.cost.meanPerCall.typed)} (${a.cost.callsWithUsage.typed} calls).`,
    ''
  );

  push(
    '## Caveats',
    '',
    '- Nutrition5k is cafeteria food from Western US cafés, photographed straight down by a fixed rig.',
    '- The typed descriptions are ingredient lists with no amounts, so they are harder than a typical typed meal.',
    '- Neither is the owner\'s food or the owner\'s phone photos.',
    '- 100 dishes, 20 per band: the per-band figures rest on about 20 dishes each, hence the intervals.',
    '- This replaces the USDA FNDDS typed meals in estimate-accuracy.md §4 (E4): the typed half uses the same Nutrition5k dishes, so both halves share one weighed truth.',
    '',
    '## Credits',
    '',
    '- Thames et al., "Nutrition5k", CVPR 2021, licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). The 100 dishes were picked and their fields trimmed by Nokaru Research (seed 20261202).',
    ''
  );

  return lines.join('\n');
}
