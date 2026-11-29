/**
 * Golden set v2 (tests/golden/golden-set-v2.json): runs the real estimator over every case
 * `--runs` times (default 3), scores the median, and checks the accuracy bar, with the tuning
 * cases and the hold-out cases reported separately. Real API calls; never in CI.
 *
 *   npm run golden -- [--model claude-sonnet-5-5] [--effort low] [--runs 3] [--max-cost 0.50]
 *
 * Cost: after every call, it projects the rest of the run from the average so far, and stops
 * before the actual total could pass --max-cost (GOLDEN_MAX_COST_USD). Needs ANTHROPIC_API_KEY
 * (server/.env); never prints it. Writes .tmp/golden-v2.json.
 */
import fs from 'node:fs';
import path from 'node:path';

import 'dotenv/config';

import { effortFrom } from '../../src/services/estimator';
import { DEFAULT_TEXT_EFFORT, DEFAULT_TEXT_MODEL, createAnthropicEstimator } from '../../src/services/estimator/anthropic';
import { callCostUsd } from '../../src/services/estimator/prices';

type Range = { min: number; max: number };
type Case = {
  id: string;
  category: string;
  specificity: string;
  holdout: boolean;
  description: string;
  servings: number;
  restaurantPortion: boolean;
  reference: { kcal: number; proteinG: number };
  kcal: Range;
  proteinG: Range;
};

/** The bar an arm must meet (PM, 2026-11-28). */
export const BAR = {
  kcalMape: 25,
  bias: 10,
  categoryBias: 15,
  p90: 45,
  shareOver40: 10,
  inRange: 80,
  proteinMape: 30,
  holdoutGap: 5,
  unstable: 3,
  unstableCv: 15,
};

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const cv = (xs: number[]) => {
  const m = mean(xs);
  return m ? (100 * Math.sqrt(mean(xs.map((x) => (x - m) ** 2)))) / m : 0;
};
const pctl = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

type Scored = Case & {
  runs: number[];
  proteinRuns: number[];
  medianKcal: number;
  medianProtein: number;
  err: number;
  proteinErr: number;
  cv: number;
  inRange: boolean;
  failedRuns: number;
};

const summarise = (rows: Scored[]) => {
  const ok = rows.filter((r) => r.runs.length > 0);
  const abs = ok.map((r) => Math.abs(r.err));
  const categoryBias: Record<string, number> = {};
  for (const c of [...new Set(ok.map((r) => r.category))]) categoryBias[c] = mean(ok.filter((r) => r.category === c).map((r) => r.err));
  return {
    n: rows.length,
    kcalMape: mean(abs),
    bias: mean(ok.map((r) => r.err)),
    p90: pctl(abs, 90),
    shareOver40: (100 * abs.filter((e) => e > 40).length) / Math.max(1, ok.length),
    inRange: (100 * rows.filter((r) => r.inRange).length) / Math.max(1, rows.length),
    proteinMape: mean(ok.map((r) => Math.abs(r.proteinErr))),
    unstable: ok.filter((r) => r.cv > BAR.unstableCv).length,
    categoryBias,
    failedRuns: rows.reduce((s, r) => s + r.failedRuns, 0),
  };
};

