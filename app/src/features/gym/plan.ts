/**
 * The starter program as pure functions (spec §9.1; the library is @nokaru/shared's, see library.ts).
 * The plan follows the sequence of sessions, never the calendar.
 */
import { PLAN_WEEKS, weekOf, type WeightUnit } from '@nokaru/shared';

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

/** Stepper increment per unit. */
export function weightStep(unit: WeightUnit): number {
  return unit === 'lb' ? 5 : 2.5;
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

/** A weight as entered: no trailing zeros, never converted. */
export function formatWeight(weight: number): string {
  return Number.isInteger(weight) ? String(weight) : String(Number(weight.toFixed(2)));
}
