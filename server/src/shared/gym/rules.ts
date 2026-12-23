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

/**
 * The most working sets one lift can have in a session (owner feedback 2026-12-16: "I cannot add
 * more than 3 sets"). `maxSets` stays the plan's prescription; Add a set keeps going past it, the
 * extra sets optional, up to this ceiling. Every layer takes it: a lift's live snapshot rows
 * (LIVE_MAX_SETS_PER_EXERCISE, 20) fit it with its warm-ups, and the session's MAX_SETS (60) caps
 * the day as a whole.
 */
export const MAX_SETS_PER_LIFT = 10;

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

/** A lift's rep range (training-plans.md §6): `min` is the back-off line, `max` the add-weight line. */
export interface RepRange {
  min: number;
  max: number;
}
/** The built-in plan's range: back off under 8, add weight at 12 on every set, build to 15 on a big jump. */
export const DEFAULT_REP_RANGE: Readonly<RepRange> = Object.freeze({ min: 8, max: 12 });

export interface LoggedSet {
  weight: number;
  unit: WeightUnit;
  reps: number | null;
  done: boolean;
  warmup: boolean;
  /** eased-sets.md: a lighter set on a sore day; left out of progression like a warm-up. */
  eased?: boolean;
  /** #950: how the set felt; a hard last working set holds the weight (never speeds it up). */
  effort?: 'easy' | 'ok' | 'hard' | null;
  /** #950: a drop set is left out of progression like an eased one; `failure` holds like `hard`. */
  tag?: 'drop' | 'failure' | null;
}

export type ProgressionHint =
  | { type: 'firstTime'; copyKey: 'lift.firstTime' }
  | { type: 'hold'; reason: 'noCompletedWorkingSets'; copyKey: 'hint.none' }
  | { type: 'hold'; nextWeight: number; unit: WeightUnit; targetReps: number; copyKey: 'hint.holdWeight' }
  /** #950: every set reached the top, but the last working set was hard or taken to failure. */
  | { type: 'hold'; nextWeight: number; unit: WeightUnit; targetReps: number; copyKey: 'hint.holdHard' }
  | { type: 'backOff'; nextWeight: number; unit: WeightUnit; copyKey: 'hint.backOff' }
  | { type: 'repsTo15'; nextWeight: number; unit: WeightUnit; targetReps: number; copyKey: 'hint.repsTo15' }
  | { type: 'addWeight'; nextWeight: number; unit: WeightUnit; copyKey: 'hint.addWeight' }
  /** Assisted: every set reached the top of the range (12), so take one step of help off. */
  | { type: 'reduceAssist'; nextWeight: number; unit: WeightUnit; copyKey: 'hint.reduceAssist' }
  /** Assisted: 12 on every set with no help left on the stack. */
  | { type: 'unassisted'; copyKey: 'hint.unassisted' }
  /** Bodyweight or band: not yet 12 on every set. No weight is ever suggested. */
  | { type: 'repsTo12'; targetReps: number; copyKey: 'hint.repsTo12' }
  /** Bodyweight or band: 12 on every set, so make the move a little harder. */
  | { type: 'harder'; copyKey: 'hint.harder' };
/**
 * plan-week-values.md §2a (#1003): a scheduled lighter week's reduced weight, never an add. Its own
 * type, answered only when `lighterPct` is passed (the overloads below), so a caller that never
 * passes it (today's app) keeps the plain `ProgressionHint` and needs no `hint.lighter` copy yet.
 */
export type LighterHint = { type: 'lighter'; nextWeight: number; unit: WeightUnit; targetReps: number; copyKey: 'hint.lighter' };

/** The completed working sets: not warm-ups, not eased (eased-sets.md §3), and not drop sets (#950). */
const working = (sets: LoggedSet[]) => sets.filter((s) => s.done && !s.warmup && s.eased !== true && s.tag !== 'drop');

/**
 * eased-sets.md §3: an exercise's past sessions (newest first, each that session's sets for it)
 * with at least one completed working set that isn't eased. The first is "last time" and gives
 * `lastSessionSets`; the second gives `previousTopWeight`. A session whose working sets were all
 * eased is skipped, so the next suggestion comes from the last normal session.
 */
