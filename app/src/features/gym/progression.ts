/**
 * Progression hint for one exercise id (a swap is its own id, A5), ported
 * from docs/research/library/gym-logic-vectors.md §3. Rules, in order:
 *  1. no history → firstTime
 *  2. no done working sets → hold (noCompletedWorkingSets) (A6)
 *  3. top working weight W decides; only sets at W are judged (A7)
 *  4. W above the previous session's top and a set at W under 8 → backOff (A8)
 *  5. every set at W ≥ 12: increment/W > 10% and any set < 15 → repsTo15,
 *     else addWeight (exactly 10% adds weight, A9)
 *  6. otherwise hold at W, aiming for 12.
 * Weights compare in kg; answers are in the increment's unit, rounded to 0.1 (A10).
 */
import type { WeightUnit } from '@nokaru/shared';

const KG_PER_LB = 0.45359237;
const EPS_KG = 0.05;

export interface HintSet {
  weight: number;
  unit: WeightUnit;
  reps: number | null;
  done: boolean;
  warmup: boolean;
}

export interface HintInput {
  lastSessionSets: HintSet[] | null;
  increment: { value: number; unit: WeightUnit };
  previousTopWeight: { weight: number; unit: WeightUnit } | null;
}

export type ProgressionHint =
  | { type: 'firstTime'; copyKey: 'lift.firstTime' }
  | { type: 'hold'; reason: 'noCompletedWorkingSets'; copyKey: 'hint.none' }
  | { type: 'hold'; nextWeight: number; unit: WeightUnit; targetReps: 12; copyKey: 'hint.holdWeight' }
  | { type: 'addWeight'; nextWeight: number; unit: WeightUnit; copyKey: 'hint.addWeight' }
  | { type: 'repsTo15'; nextWeight: number; unit: WeightUnit; targetReps: 15; copyKey: 'hint.repsTo15' }
  | { type: 'backOff'; nextWeight: number; unit: WeightUnit; copyKey: 'hint.backOff' };

export const toKg = (w: number, unit: WeightUnit) => (unit === 'kg' ? w : w * KG_PER_LB);
const fromKg = (kg: number, unit: WeightUnit) => (unit === 'kg' ? kg : kg / KG_PER_LB);
const round1 = (n: number) => Math.round(n * 10) / 10;

export function progressionHint(input: HintInput): ProgressionHint {
  const { lastSessionSets, increment, previousTopWeight } = input;
  if (!lastSessionSets) return { type: 'firstTime', copyKey: 'lift.firstTime' };
  const working = lastSessionSets.filter((s) => s.done && !s.warmup);
  if (working.length === 0) return { type: 'hold', reason: 'noCompletedWorkingSets', copyKey: 'hint.none' };

  const topKg = Math.max(...working.map((s) => toKg(s.weight, s.unit)));
  const atTop = working.filter((s) => Math.abs(toKg(s.weight, s.unit) - topKg) <= EPS_KG);
  const reps = atTop.map((s) => s.reps ?? 0);
  const unit = increment.unit;
  const incKg = toKg(increment.value, increment.unit);
  const topInUnit = round1(fromKg(topKg, unit));

  if (previousTopWeight) {
    const prevKg = toKg(previousTopWeight.weight, previousTopWeight.unit);
    if (topKg > prevKg + EPS_KG && reps.some((r) => r < 8)) {
      return { type: 'backOff', nextWeight: round1(fromKg(prevKg, unit)), unit, copyKey: 'hint.backOff' };
    }
  }

  if (reps.every((r) => r >= 12)) {
    const bigJump = incKg / topKg > 0.1 + 1e-9;
    if (bigJump && reps.some((r) => r < 15)) {
      return { type: 'repsTo15', nextWeight: topInUnit, unit, targetReps: 15, copyKey: 'hint.repsTo15' };
    }
    return { type: 'addWeight', nextWeight: round1(fromKg(topKg + incKg, unit)), unit, copyKey: 'hint.addWeight' };
  }
  return { type: 'hold', nextWeight: topInUnit, unit, targetReps: 12, copyKey: 'hint.holdWeight' };
}
