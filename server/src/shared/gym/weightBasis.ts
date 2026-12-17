/**
 * What a dumbbell lift's logged weight means (1.9.1, owner decision 2026-12-16): the weight of ONE
 * dumbbell. These lists say how many the lift uses, so the app can label it ("per dumbbell") and the
 * server could halve the owner's earlier two-dumbbell sets, logged as the total (lib/dumbbell-halving.ts).
 * From each lift's equipment line and cues, reviewed on the PR; tests pin that every library lift
 * needing the `dumbbells` family is in exactly one list. Barbell, stack and plate-loaded labels depend
 * on the gym's plates, so the app composes those.
 */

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
