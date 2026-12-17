/**
 * The starter program as pure functions (spec §9.1; the library is @nokaru/shared's, see library.ts).
 * The plan follows the sequence of sessions, never the calendar.
 */
import { PLAN_WEEKS, weekOf, type WeightUnit } from '@nokaru/shared';

import { copy } from './copy';
import type { ExerciseInfo } from './library';

export const REST_SECONDS = 90;
/** Honest session length shown in headers (spec §9.1: about 50 minutes). */
export const SESSION_MINUTES = 50;

/** The week label for headers: "12+" once past the 12-week plan. */
export function weekLabel(sequenceNo: number): string {
  const p = weekOf(sequenceNo);
  return p.beyondPlan ? `${PLAN_WEEKS}+` : String(p.planWeek);
}

/** Default reps for a new set: the bottom of the rep range (10). */
export function defaultReps(exercise: Pick<ExerciseInfo, 'repRange'>): number {
  return exercise.repRange[0];
}

/** The contract's cap on a weight (0-2000). */
export const MAX_WEIGHT = 2000;

/** Stepper increment per unit. */
export function weightStep(unit: WeightUnit): number {
  return unit === 'lb' ? 5 : 2.5;
}

/**
 * One press of the weight stepper: to the next multiple of the increment up or down, so an off-grid
 * weight (typed, or carried from a past session, e.g. 12 lb) snaps to the plates (15 / 10) instead
 * of keeping its offset (17 / 7). Never below `min` (0, or a barbell lift's empty bar) or above `max`.
 */
export function stepWeight(current: number, dir: 1 | -1, unit: WeightUnit, max: number, min = 0): number {
  const step = weightStep(unit);
  const units = current / step;
  const next = dir > 0 ? (Math.floor(units + 1e-9) + 1) * step : (Math.ceil(units - 1e-9) - 1) * step;
  return Math.min(max, Math.max(min, Math.round(next * 100) / 100));
}

/** The weight buttons' visible step, "5" or "2.5". */
export function weightStepText(unit: WeightUnit): string {
  return String(weightStep(unit));
}

/** Light warm-up set weight: about half, rounded down to the stepper increment. */
export function warmupWeight(weight: number, unit: WeightUnit): number {
  const step = weightStep(unit);
  return Math.max(0, Math.floor(weight / 2 / step) * step);
}

/** m:ss for a millisecond count (rounded up so 0:01 shows until the end). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** "Nov 29" for a YYYY-MM-DD date (the Move card's rows, the trip's until date). */
export function shortDate(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  if (!y || !m || !d) return localDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[m - 1]} ${d}`;
}

/** The unit as a screen reader should say it ("pounds", "kilograms"), never "lb" or "kg". */
export function spokenUnit(unit: WeightUnit, weight?: number): string {
  const one = weight === 1;
  if (unit === 'kg') return one ? copy['unit.kg.spoken.one'] : copy['unit.kg.spoken'];
  return one ? copy['unit.lb.spoken.one'] : copy['unit.lb.spoken'];
}

/** A weight as a screen reader should say it: "92.5 pounds". */
export function spokenWeight(weight: number, unit: WeightUnit): string {
  return `${formatWeight(weight)} ${spokenUnit(unit, weight)}`;
}

/** A weight as entered: no trailing zeros, never converted. */
export function formatWeight(weight: number): string {
  return Number.isInteger(weight) ? String(weight) : String(Number(weight.toFixed(2)));
}
