/**
 * One-off estimator tuning round (approved; not CI, not scheduled). Runs three arms over the same
 * 20 golden meals, picks a winner, then runs the winner once on the 5 held-out meals.
 *
 * Winner: most meals in range; ties by lower kcal MAPE, then signed bias closer to 0, then lower
 * cost. Haiku beats Sonnet unless Sonnet has 3 or more extra meals in range.
 * Cost: one cap over everything (GOLDEN_MAX_COST_USD, default 0.25), checked after every meal
 * against a projection of the rest. Writes .tmp/golden-tune.json. Needs ANTHROPIC_API_KEY
 * (server/.env); never prints it.
 */
import fs from 'node:fs';
import path from 'node:path';

import 'dotenv/config';

import type { Effort } from '../../src/services/estimator';
import { runSet, type GoldenMeal, type SetResult } from './lib';

const ARMS: Array<{ id: string; model: string; effort: Effort }> = [
  { id: 'A', model: 'claude-haiku-5-5', effort: 'low' },
  { id: 'B', model: 'claude-haiku-5-5', effort: 'medium' },
  { id: 'C', model: 'claude-sonnet-5-5', effort: 'low' },
];

const isSonnet = (r: SetResult) => r.model.includes('sonnet');

/** -1 when `a` is the better arm. */
export const compareArms = (a: SetResult, b: SetResult): number => {
  if (isSonnet(a) !== isSonnet(b)) {
    const sonnet = isSonnet(a) ? a : b;
    const haiku = isSonnet(a) ? b : a;
    const sonnetWins = sonnet.inRange - haiku.inRange >= 3;
    return (sonnetWins ? sonnet : haiku) === a ? -1 : 1;
  }
  if (a.inRange !== b.inRange) return b.inRange - a.inRange;
  if (a.kcalMape !== b.kcalMape) return a.kcalMape - b.kcalMape;
  if (Math.abs(a.kcalBias) !== Math.abs(b.kcalBias)) return Math.abs(a.kcalBias) - Math.abs(b.kcalBias);
  return a.costUsd - b.costUsd;
};

async function main(): Promise<void> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('Refusing to run: ANTHROPIC_API_KEY is not set.');
    process.exit(2);
  }
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')) as GoldenMeal[];
  const meals = read('meals.json');
  const holdout = read('holdout.json');
  const budget = { spent: 0, cap: Number(process.env.GOLDEN_MAX_COST_USD ?? 0.25) };

  const arms: Array<SetResult & { id: string }> = [];
  for (const arm of ARMS) {
    console.log(`\nArm ${arm.id}: ${arm.model}, effort ${arm.effort}`);
    arms.push({ id: arm.id, ...(await runSet(meals, { apiKey, ...arm, budget, log: console.log })) });
  }

  const winner = [...arms].sort(compareArms)[0];
  console.log(`\nWinner: arm ${winner.id} (${winner.model}, effort ${winner.effort})`);
  console.log('\nHold-out (winner only):');
  const held = await runSet(holdout, { apiKey, model: winner.model, effort: winner.effort, budget, log: console.log });

  const row = (r: SetResult) =>
    `${r.inRange}/${r.cases.length} in range | kcal MAPE ${r.kcalMape.toFixed(1)}% | bias ${r.kcalBias >= 0 ? '+' : ''}${r.kcalBias.toFixed(1)}% | protein MAPE ${r.proteinMape.toFixed(1)}% | failed ${r.failed} | tokens ${r.inputTokens}/${r.outputTokens} | $${r.costUsd.toFixed(5)}`;
  console.log('\nSummary');
  for (const a of arms) console.log(`  ${a.id} ${a.model} ${a.effort}: ${row(a)}`);
  console.log(`  hold-out (${winner.id}): ${row(held)}`);
  console.log(`  total spent $${budget.spent.toFixed(5)} (cap $${budget.cap})`);

  const out = path.join(process.cwd(), '.tmp');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'golden-tune.json'), JSON.stringify({ arms, winner: winner.id, holdout: held, spent: budget.spent }, null, 2));
}

void main().catch((error) => {
  console.error(String(error instanceof Error ? error.message : error));
  process.exit(3);
});