export function normalSessions<T extends LoggedSet>(history: ReadonlyArray<ReadonlyArray<T>>): T[][] {
  return history.filter((sets) => working([...sets]).length > 0).map((sets) => [...sets]);
}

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
export interface ProgressionHintInput {
  lastSessionSets: LoggedSet[] | null;
  increment: { value: number; unit: WeightUnit };
  previousTopWeight: { weight: number; unit: WeightUnit } | null;
  load?: ExerciseLoad;
  repRange?: RepRange;
  previousRange?: RepRange;
  lighterPct?: number;
  /** plan-week-values.md §2 (#1155): the lighter week's floor, see {@link progressionHintFor}. */
  floor?: number;
  [extra: string]: unknown;
}
/**
 * The hint, typed by what's passed: with `lighterPct` it may be a {@link LighterHint}; without it,
 * the plain `ProgressionHint` as before (the last overload, so `Parameters<typeof progressionHint>`
 * stays today's). A caller passing `lighterPct` only sometimes uses {@link progressionHintFor}.
 */
export function progressionHint(input: ProgressionHintInput & { lighterPct: number }): ProgressionHint | LighterHint;
export function progressionHint(input: ProgressionHintInput & { lighterPct?: undefined }): ProgressionHint;
export function progressionHint(input: ProgressionHintInput): ProgressionHint | LighterHint {
  return progressionHintFor(input);
}

/** The hint for any input (plan-week-values.md §2a): `lighterPct` optional, either answer type. */
export function progressionHintFor({
  lastSessionSets,
  increment,
  previousTopWeight,
  load = 'external',
  repRange = DEFAULT_REP_RANGE,
  previousRange,
  lighterPct,
  floor,
}: {
  lastSessionSets: LoggedSet[] | null;
  increment: { value: number; unit: WeightUnit };
  previousTopWeight: { weight: number; unit: WeightUnit } | null;
  load?: ExerciseLoad;
  /** training-plans.md §6: the rep range of the plan lift being started; the built-in 8–12 when absent. */
  repRange?: RepRange;
  /**
   * plan-week-values.md §2a (#1003): the range the last full session was done under. When its
   * `max` is above `repRange.max` (a block change), the top check uses it: one weight step only if
   * that session topped its old range. Absent: today's rule.
   */
  previousRange?: RepRange;
  /**
   * plan-week-values.md §2: a scheduled lighter week's load (50–95) for a lift that drops on one
   * (`dropsOnLighterWeek`). The answer is `lighter`, stepped down from today's `nextWeight`, never an
   * add. Absent: today's hint, unchanged.
   */
  lighterPct?: number;
  /**
   * plan-week-values.md §2 (#1155): the lowest weight a lighter week may reach, in `increment.unit`
   * (`emptyBarWeight`: the empty bar for a barbell lift). The drop never goes below it, and at or
   * below it there's no drop. Absent or 0: no floor but the §2 one.
   */
  floor?: number;
  [extra: string]: unknown;
}): ProgressionHint | LighterHint {
  if (lighterPct !== undefined) {
    // §2a: W is today's hint without lighterPct; a lighter week steps down from it, never adds
    const base = progressionHintFor({ lastSessionSets, increment, previousTopWeight, load, repRange, previousRange }) as ProgressionHint;
    if (!('nextWeight' in base) || load !== 'external') return base;
    const lighter = lighterWeight(base.nextWeight, lighterPct, round1(increment.value));
    const W = base.type === 'addWeight' && lastSessionSets ? round1(base.nextWeight - increment.value) : base.nextWeight;
    // §2 (#1155): never below the empty bar; at or below it, no drop (sets only)
    const bar = floor !== undefined && floor > 0 ? floor : 0;
    if (lighter === null || base.nextWeight <= bar) return { type: 'hold', nextWeight: W, unit: increment.unit, targetReps: repRange.max, copyKey: 'hint.holdWeight' };
    return { type: 'lighter', nextWeight: Math.max(lighter, bar), unit: increment.unit, targetReps: repRange.max, copyKey: 'hint.lighter' };
  }
  const { min, max } = repRange;
  // §2a: at a block change (a lower top), the last full session is judged against its own range
  const topMax = previousRange && previousRange.max > max ? previousRange.max : max;
  const high = Math.min(max + 3, 50);
  if (!lastSessionSets || lastSessionSets.length === 0) return { type: 'firstTime', copyKey: 'lift.firstTime' };

  const done = working(lastSessionSets);
  if (done.length === 0) return { type: 'hold', reason: 'noCompletedWorkingSets', copyKey: 'hint.none' };

  if (load === 'bodyweight' || load === 'band') {
    return done.every((s) => (s.reps ?? 0) >= max)
      ? { type: 'harder', copyKey: 'hint.harder' }
      : { type: 'repsTo12', targetReps: max, copyKey: 'hint.repsTo12' };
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
    if (harder && reps.some((r) => r < min)) {
      return { type: 'backOff', nextWeight: at(previousKg), unit, copyKey: 'hint.backOff' };
    }
  }

  if (reps.every((r) => r >= topMax)) {
    // #950: a hard (or to-failure) last working set holds the weight or the help: effort only ever
    // slows progression, never speeds it, and a session without effort follows the rule as before
    const last = done[done.length - 1];
    if (last.effort === 'hard' || last.tag === 'failure') return { type: 'hold', nextWeight: at(topKg), unit, targetReps: max, copyKey: 'hint.holdHard' };
    const incrementKg = toKg(increment.value, increment.unit);
    if (assisted) {
      const nextKg = topKg - incrementKg;
      // Help at most one increment (+ 0.05 kg) leaves none to take off: never "0 lb of help"
      if (nextKg <= SAME_WEIGHT_KG) return { type: 'unassisted', copyKey: 'hint.unassisted' };
      return { type: 'reduceAssist', nextWeight: at(nextKg), unit, copyKey: 'hint.reduceAssist' };
    }
    // Exactly 10% is not "more than 10%" (A9)
    if (incrementKg / topKg > 0.1 + EPS && reps.some((r) => r < high)) {
      return { type: 'repsTo15', nextWeight: at(topKg), unit, targetReps: high, copyKey: 'hint.repsTo15' };
    }
    return { type: 'addWeight', nextWeight: at(topKg + incrementKg), unit, copyKey: 'hint.addWeight' };
  }

  return { type: 'hold', nextWeight: at(topKg), unit, targetReps: max, copyKey: 'hint.holdWeight' };
}

