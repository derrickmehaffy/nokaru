/**
 * The weekly check-in's inputs, assembled from local data for the shared rules (@nokaru/shared:
 * `lossRate`/`lossRateExact`, `checkInDecision`, `stepsBaseline`, `stepRamp`, `proteinDays`,
 * `ifThenReduce`, `suggestionArea`). The app has no check-in rules of its own: this only reads.
 *
 * Every number is taken at the check-in's Monday (`weekOf`, week.ts):
 * - the week in review is the last complete tracking week (days 7n−6…7n, n = complete weeks), so
 *   the Monday's own data is never in it (A2) and a mid-week start keeps its weeks (A3);
 * - the rate window is the last 3 complete weeks (from week 4; before that the rate is `tooEarly`).
 *
 * Reads are narrow (roadmap §3.6): each table is read for the window's date range only, and the
 * trend for at most {@link TREND_LOOKBACK_DAYS} days before the week's end.
 *
 * What comes from past check-ins arrives through {@link CheckInHistory} (the `check_ins` table,
 * through `checkInHistory` in data.ts), and step data through {@link StepsSource} (daily_steps,
 * PR 13; null without a steps source).
 */
import { and, between, isNull } from 'drizzle-orm';
import {
  goalCheckInDecision,
  type GoalCheckInDecision,
  completeWeeksAt,
  contextTagFor,
  DAY_TAG_SINCE_DAYS,
  dateOfTrackingDay,
  emaTrend,
  ifThenReduce,
  insidePause,
  overlapsPause,
  pausedOn,
  lossRateExact,
  proteinDayFor,
  proteinDays,
  stepRamp,
  trackingDay,
  type CheckInDecisionInput,
  type IfThenEvent,
  type IfThenEventRecord,
  type IfThenPlan,
  type LossRateInput,
  type PlanArea,
  type Profile,
  type StepRampInput,
  type StepWeek,
  type SuggestionInput,
  type Targets,
  type stepsBaseline,
} from '@nokaru/shared';

import type { Db } from '@/data/db';
import * as queries from '@/data/queries';
import { dayOffs, mealEntries } from '@/data/schema';
import { activitiesBetween } from '@/features/activity/minutes';
import { tagsBetween } from '@/features/daytags/data';
import { workoutSessions } from '@/features/gym/schema';
import { livePauses } from '@/features/pauses/data';
import { addDays, mondayOf } from './week';

/** The trend (hero and "since you started") reads at most this many days, ending with the week. */
export const TREND_LOOKBACK_DAYS = queries.WEIGH_IN_WINDOW_DAYS;

/**
 * One past check-in, as the check-in rules need it: the fields of a `check_ins` row (S-CI2) that
 * later check-ins read. PR 15 maps the table's rows to this.
 */
export interface PastCheckIn {
  /** Its Monday (`YYYY-MM-DD`). */
  weekOf: string;
  weekNo: number;
  /**
   * The local date it was completed (`completedAt` in the profile's zone), or null when it
   * was opened but not completed. An accepted change dates from here, or from `weekOf` if null;
   * a decline always dates from `weekOf` (the 14-day cooldown counts from the check-in's Monday).
   */
  completedOn: string | null;
  /**
   * The answer to the target offer (the adaptive offer or the fast-loss +200). Later is no state
   * (A14). An accepted fast +200 that was then undone is stored as `null`: the target is back where
   * it was, so it isn't a target change. So null means either unanswered or undone; a clash merge
   * (merge.ts) may fill it with a rival's accepted / declined, but not on a completed row that
   * had an offer (answered, then undone).
   */
  adjustmentResponse: 'accepted' | 'declined' | 'later' | null;
  /**
   * Set whenever the steps target changed in that check-in: `action` 'baseline' (first target),
   * 'raise' (automatic, A19), 'stepBack' (accepted, A20) or 'offer' (the accepted +3,000 option);
   * `undone` when the raise was undone (Keep {old}). Null when the steps target didn't change.
   */
  stepsChange: { action: string; from: number; to: number; undone: boolean } | null;
  /** The if-then events recorded in it, in order (`check-ins.ifThenEvents`). */
  ifThenEvents: readonly IfThenEventRecord[];
}

