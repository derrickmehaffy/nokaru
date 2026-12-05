/**
 * History reads (roadmap §3.6): date-bounded and narrow. One `GROUP BY localDate` aggregate
 * over a page's meals, plus range reads of days off, weigh-ins, sessions and steps. Never a
 * whole table; every read uses its table's `localDate` index.
 */
import { and, asc, between, eq, isNull, sql } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { dayOffsBetween } from '@/data/queries';
import { mealEntries, weightEntries } from '@/data/schema';
import { activitySessions } from '@/features/activity/schema';
import { checkIns } from '@/features/checkin/schema';
import { workoutSessions } from '@/features/gym/schema';
import { dailySteps } from '@/features/health/schema';
import { waterEntries } from '@/features/water/schema';

export interface MealDayAggregate {
  localDate: string;
  meals: number;
  kcal: number;
  proteinG: number;
  /** Every meal's calories are known (none still estimating or failed). */
  kcalKnown: boolean;
  /** At least one meal is still being estimated (the rest of the unknown ones failed). */
  estimating: boolean;
  /** Each meal's calories, oldest first (the row's segment bar). */
  segments: number[];
}

/** Per-day meal totals from `from` to `to` (inclusive), one aggregate query. */
export function mealDays(db: Db, from: string, to: string): MealDayAggregate[] {
  // The page's meals in eaten order; group_concat keeps that order in SQLite.
  const m = db
    .select({
      localDate: mealEntries.localDate,
      calories: mealEntries.calories,
      proteinG: mealEntries.proteinG,
      estimateStatus: mealEntries.estimateStatus,
    })
    .from(mealEntries)
    .where(and(isNull(mealEntries.deletedAt), between(mealEntries.localDate, from, to)))
    .orderBy(asc(mealEntries.localDate), asc(mealEntries.eatenAt))
    .as('m');
  const rows = db
    .select({
      localDate: m.localDate,
      meals: sql<number>`count(*)`,
      kcal: sql<number>`coalesce(sum(${m.calories}), 0)`,
      proteinG: sql<number>`coalesce(sum(${m.proteinG}), 0)`,
      unknown: sql<number>`sum(case when ${m.calories} is null then 1 else 0 end)`,
      estimatingCount: sql<number>`sum(case when ${m.calories} is null and ${m.estimateStatus} != 'failed' then 1 else 0 end)`,
      segments: sql<string | null>`group_concat(${m.calories}, ',')`,
    })
    .from(m)
    .groupBy(m.localDate)
    .orderBy(asc(m.localDate))
    .all();
  return rows.map((r) => ({
    localDate: r.localDate,
    meals: Number(r.meals),
    kcal: Number(r.kcal),
    proteinG: Number(r.proteinG),
    kcalKnown: Number(r.unknown) === 0,
    estimating: Number(r.estimatingCount) > 0,
    segments: (r.segments ?? '')
      .split(',')
      .filter((x) => x !== '')
      .map(Number),
  }));
}

/** The last live weigh-in of each date in the range (the later `measuredAt` wins, A1). */
export function weighInsBetween(db: Db, from: string, to: string): Map<string, number> {
  const rows = db
    .select({ localDate: weightEntries.localDate, weightKg: weightEntries.weightKg })
    .from(weightEntries)
    .where(and(isNull(weightEntries.deletedAt), between(weightEntries.localDate, from, to)))
    .orderBy(asc(weightEntries.localDate), asc(weightEntries.measuredAt))
    .all();
  return new Map(rows.map((r) => [r.localDate, r.weightKg]));
}

/** Dates in the range with a live workout: a gym session or an ad-hoc workout (1.4.0). */
export function sessionDatesBetween(db: Db, from: string, to: string): Set<string> {
  const rows = db
    .selectDistinct({ localDate: workoutSessions.localDate })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), between(workoutSessions.localDate, from, to)))
    .all();
  const activities = db
    .selectDistinct({ localDate: activitySessions.localDate })
    .from(activitySessions)
    .where(and(isNull(activitySessions.deletedAt), between(activitySessions.localDate, from, to)))
    .all();
  return new Set([...rows, ...activities].map((r) => r.localDate));
}

