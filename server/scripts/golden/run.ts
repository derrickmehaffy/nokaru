/**
 * The estimation golden set: runs the real estimator over scripts/golden/meals.json and prints
 * pass/fail per meal (calories inside the expected range) and the total cost. Not part of CI: it
 * calls the Claude API and costs money. `npm run golden` (needs ANTHROPIC_API_KEY).
 */
import fs from 'node:fs';
import path from 'node:path';

import { createAnthropicEstimator } from '../../src/services/estimator/anthropic';
import { costUsd } from '../../src/services/estimator/prices';

type GoldenMeal = {
  description: string;
  servings: number;
  restaurantPortion: boolean;
  kcal: { min: number; max: number };
};

async function main(): Promise<void> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('Refusing to run: ANTHROPIC_API_KEY is not set. The golden set calls the real Claude API.');
    process.exit(2);
  }
  const model = process.env.AI_MODEL_TEXT || 'claude-haiku-5-5';
  const meals = JSON.parse(fs.readFileSync(path.join(__dirname, 'meals.json'), 'utf8')) as GoldenMeal[];
  const estimator = createAnthropicEstimator({ apiKey, model });

  let passed = 0;
  let cost = 0;
  for (const meal of meals) {
    const r = await estimator.estimate(meal);
    const kcal = r.items.reduce((s, i) => s + i.calories, 0);
    const ok = r.status !== 'failed' && kcal >= meal.kcal.min && kcal <= meal.kcal.max;
    if (ok) passed += 1;
    if (r.usage) cost += costUsd(model, r.usage.inputTokens, r.usage.outputTokens);
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${String(kcal).padStart(5)} kcal  [${meal.kcal.min}–${meal.kcal.max}]  ${r.status.padEnd(6)}  ${meal.description}`
    );
  }
  console.log(`\n${passed}/${meals.length} within range · model ${model} · cost $${cost.toFixed(4)}`);
  process.exit(passed >= 16 ? 0 : 1);
}

void main();