/** Past check-ins: in-memory in tests, the `check_ins` table in the app (`checkInHistory`, data.ts). */
export interface CheckInHistory {
  /**
   * Every check-in with a `weekOf` before this one, oldest first. All of them: the if-then plans
   * are rebuilt by replaying every event (one row a week, so at most a few hundred).
   */
  before(weekOf: string): readonly PastCheckIn[];
  /** The latest `weekOf` with a completed check-in, or null (for `isCheckInDue`). */
  lastCompletedWeekOf(): string | null;
}

/**
 * Days with step data in a date range (`daily_steps` from PR 13). A missing day has no data. The
 * rows keep the phone's days (PM ruling) and are matched by their stored `localDate` as-is; the
 * range comes from the check-in's weeks, never from the device clock.
 */
export interface StepsSource {
  daysBetween(from: string, to: string): readonly { localDate: string; steps: number }[];
}

/** An if-then plan with its own words, from the event that created it. */
export type PlanWithWords = IfThenPlan & { cue?: string; action?: string };

export interface CheckInStats {
  /** The week's average over logged, non-day-off days (A16); null under 3 such days. */
  avgKcal: number | null;
  /** Out of logged, non-day-off days (A22). */
  proteinDays: { reached: number; of: number };
  /** Over the days with step data; null without any (or without step data at all). */
  avgSteps: number | null;
  /** The week's cardio minutes, plus ad-hoc workouts' moving time (information only). */
  activeMinutes: number;
  /** Sessions with a done working set. */
  strength: number;
  /** Cardio-only sessions, plus ad-hoc workouts (timed here or imported). */
  bonus: number;
  /** Days with a meal or a day off (A15). */
  loggedDays: number;
  /** The trend at the week's end minus a week earlier (negative is down); null without both. */
  trendChangeKg: number | null;
  /** The trend at the week's end minus the profile start weight; null without weigh-ins. */
  sinceStartKg: number | null;
  /**
   * The week in review day by day (Monday first), for the sheet's sparklines: null on a day with
   * no meal, a day off, or a meal still estimating.
   */
  daily: { kcal: (number | null)[]; proteinG: (number | null)[] };
}

export interface CheckInInputs {
  week: { weekOf: string; weekNo: number; completeWeeks: number; asOfDay: number };
  /** For `lossRate` / `lossRateExact` (pass the exact one to the decision). */
  lossRate: LossRateInput;
  decision: Omit<CheckInDecisionInput, 'rate'>;
  /**
   * maintenance.md §3 (#958): the goal check-in's extra facts. `prevTrendKg` is the trend at
   * `statsTo − 7` from the same series as `trendKg`; `maintainSinceDay` is the tracking day of the
   * profile's `maintainSince`. Null when not known.
   */
  goalFacts: { prevTrendKg: number | null; maintainSinceDay: number | null };
  /** Both null without a steps source (never connected, no stored day): no steps lines, no steps offer. */
  steps: { baseline: Parameters<typeof stepsBaseline>[0] | null; ramp: StepRampInput | null };
  stats: CheckInStats;
  /** The plans before this week's `checkIn` event, and the suggestion inputs. */
  ifThen: { plans: PlanWithWords[]; area: SuggestionInput };
}

export interface AssembleArgs {
  /** The profile's today (profileToday). */
  today: string;
  profile: Profile;
  /** `calories`: the current daily target (the profile's override, else computed); `tdee`, `proteinG` as computed. */
  targets: Pick<Targets, 'calories' | 'proteinG' | 'tdee'>;
  medicationMode: boolean;
  /** Whether a workout plan is active (the workouts gap, A31). */
  planActive: boolean;
  history: CheckInHistory;
  /** daily_steps (model.ts checkInStepsSource); null without a steps source. */
  steps: StepsSource | null;
}

const r3 = (x: number): number => {
  const r = Math.round(x * 1000) / 1000;
  return r === 0 ? 0 : r;
};

