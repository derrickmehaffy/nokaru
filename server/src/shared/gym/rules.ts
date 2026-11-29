/**
 * The gym plan's rules (spec §9.1–9.2), as pure functions shared by the app, the server and the
 * MCP: one implementation (phase 2, D4). The rules and decisions A1–A12 are
 * docs/research/library/gym-logic-vectors.md; every vector there is a test.
 */
import { EXERCISE_LIBRARY, type ExerciseLoad } from './library';

const KG_PER_LB = 0.45359237;
const EPS = 1e-9;
/** Weights closer than this (in kg) are the same weight: a set logged as 88.2 lb is 40 kg. */
const SAME_WEIGHT_KG = 0.05;

export type WeightUnit = 'lb' | 'kg';

const toKg = (weight: number, unit: WeightUnit) => (unit === 'lb' ? weight * KG_PER_LB : weight);
const fromKg = (kg: number, unit: WeightUnit) => (unit === 'lb' ? kg / KG_PER_LB : kg);
const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;

// --- 1. Sequence → week --------------------------------------------------------------------------

export const PLAN_WEEKS = 12;
export const SESSIONS_PER_WEEK = 3;

export interface WeekOf {
  planWeek: number;
  rawWeek: number;
  slotInWeek: number;
  /** Past session 36: the app shows "Week 12+" and keeps the weeks 2+ rules (A2). */
  beyondPlan: boolean;
}

/** The week of the plan for the Nth strength session (A1: only strength sessions count). */
export function weekOf(sequenceNo: number): WeekOf {
  if (!Number.isInteger(sequenceNo) || sequenceNo < 1) throw new RangeError('sequenceNo must be a whole number from 1');
  const rawWeek = Math.floor((sequenceNo - 1) / SESSIONS_PER_WEEK) + 1;
  return {
    planWeek: Math.min(rawWeek, PLAN_WEEKS),
    rawWeek,
    slotInWeek: ((sequenceNo - 1) % SESSIONS_PER_WEEK) + 1,
    beyondPlan: rawWeek > PLAN_WEEKS,
  };
}

// --- 2. Sets prescription ------------------------------------------------------------------------

type LibraryExercise = { id: string; sets?: string; swaps?: ReadonlyArray<{ id: string }> };
const EXERCISES = EXERCISE_LIBRARY.exercises as ReadonlyArray<LibraryExercise>;

/** The plan slot an exercise fills: its own id for a main exercise, the main's for a swap. */
export function slotOf(exerciseId: string): string | null {
  for (const main of EXERCISES) {
    if (main.id === exerciseId || main.swaps?.some((s) => s.id === exerciseId)) return main.id;
  }
  return null;
}

/** Slots whose working sets stay at 2 from week 2 (the library's `sets: "always 2"`). */
const ALWAYS_TWO = new Set(EXERCISES.filter((e) => e.sets === 'always 2').map((e) => e.id));

export interface SetsPrescription {
  requiredSets: number;
  optionalSets: number;
  maxSets: number;
}

/**
 * Sets for an exercise (or its swap: the slot decides). Week 1: 1, plus 1 optional. Weeks 2+: 2,
 * plus 1 optional (none for the shoulder press). A lighter week removes one set (at least 1) and
 * the optional one (A3, A4).
 */
export function setsFor({ planWeek, exercise, lighterWeek }: { planWeek: number; exercise: string; lighterWeek: boolean }): SetsPrescription {
  const slot = slotOf(exercise) ?? exercise;
  let requiredSets = planWeek <= 1 ? 1 : 2;
  let optionalSets = planWeek <= 1 ? 1 : ALWAYS_TWO.has(slot) ? 0 : 1;
  if (lighterWeek) {
    requiredSets = Math.max(1, requiredSets - 1);
    optionalSets = 0;
  }
  return { requiredSets, optionalSets, maxSets: requiredSets + optionalSets };
}

// --- 3. Progression hint -------------------------------------------------------------------------

export interface LoggedSet {
  weight: number;
  unit: WeightUnit;
  reps: number | null;
  done: boolean;
  warmup: boolean;
}