/**
 * plan-week-values.md §2: a lighter week's weight: down from the working weight `W` in whole
 * increments, the fewest that reach `W × pct/100` or below and always at least one. Null when
 * `W ≤ inc` or the result would be 0 or less (the floor: no drop, sets-only).
 */
export function lighterWeight(W: number, pct: number, inc: number): number | null {
  if (!(W > inc) || !(inc > 0)) return null;
  const steps = Math.max(1, Math.ceil(Math.round(((W * (1 - pct / 100)) / inc) * 1e9) / 1e9));
  const out = Math.round((W - steps * inc) * 1000) / 1000;
  return out > 0 ? out : null;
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

/** Days from one local YYYY-MM-DD date to another (no time zone involved: both are local already). */
const daysFrom = (from: string, to: string): number => {
  const day = (d: string) => {
    const [y, m, dd] = d.split('-').map(Number);
    return Math.round(Date.UTC(y, m - 1, dd) / 86_400_000);
  };
  return day(to) - day(from);
};

/** Days that must pass after a change before the next step up. */
export const INCLINE_CHANGE_GAP_DAYS = 7;

/** Days after the first logged walk that unlock incline progression without strength sessions. */
export const INCLINE_UNLOCK_DAYS = 28;
/** Walks logged that the walks-only unlock also needs (one walk, then four weeks off, isn't enough). */
export const INCLINE_UNLOCK_WALKS = 6;

/**
 * The next structured incline walk. Locked until plan week 5, or until 28 days after the first
 * logged walk (`firstWalkDate` with `today`) with at least 6 walks logged (`walksLogged`), whichever
 * comes first: a walks-only user's plan week never moves, since it counts strength sessions.
 * `lastSession` is the last **structured** incline walk (null before the first one), never an easy
 * walk from before the unlock, so the first decision after unlocking holds at the start. A hard or painful walk always undoes the
 * last change, even right after one (safety first). An easy or moderate one steps up at most once
 * every 7 days: +5 min and +1% peak alternate, starting with duration (A11), within 45 min and 8%
 * (A12), and within the treadmill's own maximum when `cap` is given.
 *
 * The 7 days count from `lastChangeDate`, the user's local date of the last change (up or back),
 * to `today`, both from `localDateOf(…, timeZone)`. Calendar days, not plan weeks: the plan week
 * only moves with strength sessions, so a walks-only user would otherwise change once ever. Without
 * `today`, `changedThisWeek` decides (the shape of the research vectors).
 */
export function inclineStep({
  state,
  lastSession,
  planWeek,
  changedThisWeek = false,
  lastChangeDate,
  firstWalkDate,
  walksLogged = 0,
  today,
  cap,
}: {
  state: InclineState;
  lastSession: { rating: WalkRating; painOverADay: boolean } | null;
  planWeek: number;
  /** Used only without `today`: whether a change happened within the last 7 days. */
  changedThisWeek?: boolean;
  /** The local date (YYYY-MM-DD) of the last change, up or back; null when there's been none. */
  lastChangeDate?: string | null;
  /** The local date (YYYY-MM-DD) of the user's first logged walk; with `today`, 28 days (and 6 walks) unlock. */
  firstWalkDate?: string | null;
  /** Walks the user has logged in all; the walks-only unlock needs at least 6. */
  walksLogged?: number;
  /** The local date (YYYY-MM-DD) of this decision. */
  today?: string;
  /** The treadmill's highest incline (`inclineCap(equipment)`); the plan's 8% when left out. */
  cap?: number | null;
}): InclineStep {
  const { durationMin, peakInclinePct, lastChange } = state;
  const maxIncline = Math.min(MAX_INCLINE_PCT, cap ?? MAX_INCLINE_PCT);
  const unlockedByWalks =
    today !== undefined &&
    firstWalkDate != null &&
    daysFrom(firstWalkDate, today) >= INCLINE_UNLOCK_DAYS &&
    walksLogged >= INCLINE_UNLOCK_WALKS;
  if (planWeek < INCLINE_START_WEEK && !unlockedByWalks) return { action: 'locked', durationMin, peakInclinePct };
  if (!lastSession) return { action: 'hold', durationMin, peakInclinePct, lastChange };

  // Safety first: too hard or painful always steps back, however recent the last change
  if (lastSession.rating === 'hard' || lastSession.rating === 'veryHard' || lastSession.painOverADay) {
    if (lastChange === 'duration') return { action: 'stepBack', durationMin: durationMin - STEP_MIN, peakInclinePct, lastChange: null };
    if (lastChange === 'incline') return { action: 'stepBack', durationMin, peakInclinePct: peakInclinePct - STEP_PCT, lastChange: null };
    return { action: 'repeat', durationMin, peakInclinePct, lastChange: null };
  }

  // Only steps up are limited to one a week
  const recent =
    today !== undefined ? lastChangeDate != null && daysFrom(lastChangeDate, today) < INCLINE_CHANGE_GAP_DAYS : changedThisWeek;
  if (recent) return { action: 'hold', durationMin, peakInclinePct, lastChange };

  const durationCapped = durationMin >= MAX_WALK_MIN;
  const inclineCapped = peakInclinePct >= maxIncline;
  if (durationCapped && inclineCapped) return { action: 'maxed', durationMin, peakInclinePct, lastChange };

  const preferred: InclineChange = lastChange === 'duration' ? 'incline' : 'duration';
  const change: InclineChange = preferred === 'duration' ? (durationCapped ? 'incline' : 'duration') : inclineCapped ? 'duration' : 'incline';
  return change === 'duration'
    ? { action: 'progress', durationMin: Math.min(MAX_WALK_MIN, durationMin + STEP_MIN), peakInclinePct, lastChange: 'duration' }
    : { action: 'progress', durationMin, peakInclinePct: Math.min(maxIncline, peakInclinePct + STEP_PCT), lastChange: 'incline' };
}

/** A session's repeat fields (gym-repeats.md): set on a repeat or a routine session, absent on a plan session. */
export interface OffPlanFields {
  repeatOf?: string | null;
  routineId?: string | null;
  /** training-plans.md §5: set on a session done on a custom plan. */
  planId?: string | null;
}

/**
 * gym-repeats.md §1, training-plans.md §5: a built-in plan session has no `repeatOf`, no
 * `routineId` and no `planId`. A custom-plan session is off the built-in plan, as a repeat is.
 */
export const isPlanSession = (s: OffPlanFields): boolean => (s.repeatOf ?? null) === null && (s.routineId ?? null) === null && (s.planId ?? null) === null;

/** gym-repeats.md §5: what a session is, for labels. */
export const sessionKind = (s: OffPlanFields): 'plan' | 'repeat' | 'routine' => ((s.routineId ?? null) !== null ? 'routine' : (s.repeatOf ?? null) !== null ? 'repeat' : 'plan');

/**
 * gym-repeats.md §2: the highest plan sequenceNo (0 with no plan session). An off-plan session takes
 * it (and its planWeek) when it starts; the next plan session is this plus one.
 */
export const highestPlanSequenceNo = (sessions: ReadonlyArray<OffPlanFields & { sequenceNo: number }>): number =>
  sessions.reduce((max, s) => (isPlanSession(s) && s.sequenceNo > max ? s.sequenceNo : max), 0);