/** A stored if-then record as the reducer's event; null when it lacks what its type needs. */
function toEvent(r: IfThenEventRecord): IfThenEvent | null {
  switch (r.type) {
    case 'checkIn':
      return r.safetyMessage === undefined ? { week: r.week, type: 'checkIn' } : { week: r.week, type: 'checkIn', safetyMessage: r.safetyMessage };
    case 'tryIt':
      if (!r.area) return null;
      return r.kind ? { week: r.week, type: 'tryIt', area: r.area, kind: r.kind } : { week: r.week, type: 'tryIt', area: r.area };
    case 'stuckYes':
    case 'stuckNo':
    case 'remove':
      return r.id === undefined ? null : { week: r.week, type: r.type, id: r.id };
    default:
      // a type this app doesn't know (a newer app wrote it): skipped, the plans are unchanged
      return null;
  }
}

/** The plan list rebuilt by replaying every stored event through `ifThenReduce`, with each plan's words. */
export function replayPlans(past: readonly PastCheckIn[]): PlanWithWords[] {
  return applyIfThenEvents(
    [],
    past.flatMap((c) => c.ifThenEvents),
  );
}

/**
 * `records` applied in order to `start` through `ifThenReduce` (records it can't read are
 * skipped); a plan created on the way gets its record's words. Pure.
 *
 * A `remove` that names the plan's `area` / `kind` is skipped (not found) when the plan with that
 * id has another area or kind: a crossed merge can renumber a week's new plans (merge.ts), and the
 * remove must never take another device's plan. A remove without them (stored before they were
 * written) applies by id as before. `createdWeek` isn't carried: the shared IfThenEventRecord has
 * no such field and the server would drop it.
 */
function removeMatches(plans: readonly IfThenPlan[], r: IfThenEventRecord): boolean {
  const target = plans.find((p) => p.id === r.id);
  if (!target) return false;
  if (r.area !== undefined && target.area !== r.area) return false;
  if (r.kind !== undefined && target.kind !== r.kind) return false;
  return true;
}

export function applyIfThenEvents(start: readonly PlanWithWords[], records: readonly IfThenEventRecord[]): PlanWithWords[] {
  let plans: IfThenPlan[] = [...start];
  const words = new Map<number, { cue?: string; action?: string }>();
  for (const record of records) {
    const event = toEvent(record);
    if (!event) continue;
    if (record.type === 'remove' && !removeMatches(plans, record)) continue;
    const out = ifThenReduce(plans, event);
    plans = out.plans;
    if ('created' in out.result) {
      const w: { cue?: string; action?: string } = {};
      if (record.cue) w.cue = record.cue;
      if (record.action) w.action = record.action;
      words.set(out.result.created, w);
    }
  }
  return plans.map((p) => ({ ...p, ...words.get(p.id) }));
}

/**
 * The target history at check-in `weekNo`:
 * - `lastTargetChangeDay`: the tracking day of the latest accepted offer, applied (not undone)
 *   raise or accepted step-back (A14);
 * - `lastDeclineDay`: the latest declined offer's Monday (`weekOf`, whatever day it was answered),
 *   so the 14-day cooldown ends in time for the check-in 2 weeks later; Later records nothing (A14);
 * - `weeksAtCurrentTarget`: weeks since the steps target last changed (a baseline, raise, undo,
 *   step-back or accepted steps offer), or since the start when it never has (A19).
 */
export function targetHistory(
  past: readonly PastCheckIn[],
  startDate: string,
  weekNo: number,
): { lastTargetChangeDay: number | null; lastDeclineDay: number | null; weeksAtCurrentTarget: number } {
  let lastTargetChangeDay: number | null = null;
  let lastDeclineDay: number | null = null;
  let lastStepsWeek: number | null = null;
  const latest = (a: number | null, b: number) => (a === null || b > a ? b : a);
  for (const c of past) {
    const dayOf = trackingDay(startDate, c.completedOn ?? c.weekOf);
    const mondayDay = trackingDay(startDate, c.weekOf);
    const s = c.stepsChange;
    const applied = s !== null && !s.undone && (s.action === 'raise' || s.action === 'stepBack');
    if (c.adjustmentResponse === 'accepted' || applied) lastTargetChangeDay = latest(lastTargetChangeDay, dayOf);
    if (c.adjustmentResponse === 'declined') lastDeclineDay = latest(lastDeclineDay, mondayDay);
    if (s !== null) lastStepsWeek = latest(lastStepsWeek, c.weekNo);
  }
  return { lastTargetChangeDay, lastDeclineDay, weeksAtCurrentTarget: weekNo - (lastStepsWeek ?? 0) };
}