/** Stored daily steps in the range (read-only: Health Connect writes them, #89). */
export function stepsBetween(db: Db, from: string, to: string): Map<string, number> {
  const rows = db
    .select({ localDate: dailySteps.localDate, steps: dailySteps.steps })
    .from(dailySteps)
    .where(and(isNull(dailySteps.deletedAt), between(dailySteps.localDate, from, to)))
    .all();
  return new Map(rows.map((r) => [r.localDate, r.steps]));
}

/** Each day's water total in ml, live entries only (days with none are absent). */
export function waterTotalsBetween(db: Db, from: string, to: string): Map<string, number> {
  const rows = db
    .select({ localDate: waterEntries.localDate, ml: sql<number>`sum(${waterEntries.amountMl})` })
    .from(waterEntries)
    .where(and(isNull(waterEntries.deletedAt), between(waterEntries.localDate, from, to)))
    .groupBy(waterEntries.localDate)
    .all();
  return new Map(rows.map((r) => [r.localDate, Math.round(Number(r.ml) * 10) / 10]));
}

export interface HistoryRange {
  meals: Map<string, MealDayAggregate>;
  dayOffs: Set<string>;
  weighIns: Map<string, number>;
  sessions: Set<string>;
  steps: Map<string, number>;
  /** Water totals (ml) by day; optional so older callers and fixtures still type-check. */
  water?: Map<string, number>;
}

/** Everything the list (or a day) shows for `from`..`to`, in six bounded reads. */
export function historyRange(db: Db, from: string, to: string): HistoryRange {
  return {
    meals: new Map(mealDays(db, from, to).map((d) => [d.localDate, d])),
    dayOffs: new Set(dayOffsBetween(db, from, to)),
    weighIns: weighInsBetween(db, from, to),
    sessions: sessionDatesBetween(db, from, to),
    steps: stepsBetween(db, from, to),
    water: waterTotalsBetween(db, from, to),
  };
}

/** The live weigh-in rows of one date, newest first (the past day's weigh-in chip). */
export function weighInOn(db: Db, localDate: string): number | null {
  const row = db
    .select({ weightKg: weightEntries.weightKg })
    .from(weightEntries)
    .where(and(isNull(weightEntries.deletedAt), eq(weightEntries.localDate, localDate)))
    .orderBy(sql`${weightEntries.measuredAt} desc`)
    .limit(1)
    .get();
  return row?.weightKg ?? null;
}

/** The marks of a span of days for the consistency calendar (design 2026-12-02): live rows only. */
export interface DayMarks {
  /** Gym sessions. */
  workouts: Set<string>;
  /** Ad-hoc and imported workouts (activity sessions). */
  activities: Set<string>;
  /** Days with at least one meal. */
  food: Set<string>;
  /** Weekly check-ins, by their Monday (`weekOf`). */
  checkIns: Set<string>;
  dayOffs: Set<string>;
}

/** Five bounded reads over `from`..`to` (a month), each a distinct list of dates. */
export function monthMarks(db: Db, from: string, to: string): DayMarks {
  const dates = (rows: { d: string }[]) => new Set(rows.map((r) => r.d));
  return {
    workouts: dates(
      db
        .selectDistinct({ d: workoutSessions.localDate })
        .from(workoutSessions)
        .where(and(isNull(workoutSessions.deletedAt), between(workoutSessions.localDate, from, to)))
        .all(),
    ),
    activities: dates(
      db
        .selectDistinct({ d: activitySessions.localDate })
        .from(activitySessions)
        .where(and(isNull(activitySessions.deletedAt), between(activitySessions.localDate, from, to)))
        .all(),
    ),
    food: dates(
      db
        .selectDistinct({ d: mealEntries.localDate })
        .from(mealEntries)
        .where(and(isNull(mealEntries.deletedAt), between(mealEntries.localDate, from, to)))
        .all(),
    ),
    checkIns: dates(
      db
        .selectDistinct({ d: checkIns.weekOf })
        .from(checkIns)
        .where(and(isNull(checkIns.deletedAt), between(checkIns.weekOf, from, to)))
        .all(),
    ),
    dayOffs: new Set(dayOffsBetween(db, from, to)),
  };
}