async function main(): Promise<void> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('Refusing to run: ANTHROPIC_API_KEY is not set. The golden set calls the real Claude API.');
    process.exit(2);
  }
  const model = arg('model') ?? process.env.AI_MODEL_TEXT ?? DEFAULT_TEXT_MODEL;
  const effort = arg('effort') ? effortFrom(arg('effort')) : DEFAULT_TEXT_EFFORT;
  const runs = Number(arg('runs') ?? 3);
  // Hold-out cases may run fewer times (--holdout-runs); with one run their CV is n/a
  const holdoutRuns = Number(arg('holdout-runs') ?? runs);
  const runsFor = (c: Case) => (c.holdout ? holdoutRuns : runs);
  const cap = Number(arg('max-cost') ?? process.env.GOLDEN_MAX_COST_USD ?? 0.25);
  const file = path.join(__dirname, '..', '..', 'tests', 'golden', 'golden-set-v2.json');
  const allCases = (JSON.parse(fs.readFileSync(file, 'utf8')) as { cases: Case[] }).cases;
  // --set tuning | holdout | all (default all): the hold-out cases stay unseen while tuning
  const set = arg('set') ?? 'all';
  const cases =
    set === 'tuning' ? allCases.filter((c) => !c.holdout) : set === 'holdout' ? allCases.filter((c) => c.holdout) : allCases;
  const totalCalls = cases.reduce((n, c) => n + runsFor(c), 0);
  const estimator = createAnthropicEstimator({ apiKey, model, effort });
  console.log(`model ${model} | effort ${effort} | ${cases.length} cases, ${runs} runs (hold-out ${holdoutRuns}) = ${totalCalls} calls | cap $${cap}`);

  let spent = 0;
  let calls = 0;
  let input = 0;
  let output = 0;
  const scored: Scored[] = [];
  for (const c of cases) {
    const kcals: number[] = [];
    const proteins: number[] = [];
    let failedRuns = 0;
    for (let r = 0; r < runsFor(c); r += 1) {
      const res = await estimator.estimate(c);
      calls += 1;
      if (res.usage) {
        input += res.usage.inputTokens;
        output += res.usage.outputTokens;
        spent += callCostUsd(model, res.usage);
      }
      if (res.status === 'failed') failedRuns += 1;
      else {
        kcals.push(res.items.reduce((s, i) => s + i.calories, 0));
        proteins.push(res.items.reduce((s, i) => s + i.proteinG, 0));
      }
      const projected = spent + (spent / calls) * (totalCalls - calls);
      if (spent >= cap || (calls >= 5 && projected > cap)) {
        console.error(`Stopping: spent $${spent.toFixed(4)} after ${calls} calls; projected $${projected.toFixed(4)} > cap $${cap}`);
        process.exit(3);
      }
    }
    const k = kcals.length ? median(kcals) : 0;
    const p = proteins.length ? median(proteins) : 0;
    const row: Scored = {
      ...c,
      runs: kcals,
      proteinRuns: proteins,
      medianKcal: k,
      medianProtein: Math.round(p * 10) / 10,
      err: kcals.length ? (100 * (k - c.reference.kcal)) / c.reference.kcal : NaN,
      proteinErr: proteins.length && c.reference.proteinG > 0 ? (100 * (p - c.reference.proteinG)) / c.reference.proteinG : 0,
      cv: kcals.length > 1 ? cv(kcals) : NaN,
      inRange: kcals.length > 0 && k >= c.kcal.min && k <= c.kcal.max,
      failedRuns,
    };
    scored.push(row);
    console.log(
      `${c.id.padEnd(6)} ${c.holdout ? 'H' : ' '} ${row.inRange ? 'PASS' : 'FAIL'} kcal ${k} (ref ${c.reference.kcal}, ${row.err >= 0 ? '+' : ''}${row.err.toFixed(0)}%) [${c.kcal.min}-${c.kcal.max}] runs ${kcals.join('/')} cv ${Number.isNaN(row.cv) ? 'n/a' : row.cv.toFixed(0) + '%'} | ${c.description.slice(0, 60)}`
    );
  }

  const tuning = summarise(scored.filter((r) => !r.holdout));
  const holdout = summarise(scored.filter((r) => r.holdout));
  const all = summarise(scored);
  const checks = {
    kcalMape: all.kcalMape <= BAR.kcalMape,
    bias: Math.abs(all.bias) <= BAR.bias,
    categoryBias: Object.values(all.categoryBias).every((b) => Math.abs(b) <= BAR.categoryBias),
    p90: all.p90 <= BAR.p90,
    shareOver40: all.shareOver40 <= BAR.shareOver40,
    inRange: all.inRange >= BAR.inRange,
    proteinMape: all.proteinMape <= BAR.proteinMape,
    holdoutGap: holdout.kcalMape - tuning.kcalMape <= BAR.holdoutGap,
    unstable: all.unstable <= BAR.unstable,
  };
  const result = { model, effort, runs, holdoutRuns, calls, input, output, spentUsd: spent, tuning, holdout, all, checks, passes: Object.values(checks).every(Boolean) };
  console.log(JSON.stringify(result, null, 2));
  const out = path.join(process.cwd(), '.tmp');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'golden-v2.json'), JSON.stringify({ ...result, cases: scored }, null, 2));
}

void main();