export type ProgressionHint =
  | { type: 'firstTime'; copyKey: 'lift.firstTime' }
  | { type: 'hold'; reason: 'noCompletedWorkingSets'; copyKey: 'hint.none' }
  | { type: 'hold'; nextWeight: number; unit: WeightUnit; targetReps: 12; copyKey: 'hint.holdWeight' }
  | { type: 'backOff'; nextWeight: number; unit: WeightUnit; copyKey: 'hint.backOff' }
  | { type: 'repsTo15'; nextWeight: number; unit: WeightUnit; targetReps: 15; copyKey: 'hint.repsTo15' }
  | { type: 'addWeight'; nextWeight: number; unit: WeightUnit; copyKey: 'hint.addWeight' }
  /** Assisted: every set reached 12, so take one step of help off. */
  | { type: 'reduceAssist'; nextWeight: number; unit: WeightUnit; copyKey: 'hint.reduceAssist' }
  /** Assisted: 12 on every set with no help left on the stack. */
  | { type: 'unassisted'; copyKey: 'hint.unassisted' }
  /** Bodyweight or band: not yet 12 on every set. No weight is ever suggested. */
  | { type: 'repsTo12'; targetReps: 12; copyKey: 'hint.repsTo12' }
  /** Bodyweight or band: 12 on every set, so make the move a little harder. */
  | { type: 'harder'; copyKey: 'hint.harder' };

const working = (sets: LoggedSet[]) => sets.filter((s) => s.done && !s.warmup);

/**
 * The hardest completed working set's weight (A7): the heaviest for a loaded move, the least help
 * for an assisted one (`load: 'assisted'`, where more weight on the stack is easier). The weight the
 * app prefills and passes back as `previousTopWeight`. `null` with no completed working set.
 */
export function topWorkingWeight(sets: LoggedSet[], load: ExerciseLoad = 'external'): { weight: number; unit: WeightUnit } | null {
  const w = working(sets);
  if (w.length === 0) return null;
  const pick = load === 'assisted' ? (a: number, b: number) => a < b : (a: number, b: number) => a > b;
  const top = w.reduce((best, s) => (pick(toKg(s.weight, s.unit), toKg(best.weight, best.unit)) ? s : best));
  return { weight: top.weight, unit: top.unit };
}

/**
 * The next-session hint for one exercise id (a swap has its own history, A5), from its last
 * session's sets. Weights are compared in kg and answered in the machine's increment unit, to 0.1
 * (A10). Only completed working sets count (A6), and only those at the top weight (A7).
 *
 * `load` (the exercise's `exerciseLoad`, `external` when left out) changes the direction:
 * - `assisted`: the weight is help, so the top is the least help, progress takes one increment of
 *   help off, or `unassisted` when that leaves no help (never "0 lb of help"), and the back-off
 *   follows a cut in help. The 10% rule (A9) doesn't
 *   apply: one step of help is a small share of the body's weight, which this rule doesn't know.
 * - `bodyweight` and `band`: no weight is ever suggested. Under 12 on any working set → repsTo12;
 *   12 on every set → harder (a lower bench, a stronger band).
 */
export function progressionHint({
  lastSessionSets,
  increment,
  previousTopWeight,
  load = 'external',
}: {
  lastSessionSets: LoggedSet[] | null;
  increment: { value: number; unit: WeightUnit };
  previousTopWeight: { weight: number; unit: WeightUnit } | null;
  load?: ExerciseLoad;
  [extra: string]: unknown;
}): ProgressionHint {
  if (!lastSessionSets || lastSessionSets.length === 0) return { type: 'firstTime', copyKey: 'lift.firstTime' };

  const done = working(lastSessionSets);
  if (done.length === 0) return { type: 'hold', reason: 'noCompletedWorkingSets', copyKey: 'hint.none' };

  if (load === 'bodyweight' || load === 'band') {
    return done.every((s) => (s.reps ?? 0) >= 12)
      ? { type: 'harder', copyKey: 'hint.harder' }
      : { type: 'repsTo12', targetReps: 12, copyKey: 'hint.repsTo12' };
  }

  const assisted = load === 'assisted';
  const unit = increment.unit;
  const top = topWorkingWeight(lastSessionSets, load)!;
  const topKg = toKg(top.weight, top.unit);
  const atTop = done.filter((s) => Math.abs(toKg(s.weight, s.unit) - topKg) < SAME_WEIGHT_KG);
  const reps = atTop.map((s) => s.reps ?? 0);
  const at = (kg: number) => round1(fromKg(kg, unit));

  // Back-off only after the move got harder: more weight, or less help (A8)
  if (previousTopWeight) {
    const previousKg = toKg(previousTopWeight.weight, previousTopWeight.unit);
    const harder = assisted ? topKg < previousKg - SAME_WEIGHT_KG : topKg > previousKg + SAME_WEIGHT_KG;
    if (harder && reps.some((r) => r < 8)) {
      return { type: 'backOff', nextWeight: at(previousKg), unit, copyKey: 'hint.backOff' };
    }
  }

  if (reps.every((r) => r >= 12)) {
    const incrementKg = toKg(increment.value, increment.unit);
    if (assisted) {
      const nextKg = topKg - incrementKg;
      // Help at most one increment (+ 0.05 kg) leaves none to take off: never "0 lb of help"
      if (nextKg <= SAME_WEIGHT_KG) return { type: 'unassisted', copyKey: 'hint.unassisted' };
      return { type: 'reduceAssist', nextWeight: at(nextKg), unit, copyKey: 'hint.reduceAssist' };
    }
    // Exactly 10% is not "more than 10%" (A9)
    if (incrementKg / topKg > 0.1 + EPS && reps.some((r) => r < 15)) {
      return { type: 'repsTo15', nextWeight: at(topKg), unit, targetReps: 15, copyKey: 'hint.repsTo15' };
    }
    return { type: 'addWeight', nextWeight: at(topKg + incrementKg), unit, copyKey: 'hint.addWeight' };
  }

  return { type: 'hold', nextWeight: at(topKg), unit, targetReps: 12, copyKey: 'hint.holdWeight' };
}

