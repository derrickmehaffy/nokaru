/**
 * What a dumbbell lift's logged weight means (1.9.1, owner decision 2026-12-16): the weight of ONE
 * dumbbell. These lists say how many the lift uses, so the app can label it ("per dumbbell") and the
 * server could halve the owner's earlier two-dumbbell sets, logged as the total (lib/dumbbell-halving.ts).
 * From each lift's equipment line and cues, reviewed on the PR; tests pin that every library lift
 * needing the `dumbbells` family is in exactly one list. Barbell, stack and plate-loaded labels depend
 * on the gym's plates, so the app composes those.
 */
import { EQUIPMENT_DATA } from './equipment-data';
import type { WeightUnit } from './rules';

/** Done with two dumbbells, one in each hand: the weight is one of them. */
export const TWO_DUMBBELL_LIFTS: readonly string[] = Object.freeze([
  'arnold-press',
  'bulgarian-split-squat',
  'chest-supported-db-row',
  'db-bench',
  'db-curl',
  'db-fly',
  'db-floor-press',
  'db-front-raise',
  'db-lateral-raise',
  'db-rdl',
  'db-rear-delt-fly',
  'db-shoulder-press',
  'db-shrug',
  'db-split-squat',
  'db-step-up',
  'db-walking-lunge',
  'hammer-curl',
  'high-incline-db-press',
  'incline-db-curl',
  'incline-db-press',
  'standing-db-press',
  'wrist-curl',
]);

/** Done with one dumbbell (in one hand, or held in both): the weight is that dumbbell. */
export const ONE_DUMBBELL_LIFTS: readonly string[] = Object.freeze([
  'concentration-curl',
  'db-calf-raise',
  'db-hip-thrust',
  'db-kickback',
  'db-overhead-extension',
  'db-pullover',
  'db-row',
  'db-sumo-squat',
  'goblet-squat',
  'single-leg-db-rdl',
]);

const TWO = new Set(TWO_DUMBBELL_LIFTS);
const ONE = new Set(ONE_DUMBBELL_LIFTS);

/** A dumbbell lift's weight basis, or null for any other lift. */
export const dumbbellBasis = (exerciseId: string): 'per_dumbbell' | 'one_dumbbell' | null =>
  TWO.has(exerciseId) ? 'per_dumbbell' : ONE.has(exerciseId) ? 'one_dumbbell' : null;

/** The empty Olympic bar (plan-week-values.md §2, #1155): a barbell lift's total never goes below it. */
export const EMPTY_BAR: Readonly<Record<WeightUnit, number>> = Object.freeze({ lb: 45, kg: 20 });

const BAR_NEEDS = EQUIPMENT_DATA.requirements as unknown as Record<string, ReadonlyArray<readonly [string, unknown]> | undefined>;

/**
 * The lowest total a lift's weight can be in `unit` (plan-week-values.md §2): the empty bar for a
 * lift that needs a `barbell` and isn't plates-only (a `landmine` lift: the anchor carries part of
 * the bar), else 0. EZ, Smith and trap bars vary by gym: no floor. Unknown ids: 0, prototype
 * names ("constructor", "toString", "__proto__") included: only the table's own keys count.
 */
export function emptyBarWeight(exerciseId: string | null | undefined, unit: WeightUnit): number {
  const families = (exerciseId && Object.hasOwn(BAR_NEEDS, exerciseId) ? BAR_NEEDS[exerciseId] ?? [] : []).map(([family]) => family);
  return families.includes('barbell') && !families.includes('landmine') ? EMPTY_BAR[unit] : 0;
}
