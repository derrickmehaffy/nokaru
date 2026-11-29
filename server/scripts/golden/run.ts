/**
 * The estimation golden set: runs the real estimator over scripts/golden/meals.json and prints, per
 * meal, the expected kcal and protein ranges against the estimate, plus MAPE (against each range's
 * midpoint), failures and the total tokens and cost. Not part of CI: it calls the Claude API and
 * costs money. `npm run golden` (needs ANTHROPIC_API_KEY; never printed).
 *
 * Pass: calories inside the expected range. Aborts if the projected cost goes over MAX_COST_USD.
 */
import fs from 'node:fs';
import path from 'node:path';

// Reads ANTHROPIC_API_KEY (and AI_MODEL_TEXT) from server/.env when they aren't already set
import 'dotenv/config';

import { MAX_TOKENS } from '../../src/services/estimator';
import { DEFAULT_TEXT_EFFORT, DEFAULT_TEXT_MODEL, createAnthropicEstimator } from '../../src/services/estimator/anthropic';
import { costUsd } from '../../src/services/estimator/prices';

type Range = { min: number; max: number };
type GoldenMeal = {
  description: string;
  servings: number;
  restaurantPortion: boolean;
  kcal: Range;
  proteinG: Range;
};

const MAX_COST_USD = Number(process.env.GOLDEN_MAX_COST_USD ?? 0.25);
const mid = (r: Range) => (r.min + r.max) / 2;
const mape = (xs: number[]) => (xs.length ? (100 * xs.reduce((a, b) => a + b, 0)) / xs.length : NaN);

async function main(): Promise<void> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('Refusing to run: ANTHROPIC_API_KEY is not set. The golden set calls the real Claude API.');
    process.exit(2);
  }
  const model = process.env.AI_MODEL_TEXT || DEFAULT_TEXT_MODEL;
  const meals = JSON.parse(fs.readFileSync(path.join(__dirname, 'meals.json'), 'utf8')) as GoldenMeal[];
  const estimator = createAnthropicEstimator({ apiKey, model, effort: DEFAULT_TEXT_EFFORT });

  // Worst case per call (a long prompt and a full answer): refuse a run that could overspend
  const worstCase = meals.length * costUsd(model, 4_000, MAX_TOKENS);
  console.log(`model ${model} | ${meals.length} meals | worst-case cost $${worstCase.toFixed(4)} | cap $${MAX_COST_USD}`);
  if (worstCase > MAX_COST_USD) {
    console.error('Aborting: the worst-case cost is over the cap.');
    process.exit(3);
  }

  let passed = 0;
  let cost = 0;
  let input = 0;
  let output = 0;
  const kcalErrors: number[] = [];
  const proteinErrors: number[] = [];
  const results: unknown[] = [];

  for (const [i, meal] of meals.entries()) {
    const r = await estimator.estimate(meal);
    const kcal = r.items.reduce((s, it) => s + it.calories, 0);
    const protein = Math.round(r.items.reduce((s, it) => s + it.proteinG, 0) * 10) / 10;
    const ok = r.status !== 'failed' && kcal >= meal.kcal.min && kcal <= meal.kcal.max;
    const proteinOk = r.status !== 'failed' && protein >= meal.proteinG.min && protein <= meal.proteinG.max;
    if (ok) passed += 1;
    if (r.status !== 'failed') {
      kcalErrors.push(Math.abs(kcal - mid(meal.kcal)) / mid(meal.kcal));
      if (mid(meal.proteinG) > 0) proteinErrors.push(Math.abs(protein - mid(meal.proteinG)) / mid(meal.proteinG));
    }
    if (r.usage) {
      input += r.usage.inputTokens;
      output += r.usage.outputTokens;
      cost += costUsd(model, r.usage.inputTokens, r.usage.outputTokens);
    }
    results.push({ meal: meal.description, status: r.status, kcal, protein, items: r.items, notes: r.notes, expected: { kcal: meal.kcal, proteinG: meal.proteinG }, ok, proteinOk });
    console.log(
      `${String(i + 1).padStart(2)} ${ok ? 'PASS' : 'FAIL'} | kcal ${kcal} [${meal.kcal.min}-${meal.kcal.max}] | ` +
        `protein ${protein} g [${meal.proteinG.min}-${meal.proteinG.max}]${proteinOk ? '' : ' (out)'} | ${r.status} | ${meal.description}`
    );
    if (cost > MAX_COST_USD) {
      console.error(`Aborting: spent $${cost.toFixed(4)}, over the cap.`);
      process.exit(3);
    }
  }

  console.log(
    `\n${passed}/${meals.length} kcal within range | MAPE kcal ${mape(kcalErrors).toFixed(1)}% | ` +
      `MAPE protein ${mape(proteinErrors).toFixed(1)}% | failed ${meals.length - kcalErrors.length}`
  );
  console.log(`tokens in ${input} / out ${output} | cost $${cost.toFixed(5)}`);
  const out = path.join(process.cwd(), '.tmp');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'golden-results.json'), JSON.stringify({ model, passed, cost, input, output, results }, null, 2));
  process.exit(passed >= 16 ? 0 : 1);
}

void main();