// --- 4. Incline-walk progression -----------------------------------------------------------------

export const INCLINE_START_WEEK = 5;
export const MAX_WALK_MIN = 45;
export const MAX_INCLINE_PCT = 8;
const STEP_MIN = 5;
const STEP_PCT = 1;

export type InclineChange = 'duration' | 'incline';
export interface InclineState {
  durationMin: number;
  peakInclinePct: number;
  lastChange: InclineChange | null;
}
export type WalkRating = 'easy' | 'moderate' | 'hard' | 'veryHard';

export type InclineStep =
  | { action: 'locked'; durationMin: number; peakInclinePct: number }
  | ({ action: 'hold' | 'progress' | 'stepBack' | 'repeat' | 'maxed' } & InclineState);

/**
 * The next structured incline walk. Locked before week 5; one change a week; a hard or painful
 * walk undoes the last change; an easy or moderate one alternates +5 min and +1% peak, starting
 * with duration (A11), within 45 min and 8% (A12), and within the treadmill's own maximum when
 * `cap` is given.
 */
export function inclineStep({
  state,
  lastSession,
  planWeek,
  changedThisWeek,
  cap,
}: {
  state: InclineState;
  lastSession: { rating: WalkRating; painOverADay: boolean } | null;
  planWeek: number;
  changedThisWeek: boolean;
  /** The treadmill's highest incline (`inclineCap(equipment)`); the plan's 8% when left out. */
  cap?: number | null;
}): InclineStep {
  const { durationMin, peakInclinePct, lastChange } = state;
  const maxIncline = Math.min(MAX_INCLINE_PCT, cap ?? MAX_INCLINE_PCT);
  if (planWeek < INCLINE_START_WEEK) return { action: 'locked', durationMin, peakInclinePct };
  if (!lastSession || changedThisWeek) return { action: 'hold', durationMin, peakInclinePct, lastChange };

  if (lastSession.rating === 'hard' || lastSession.rating === 'veryHard' || lastSession.painOverADay) {
    if (lastChange === 'duration') return { action: 'stepBack', durationMin: durationMin - STEP_MIN, peakInclinePct, lastChange: null };
    if (lastChange === 'incline') return { action: 'stepBack', durationMin, peakInclinePct: peakInclinePct - STEP_PCT, lastChange: null };
    return { action: 'repeat', durationMin, peakInclinePct, lastChange: null };
  }

  const durationCapped = durationMin >= MAX_WALK_MIN;
  const inclineCapped = peakInclinePct >= maxIncline;
  if (durationCapped && inclineCapped) return { action: 'maxed', durationMin, peakInclinePct, lastChange };

  const preferred: InclineChange = lastChange === 'duration' ? 'incline' : 'duration';
  const change: InclineChange = preferred === 'duration' ? (durationCapped ? 'incline' : 'duration') : inclineCapped ? 'duration' : 'incline';
  return change === 'duration'
    ? { action: 'progress', durationMin: Math.min(MAX_WALK_MIN, durationMin + STEP_MIN), peakInclinePct, lastChange: 'duration' }
    : { action: 'progress', durationMin, peakInclinePct: Math.min(maxIncline, peakInclinePct + STEP_PCT), lastChange: 'incline' };
}