interface DayFacts {
  meals: number;
  kcal: number;
  /** Protein of the meals with calories (an estimating meal's protein isn't known either). */
  /** Every meal has calories (none still estimating or failed). */
  kcalKnown: boolean;
  proteinG: number;
  dayOff: boolean;
}

/**
 * The check-in's inputs for the week of `today`. Call it once the check-in is due
 * (`isCheckInDue`); it throws before the first complete tracking week.
 */
export function assembleInputs(db: Db, a: AssembleArgs): CheckInInputs {
  const { profile, targets } = a;
  const start = profile.startDate;
  const weekOf = mondayOf(a.today);
  const asOfDay = trackingDay(start, weekOf);
  const n = completeWeeksAt(asOfDay);
  if (n < 1) throw new Error('assembleInputs: no complete tracking week yet (check isCheckInDue first)');

  const date = (d: number) => dateOfTrackingDay(start, d);
  const weekDates = (w: number) => Array.from({ length: 7 }, (_, i) => date(7 * (w - 1) + 1 + i));
  const statsTo = date(7 * n);
  // The rate window's weeks (3 from week 4; fewer before, for the logging counts only)
  const windowWeeks = Math.min(3, n);
  const firstWindowWeek = n - windowWeeks + 1;
  const rangeFrom = date(7 * (firstWindowWeek - 1) + 1);

  // Food: meals and days off over the window (it holds last week too)
  const days = new Map<string, DayFacts>();
  const factsOf = (d: string): DayFacts => {
    let f = days.get(d);
    if (!f) {
      f = { meals: 0, kcal: 0, kcalKnown: true, proteinG: 0, dayOff: false };
      days.set(d, f);
    }
    return f;
  };
  const meals = db
    .select({ localDate: mealEntries.localDate, calories: mealEntries.calories, proteinG: mealEntries.proteinG })
    .from(mealEntries)
    .where(and(isNull(mealEntries.deletedAt), between(mealEntries.localDate, rangeFrom, statsTo)))
    .all();
  for (const m of meals) {
    const f = factsOf(m.localDate);
    f.meals += 1;
    if (m.calories === null) f.kcalKnown = false;
    else {
      f.kcal += m.calories;
      f.proteinG += m.proteinG ?? 0;
    }
  }
  const offs = db
    .select({ localDate: dayOffs.localDate })
    .from(dayOffs)
    .where(and(isNull(dayOffs.deletedAt), between(dayOffs.localDate, rangeFrom, statsTo)))
    .all();
  for (const o of offs) factsOf(o.localDate).dayOff = true;

  const breaks = livePauses(db);
  const isLogged = (d: string) => {
    const f = days.get(d);
    return !!f && (f.meals > 0 || f.dayOff);
  };
  // Planned breaks (pauses.md §3a): for the decision and the if-then gaps a paused day counts as
  // logged, as a day off does (A15), so a week around a break is never notEnoughLogging. The
  // "Days logged" stat the user reads stays what they logged.
  const loggedOrPaused = (w: number) => weekDates(w).filter((d) => isLogged(d) || pausedOn(breaks, d)).length;
  const weekPaused = (w: number) => w >= 1 && insidePause(breaks, date(7 * (w - 1) + 1), date(7 * w));
  const loggedIn = (w: number) => weekDates(w).filter(isLogged).length;
  const avgKcal = (w: number): number | null => {
    if (w < 1) return null;
    const counted = weekDates(w)
      .map((d) => days.get(d))
      .filter((f): f is DayFacts => !!f && f.meals > 0 && !f.dayOff && f.kcalKnown);
    return counted.length < 3 ? null : counted.reduce((s, f) => s + f.kcal, 0) / counted.length;
  };
  const loggedDaysPerWeek = Array.from({ length: windowWeeks }, (_, i) => loggedOrPaused(firstWindowWeek + i));
  const last7AvgKcal = avgKcal(n);
  // A22, with estimating meals: a day whose total isn't known yet is left out of both numbers,
  // unless its known protein already reaches the protein day
  const proteinDayG = proteinDayFor(targets.proteinG);
  const protein = proteinDays({
    proteinG: targets.proteinG,
    days: weekDates(n).map((d) => {
      const f = days.get(d);
      const counted = !!f && f.meals > 0 && (f.kcalKnown || f.proteinG >= proteinDayG);
      return { proteinG: f?.proteinG ?? 0, logged: counted, dayOff: f?.dayOff ?? false };
    }),
  });

  // Weigh-ins: the trend lookback (it holds the rate window), through the one read Today's trend
  // uses too (`weighInWindow`, QA PR 16): one per date by the shared pick (A2, #1036)
  const weighIns = queries.weighInWindow(db, statsTo);
  const rateFrom = date(7 * (n - 3) + 1);
  const trend = emaTrend(weighIns);
  const trendAt = (to: string) => {
    let kg: number | null = null;
    for (const p of trend) if (p.localDate <= to) kg = p.trendKg;
    return kg;
  };
  const current = trendAt(statsTo);
  const previous = trendAt(addDays(statsTo, -7));

  // Workouts in the week in review
  const sessions = db
    .select({ sets: workoutSessions.sets, cardio: workoutSessions.cardio })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), between(workoutSessions.localDate, date(7 * (n - 1) + 1), statsTo)))
    .all();
  let strength = 0;
  let bonus = 0;
  let activeMinutes = 0;
  for (const s of sessions) {
    const minutes = s.cardio.reduce((sum, b) => sum + b.minutes, 0);
    activeMinutes += minutes;
    // Strength: a done working set (warm-ups don't count). Anything else with cardio is a bonus
    // session, including one whose working sets were all left undone: the PM confirmed that's
    // intended (QA, PR 16).
    if (s.sets.some((x) => x.done && !x.warmup)) strength += 1;
    else if (minutes > 0) bonus += 1;
  }
  // Ad-hoc workouts (1.4.0, timed here or imported): each one a bonus session, its moving time active
  let activitySeconds = 0;
  for (const w of activitiesBetween(db, date(7 * (n - 1) + 1), statsTo)) {
    bonus += 1;
    activitySeconds += w.movingSeconds;
  }
  activeMinutes += activitySeconds / 60;

  // Steps: only with step data (PR 13)
  const stepsTarget = a.steps ? (profile.stepsTarget ?? null) : null;
  let baseline: CheckInInputs['steps']['baseline'] = null;
  let ramp: StepRampInput | null = null;
  // The eating-disorder setting (profile.md `eatingDisorderSafe`; #1049): the check-in and the steps
  // ramp hold back every push to eat less or move more
  const edSafe = profile.eatingDisorderSafe === true;
  let avgSteps: number | null = null;
  const past = [...a.history.before(weekOf)].sort((x, y) => (x.weekOf < y.weekOf ? -1 : x.weekOf > y.weekOf ? 1 : 0));
  const th = targetHistory(past, start, n);
  if (a.steps) {
    const wantBaseline = stepsTarget === null && n >= 2;
    const stepsFrom = 7 * Math.max(0, n - 2) + 1;
    const stepsBy = new Map(a.steps.daysBetween(date(stepsFrom), statsTo).map((s) => [s.localDate, s.steps] as const));
    // pauses.md §3b: paused days are left out of the averages (neither the sum nor the day count)
    const stepWeek = (w: number): StepWeek => {
      const have = weekDates(w)
        .filter((d) => !pausedOn(breaks, d))
        .map((d) => stepsBy.get(d))
        .filter((s): s is number => s !== undefined);
      return { avg: have.length ? have.reduce((x, y) => x + y, 0) / have.length : 0, daysWithData: have.length };
    };
    const thisWeek = stepWeek(n);
    avgSteps = thisWeek.daysWithData ? Math.round(thisWeek.avg) : null;
    // A18, rolling (PM ruling 2026-11-29, vectors v1.1): shared `stepsBaseline` takes the last 2
    // complete weeks of `dailySteps` (days 1…7n) itself. Only those 14 days are read (narrow);
    // the earlier days are passed as null, which the shared window never looks at.
    // pauses.md §3b: a week inside a break doesn't count toward the baseline's 2 complete weeks, so
    // the baseline waits; paused days are left out of it
    if (wantBaseline && !weekPaused(n) && !weekPaused(n - 1)) {
      baseline = {
        dailySteps: Array.from({ length: 7 * n }, (_, i) => (i + 1 < stepsFrom || pausedOn(breaks, date(i + 1)) ? null : (stepsBy.get(date(i + 1)) ?? null))),
        completeWeeks: n,
      };
    }
    if (stepsTarget !== null) {
      ramp = {
        stepsTarget,
        completeWeeks: n,
        // pauses.md §3b: weeks inside a break don't count as weeks at the target
        weeksAtCurrentTarget: Math.max(0, th.weeksAtCurrentTarget - Array.from({ length: th.weeksAtCurrentTarget }, (_, i) => n - i).filter(weekPaused).length),
        // pauses.md §3b: a break in the last 2 complete weeks holds the ramp, up or down
        ...(overlapsPause(breaks, date(7 * Math.max(0, n - 2) + 1), statsTo) ? { paused: true } : {}),
        medicationMode: a.medicationMode,
        // #1049: with the eating-disorder setting on the ramp never raises by itself (step backs still work)
        eatingDisorderSafe: edSafe,
        lastTwoWeeks: n >= 2 ? [stepWeek(n - 1), thisWeek] : [thisWeek],
        // The user's ceiling (Research #522 S3, profile.md `stepRampCap`); left out, the default 8,000
        ...(profile.stepRampCap != null ? { cap: profile.stepRampCap } : {}),
      };
    }
  }

  const rampResult = ramp ? stepRamp(ramp) : null;
  const plans = replayPlans(past);
  const activeAreas: PlanArea[] = plans.filter((p) => p.status === 'pending' || p.status === 'active').map((p) => p.area);
  const loggedDays = loggedIn(n);

  return {
    week: { weekOf, weekNo: n, completeWeeks: n, asOfDay },
    lossRate: {
      startDate: start,
      asOf: weekOf,
      weighIns: n >= 4 ? weighIns.filter((w) => w.localDate >= rateFrom) : [],
    },
    decision: {
      completeWeeks: n,
      asOfDay,
      windowFromDay: Math.max(1, 7 * (n - 3) + 1),
      formulaBasis: profile.formulaBasis,
      target: targets.calories,
      tdee: targets.tdee,
      stepsTarget,
      medicationMode: a.medicationMode,
      loggedDaysPerWeek,
      last7AvgKcal,
      prev7AvgKcal: avgKcal(n - 1),
      lastTargetChangeDay: th.lastTargetChangeDay,
      lastDeclineDay: th.lastDeclineDay,
      // A33: the shared decision offers more steps only when this week's ramp holds and the 2-week
      // average reaches the target. With no ramp (no target yet, no steps source) both are left
      // out, and no steps option is offered.
      ...(rampResult
        ? { stepRampAction: rampResult.action, stepsTwoWeekAvg: 'twoWeekAvg' in rampResult ? rampResult.twoWeekAvg : null }
        : {}),
      // Research #525 A1: at or below the goal, a slow or gaining week never offers a cut or more steps
      goalWeightKg: profile.goalWeightKg,
      trendKg: current,
      // Day tags (day-tags.md §3): a water-shift tag holds the slow offer. Worked out here on the
      // phone from synced tags and the phone-only Period days, so Period never leaves the device.
      contextTag: contextTagFor({
        tags: tagsBetween(db, date(7 * n - (DAY_TAG_SINCE_DAYS - 1)), statsTo).map((x) => ({ tag: x.tag, day: trackingDay(start, x.localDate) })),
        completeWeeks: n,
      }),
      // #1049: with the eating-disorder setting on, no offer to eat less or move more to lose
      eatingDisorderSafe: edSafe,
      // pauses.md §3a: a break in the rate window holds every offer (left out otherwise, as before)
      ...(overlapsPause(breaks, date(Math.max(1, 7 * (n - 3) + 1)), statsTo) ? { paused: true } : {}),
    },
    goalFacts: {
      prevTrendKg: previous,
      maintainSinceDay: typeof profile.maintainSince === 'string' ? trackingDay(profile.startDate, profile.maintainSince) : null,
    },
    steps: { baseline, ramp },
    stats: {
      avgKcal: last7AvgKcal === null ? null : Math.round(last7AvgKcal),
      proteinDays: { reached: protein.reached, of: protein.of },
      avgSteps,
      activeMinutes: Math.round(activeMinutes),
      strength,
      bonus,
      loggedDays,
      trendChangeKg: current !== null && previous !== null ? r3(current - previous) : null,
      sinceStartKg: current !== null ? r3(current - profile.startWeightKg) : null,
      daily: {
        kcal: weekDates(n).map((d) => {
          const f = days.get(d);
          return f && f.meals > 0 && !f.dayOff && f.kcalKnown ? Math.round(f.kcal) : null;
        }),
        proteinG: weekDates(n).map((d) => {
          const f = days.get(d);
          return f && f.meals > 0 && !f.dayOff && f.kcalKnown ? Math.round(f.proteinG) : null;
        }),
      },
    },
    ifThen: {
      plans,
      area: {
        loggedDays: loggedOrPaused(n),
        proteinDays: protein.reached,
        stepsAvg: avgSteps,
        // never a steps gap in the baseline weeks (A31)
        stepsTarget: n >= 2 ? stepsTarget : null,
        planActive: a.planActive,
        strengthDone: strength,
        activeAreas,
      },
    },
  };
}

