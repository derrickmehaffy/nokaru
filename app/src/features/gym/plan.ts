/**
 * The starter program as pure functions (spec §9.1; the library is @nokaru/shared's, see library.ts).
 * The plan follows the sequence of sessions, never the calendar.
 */
import { EXERCISE_LIBRARY } from '@nokaru/shared';

import { rirFor, type ExerciseInfo } from './library';

/** The library's `sets` pin ("always 2") for a main exercise id. */
const setsPin = (id: string): string | undefined =>
  (EXERCISE_LIBRARY.exercises as readonly { id: string; sets?: string }[]).find((e) => e.id === id)?.sets;

export const REST_SECONDS = 90;
export const MAX_WEEK = 12;
/** Honest session length shown in headers (spec §9.1: about 50 minutes). */
export const SESSION_MINUTES = 50;

export interface SequencePosition {
  planWeek: number;
  rawWeek: number;
  slotInWeek: number;
  /** Past session 36: weeks 2+ rules continue, shown as "Week 12+" (A2). */
  beyondPlan: boolean;
}

/**
 * Where session N sits in the plan. Only strength sessions advance the
 * sequence (A1); missed calendar days don't matter.
 */
export function sequencePosition(sequenceNo: number): SequencePosition {
  const seq = Math.max(1, Math.floor(sequenceNo));
  const rawWeek = Math.floor((seq - 1) / 3) + 1;
  return {
    planWeek: Math.min(rawWeek, MAX_WEEK),
    rawWeek,
    slotInWeek: ((seq - 1) % 3) + 1,
    beyondPlan: rawWeek > MAX_WEEK,
  };
}

/** Plan week from the session's sequence number: 3 sessions per week, capped at 12. */
export function planWeek(sequenceNo: number): number {
  return sequencePosition(sequenceNo).planWeek;
}

/** The week label for headers: "12+" once past the 12-week plan. */
export function weekLabel(sequenceNo: number): string {
  const p = sequencePosition(sequenceNo);
  return p.beyondPlan ? `${MAX_WEEK}+` : String(p.planWeek);
}

export interface SetPrescription {
  requiredSets: number;
  optionalSets: number;
  maxSets: number;
}

/**
 * Sets for an exercise in a plan week (library volumeRamp; never indexed by
 * week): week 1 is 1 + 1 optional, weeks 2+ are 2 + 1 optional, and the
 * shoulder press stays at 2 from week 2 (A4). A lighter week drops one set and
 * the optional one (A3).
 */
export function setPrescription(
  week: number,
  exercise: Pick<ExerciseInfo, 'id'>,
  lighterWeek = false,
): SetPrescription {
  const p = setPlan(week, exercise);
  let requiredSets = p.base;
  let optionalSets = p.optional;
  if (lighterWeek) {
    requiredSets = Math.max(1, requiredSets - 1);
    optionalSets = 0;
  }
  return { requiredSets, optionalSets, maxSets: requiredSets + optionalSets };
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
export function setPlan(week: number, exercise: Pick<ExerciseInfo, 'id'>): SetPlan {
  const rir = rirFor(week);
  if (week <= 1) return { base: 1, optional: 1, rir };
  const pinned = setsPin(exercise.id)?.startsWith('always 2') ?? false;
  return { base: 2, optional: pinned ? 0 : 1, rir };
}

/** Default reps for a new set: the bottom of the rep range (10). */
export function defaultReps(exercise: Pick<ExerciseInfo, 'repRange'>): number {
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
