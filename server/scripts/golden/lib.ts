/**
 * Shared by the golden-set scripts: runs the real estimator over a list of meals and scores it.
 * Never logs the API key.
 */
import type { Effort } from '../../src/services/estimator';
import { createAnthropicEstimator } from '../../src/services/estimator/anthropic';
import { costUsd } from '../../src/services/estimator/prices';

export type Range = { min: number; max: number };
export type GoldenMeal = { description: string; servings: number; restaurantPortion: boolean; kcal: Range; proteinG: Range };

export type CaseResult = {
  description: string;
  status: string;
  kcal: number;
  protein: number;
  expected: { kcal: Range; proteinG: Range };
  inRange: boolean;
  proteinInRange: boolean;
  items: Array<{ name: string; portion: string; calories: number; proteinG: number }>;
  notes?: string;
};

export type SetResult = {
  model: string;
  effort: Effort;
  cases: CaseResult[];
  inRange: number;
  failed: number;
  kcalMape: number;
  /** Mean signed % error against each range's midpoint: negative means under-estimating */
  kcalBias: number;
  proteinMape: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
};

const mid = (r: Range) => (r.min + r.max) / 2;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/**
 * `budget.spent` is shared across calls; after each meal the run projects its own total from the
 * average so far and stops (throws) if spent + the projected rest would pass `budget.cap`.
 */
export async function runSet(
  meals: GoldenMeal[],
  opts: { apiKey: string; model: string; effort: Effort; budget: { spent: number; cap: number }; log?: (line: string) => void }
): Promise<SetResult> {
  const estimator = createAnthropicEstimator({ apiKey: opts.apiKey, model: opts.model, effort: opts.effort });
  const cases: CaseResult[] = [];
  let input = 0;
  let output = 0;
  let cost = 0;

  for (const [i, meal] of meals.entries()) {
    const r = await estimator.estimate(meal);
    const kcal = r.items.reduce((s, it) => s + it.calories, 0);
    const protein = Math.round(r.items.reduce((s, it) => s + it.proteinG, 0) * 10) / 10;
    const ok = r.status !== 'failed';
    if (r.usage) {
      input += r.usage.inputTokens;
      output += r.usage.outputTokens;
      const c = costUsd(opts.model, r.usage.inputTokens, r.usage.outputTokens);
      cost += c;
      opts.budget.spent += c;
    }
    cases.push({
      description: meal.description,
      status: r.status,
      kcal,
      protein,
      expected: { kcal: meal.kcal, proteinG: meal.proteinG },
      inRange: ok && kcal >= meal.kcal.min && kcal <= meal.kcal.max,
      proteinInRange: ok && protein >= meal.proteinG.min && protein <= meal.proteinG.max,
      items: r.items,
      notes: r.notes,
    });
    opts.log?.(
      `  ${String(i + 1).padStart(2)} ${cases[i].inRange ? 'PASS' : 'FAIL'} kcal ${kcal} [${meal.kcal.min}-${meal.kcal.max}] protein ${protein} [${meal.proteinG.min}-${meal.proteinG.max}] ${r.status} | ${meal.description}`
    );
    const projectedRest = (cost / (i + 1)) * (meals.length - i - 1);
    if (opts.budget.spent + projectedRest > opts.budget.cap) {
      throw new Error(`budget: spent $${opts.budget.spent.toFixed(4)}, projected +$${projectedRest.toFixed(4)} would pass the $${opts.budget.cap} cap`);
    }
  }

  const scored = cases.filter((c) => c.status !== 'failed');
  return {
    model: opts.model,
    effort: opts.effort,
    cases,
    inRange: cases.filter((c) => c.inRange).length,
    failed: cases.length - scored.length,
    kcalMape: 100 * mean(scored.map((c) => Math.abs(c.kcal - mid(c.expected.kcal)) / mid(c.expected.kcal))),
    kcalBias: 100 * mean(scored.map((c) => (c.kcal - mid(c.expected.kcal)) / mid(c.expected.kcal))),
    proteinMape:
      100 *
      mean(scored.filter((c) => mid(c.expected.proteinG) > 0).map((c) => Math.abs(c.protein - mid(c.expected.proteinG)) / mid(c.expected.proteinG))),
    inputTokens: input,
    outputTokens: output,
    costUsd: cost,
  };
}