/**
 * The full `checkInDecision` input: the assembled facts plus the **exact** rate
 * (`lossRateExact`). Thresholds compare unrounded values (A5); the rounded `lossRate` is for
 * display only, and 0.2496 % rounds to 0.250 % (on track) while it is slow.
 */
export function decisionInput(inputs: CheckInInputs): CheckInDecisionInput {
  return { ...inputs.decision, rate: lossRateExact(inputs.lossRate) };
}

/**
 * #1049: whether the eating-disorder setting held back the week's offer. `checkInDecision`'s older
 * types report it as `noOptionLeft`; the goal check-in in lose mode (no `prevTrendKg`, so it decides
 * exactly as `checkInDecision` does) gives the real reason. The setting's name stays in this file
 * (foodIdeasGuard.test.ts): it's read from the profile here and passed only to the shared rules.
 * With app-config `maintenanceGoal` the model passes its goal decision, whose reason is the real one.
 */
/**
 * pauses.md §3a: a planned break is in the check-in's 3-week window, so no change is suggested; the
 * sheet says so calmly, whatever the hold reason (a break without a scale is often notEnoughData).
 */
export const breakHeldOf = (input: Pick<CheckInDecisionInput, 'paused'>): boolean => input.paused === true;

/**
 * pauses.md §3a: whether week `w` of tracking (from `startDate`) is entirely inside a break, so its
 * check-in isn't due; the week after the break is due as usual.
 */
export function weekInsideBreak(db: Db, startDate: string, w: number): boolean {
  if (w < 1) return false;
  return insidePause(livePauses(db), dateOfTrackingDay(startDate, 7 * (w - 1) + 1), dateOfTrackingDay(startDate, 7 * w));
}

export function edHeldOf(input: CheckInDecisionInput, goalDecision?: GoalCheckInDecision): boolean {
  if (input.eatingDisorderSafe !== true) return false;
  // The maintenance check-in (#958) answers with its own reason; otherwise ask it in lose mode
  return (goalDecision ?? goalCheckInDecision({ ...input, goal: null })).noOfferReason === 'eatingDisorderSafe';
}
