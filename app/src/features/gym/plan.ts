/**
 * The starter program as pure functions (spec §9.1, library.json).
 * The plan follows the sequence of sessions, never the calendar.
 */
import rawLibrary from './library.json';
import { librarySchema, type Library, type StrengthExercise } from './library.schema';

export const library: Library = librarySchema.parse(rawLibrary);

/** The 6 machines in library order. */
export const exercises: StrengthExercise[] = library.exercises;

export const WARMUP_MINUTES = library.cardio.find((c) => c.id === 'warmup-bike')?.durationMinutes ?? 5;
export const FINISHER_MINUTES =
  library.cardio.find((c) => c.id === 'finisher-easy')?.durationMinutes ?? 10;
export const REST_SECONDS = 90;
export const MAX_WEEK = 12;
/** Honest session length shown in headers (spec §9.1: about 50 minutes). */
export const SESSION_MINUTES = 50;

/** Plan week from the session's sequence number: 3 sessions per week, capped at 12. */
export function planWeek(sequenceNo: number): number {
  const seq = Math.max(1, Math.floor(sequenceNo));
  return Math.min(MAX_WEEK, Math.ceil(seq / 3));
}

export interface SetPlan {
  /** Sets shown by default. */
  base: number;
  /** Extra sets the user may add (shown as "optional"). */
  optional: number;
  /** Reps in reserve label, e.g. "3-4". */
  rir: string;
}

/**
 * Working sets for an exercise in a plan week. volumeRamp has two entries:
 * [0] for week 1 (1-2 sets), [1] for every later week (2 + optional 3rd).
 * An exercise pinned to "always 2" gets no optional 3rd.
 */
export function setPlan(week: number, exercise: Pick<StrengthExercise, 'sets'>): SetPlan {
  const ramp = library.program.volumeRamp[week <= 1 ? 0 : 1];
  if (week <= 1) return { base: 1, optional: 1, rir: ramp.rir };
  const pinned = exercise.sets?.startsWith('always 2') ?? false;
  return { base: 2, optional: pinned ? 0 : 1, rir: ramp.rir };
}

/** Default reps for a new set: the bottom of the rep range (10). */
export function defaultReps(exercise: Pick<StrengthExercise, 'repRange'>): number {
  return exercise.repRange[0];
}

export type WeightUnit = 'lb' | 'kg';

/** Stepper increment per unit. */
export function weightStep(unit: WeightUnit): number {
  return unit === 'lb' ? 5 : 2.5;
}

/** Light warm-up set weight: about half, rounded down to the stepper increment. */
export function warmupWeight(weight: number, unit: WeightUnit): number {
  const step = weightStep(unit);
  return Math.max(0, Math.floor(weight / 2 / step) * step);
}

/** The "add weight" hint: every done working set last time reached the top of the range. */
export function nextWeightHint(
  last: { weight: number; unit: WeightUnit; reps: (number | null)[] } | undefined,
  exercise: Pick<StrengthExercise, 'repRange'>,
): number | null {
  if (!last || last.reps.length === 0) return null;
  const top = exercise.repRange[1];
  if (!last.reps.every((r) => r !== null && r >= top)) return null;
  return last.weight + weightStep(last.unit);
}

/** m:ss for a millisecond count (rounded up so 0:01 shows until the end). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** A weight as entered: no trailing zeros, never converted. */
export function formatWeight(weight: number): string {
  return Number.isInteger(weight) ? String(weight) : String(Number(weight.toFixed(2)));
}
