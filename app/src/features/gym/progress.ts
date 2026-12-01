/**
 * The progression hint and the weight a new session starts at, from the same inputs: one
 * variant's last sets (nearestLast: this gym's when it has any, else any gym's; a swap has its
 * own history). The card's hint and the draft's pre-fill both come from here, so they agree.
 */
import { exerciseLoad, progressionHint, type ProgressionHint, type WeightUnit } from '@nokaru/shared';

import type { LastWeight } from './data';
import { formatWeight, MAX_WEIGHT, stepWeight, weightStep } from './plan';

const EPS = 1e-9;
const to2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A weight on the plate grid, rounded toward the easier side: down for a loaded move, up for an
 * assisted one (more help is easier). The same rounding as stepWeight (its tolerance included).
 */
function easierOnGrid(weight: number, unit: WeightUnit, assisted: boolean): number {
  const step = weightStep(unit);
  const units = weight / step;
  return to2((assisted ? Math.ceil(units - EPS) : Math.floor(units + EPS)) * step);
}

/**
 * The next-session hint for one variant, from @nokaru/shared. No history: null (not []), which
 * the shared rule answers with firstTime (the card shows the first-time copy instead of a hint).
 *
 * A suggested weight is put on the plate grid (#210), so the hint names what the field starts
 * at: an increase is one press of the weight stepper from last time's top (stepWeight: 12 lb
 * goes to 15, not 17), less help one press down, and a back-off goes to the grid on the easier
 * side of the earlier weight.
 */
export function hintFor(last: LastWeight | undefined, variantId?: string): ProgressionHint {
  const unit = last?.unit ?? 'lb';
  // Assisted takes help off; bodyweight and band never get a weight (shared #75).
  const load = variantId ? exerciseLoad(variantId) : 'external';
  const hint = progressionHint({
    lastSessionSets: last ? last.sets : null,
    increment: { value: weightStep(unit), unit },
    previousTopWeight: last?.previousTop ?? null,
    load,
  });
  if (!last) return hint;
  // The hint answers in the increment's unit, which is last time's (its top set's) unit.
  if (hint.type === 'addWeight' && hint.unit === last.unit) return { ...hint, nextWeight: stepWeight(last.weight, 1, unit, MAX_WEIGHT) };
  if (hint.type === 'reduceAssist' && hint.unit === last.unit) return { ...hint, nextWeight: stepWeight(last.weight, -1, unit, MAX_WEIGHT) };
  if (hint.type === 'backOff') return { ...hint, nextWeight: easierOnGrid(hint.nextWeight, hint.unit, load === 'assisted') };
  return hint;
}

/** A hint that makes the move harder by changing the weight: more weight, or less help. */
export function raisesWeight(hint: ProgressionHint): hint is Extract<ProgressionHint, { type: 'addWeight' | 'reduceAssist' }> {
  return hint.type === 'addWeight' || hint.type === 'reduceAssist';
}

/**
 * The weight a new session starts `variantId` at (its weight field's pre-fill), or null with no
 * history (the field starts blank):
 *  - the hint's weight when it has one to change to: addWeight, reduceAssist and backOff;
 *  - else last time's weight (hold, repsTo15, bodyweight, band, unassisted).
 * With `holdIncrease` (a readiness result that says start light, see holdsIncrease) an increase
 * is never pre-filled: last time's weight instead. A back-off still applies.
 */
export function startWeight(
  last: LastWeight | undefined,
  variantId: string,
  holdIncrease = false,
): { weight: number; unit: WeightUnit } | null {
  if (!last) return null;
  const hint = hintFor(last, variantId);
  if (hint.type === 'backOff' || (raisesWeight(hint) && !holdIncrease)) return { weight: hint.nextWeight, unit: hint.unit };
  return { weight: last.weight, unit: last.unit };
}

/** startWeight as the field's text and unit ('' and null with no history). */
export function startWeightText(
  last: LastWeight | undefined,
  variantId: string,
  holdIncrease = false,
): { weightText: string; unit: WeightUnit | null } {
  const w = startWeight(last, variantId, holdIncrease);
  return w ? { weightText: formatWeight(w.weight), unit: w.unit } : { weightText: '', unit: null };
}
