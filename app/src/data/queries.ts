/**
 * Narrow screen queries (roadmap §3.6): one day, one row, or a capped list, with the
 * columns the screen shows. Never a whole table.
 */
import { and, asc, between, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { dailyWeighIns, isManualWeighIn } from '@nokaru/shared';

import { AHEAD_OF_SERVER, NOT_ON_SERVER_STATUSES } from './ahead';
import type { Db } from './db';
import { dayOffs, mealEntries, outbox, savedMeals, weightEntries, type Slot } from './schema';

/** Non-tombstoned meals for a local day, oldest first. */
export function mealsForDay(db: Db, localDate: string) {
  return db
    .select()
    .from(mealEntries)
    .where(and(eq(mealEntries.localDate, localDate), isNull(mealEntries.deletedAt)))
    .orderBy(asc(mealEntries.eatenAt))
    .all();
}
export type MealRow = ReturnType<typeof mealsForDay>[number];

/** The latest live meal in `slot` on `localDate`, or undefined (the "↻ Yesterday's dinner" chip). */
export function lastMealInSlot(db: Db, localDate: string, slot: Slot) {
  return db
    .select({
      clientId: mealEntries.clientId,
      description: mealEntries.description,
      items: mealEntries.items,
      calories: mealEntries.calories,
      proteinG: mealEntries.proteinG,
      source: mealEntries.source,
      savedMeal: mealEntries.savedMeal,
      recipe: mealEntries.recipe,
    })
    .from(mealEntries)
    .where(and(eq(mealEntries.localDate, localDate), eq(mealEntries.slot, slot), isNull(mealEntries.deletedAt)))
    .orderBy(desc(mealEntries.eatenAt))
    .limit(1)
    .get();
}

/** Up to `limit` live saved meals, most recently changed first (quick-log chips). */
export function savedMealChips(db: Db, limit = 6) {
  return db
    .select({
      clientId: savedMeals.clientId,
      documentId: savedMeals.documentId,
      name: savedMeals.name,
      description: savedMeals.description,
      items: savedMeals.items,
      calories: savedMeals.calories,
      proteinG: savedMeals.proteinG,
    })
    .from(savedMeals)
    .where(and(isNull(savedMeals.deletedAt), isUsual))
    .orderBy(desc(savedMeals.updatedAt))
    .limit(limit)
    .all();
}
export type SavedMealChip = ReturnType<typeof savedMealChips>[number];

/** A usual saved meal: `kind` null (every row from before leftovers) or 'usual'. */
const isUsual = or(isNull(savedMeals.kind), eq(savedMeals.kind, 'usual'));

/** "My usuals": live saved meals, most logged first, then most recently logged, then newest. */
export function usualsList(db: Db) {
  return db
    .select()
    .from(savedMeals)
    .where(and(isNull(savedMeals.deletedAt), isUsual))
    .orderBy(desc(savedMeals.useCount), sql`${savedMeals.lastUsedAt} IS NULL`, desc(savedMeals.lastUsedAt), desc(savedMeals.updatedAt))
    .all();
}
export type UsualRow = ReturnType<typeof usualsList>[number];

/** Live leftovers that haven't expired at `nowIso`, soonest to expire first (meal-finetune.md §G). */
export function leftoversList(db: Db, nowIso: string) {
  return db
    .select()
    .from(savedMeals)
    .where(and(isNull(savedMeals.deletedAt), eq(savedMeals.kind, 'leftover'), gt(savedMeals.expiresAt, nowIso)))
    .orderBy(asc(savedMeals.expiresAt))
    .all();
}
export type LeftoverRow = ReturnType<typeof leftoversList>[number];

/** One live saved meal, or undefined. */
export function usualById(db: Db, clientId: string) {
  return db
    .select()
    .from(savedMeals)
    .where(and(eq(savedMeals.clientId, clientId), isNull(savedMeals.deletedAt)))
    .get();
}

/** Each live meal's day and calories from `from` to `to` (inclusive): the Today weekly average (K1). */
export function mealKcalBetween(db: Db, from: string, to: string): { localDate: string; calories: number | null }[] {
  return db
    .select({ localDate: mealEntries.localDate, calories: mealEntries.calories })
    .from(mealEntries)
    .where(and(isNull(mealEntries.deletedAt), between(mealEntries.localDate, from, to)))
    .all();
}

/** The live day off on `localDate`, or undefined (one row: the live-unique index allows no more). */
export function dayOffOn(db: Db, localDate: string) {
  return db
    .select({ clientId: dayOffs.clientId, localDate: dayOffs.localDate })
    .from(dayOffs)
    .where(and(eq(dayOffs.localDate, localDate), isNull(dayOffs.deletedAt)))
    .get();
}

/** The dates of live days off from `from` to `to` (inclusive, `YYYY-MM-DD`), oldest first. */
export function dayOffsBetween(db: Db, from: string, to: string): string[] {
  return db
    .select({ localDate: dayOffs.localDate })
    .from(dayOffs)
    .where(and(isNull(dayOffs.deletedAt), between(dayOffs.localDate, from, to)))
    .orderBy(asc(dayOffs.localDate))
    .all()
    .map((r) => r.localDate);
}

/** The trend reads this many days of weigh-ins, ending with its date (Today and the check-in). */
export const WEIGH_IN_WINDOW_DAYS = 90;

const DAY_MS = 86_400_000;
const daysBefore = (date: string, days: number): string => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - days * DAY_MS).toISOString().slice(0, 10);
};

/**
 * The one weigh-in read behind every trend (QA, PR 16): Today's trend chip and the check-in's
 * hero, rate and "since you started" all call this, so for the same end date they see the same
 * rows and can never disagree. Date-bounded: the `days` days ending with `endDate` (inclusive),
 * live rows only, one per date by the shared pick ({@link weighInsSince}), oldest first.
 */
export function weighInWindow(db: Db, endDate: string, days: number = WEIGH_IN_WINDOW_DAYS): { localDate: string; weightKg: number }[] {
  return weighInsSince(db, daysBefore(endDate, days - 1), endDate);
}

/**
 * Live weigh-ins from `from` to `to` (inclusive), one per date, oldest first. The day's weigh-in is
 * the shared pick (weight-trend.md A2, `dailyWeighIns`): a manual entry beats a Health Connect
 * import, then the earliest of the day. The month review and the connector use the same pick, so
 * Progress, Today and the check-in agree with them (#1036). Progress's "All" range and its
 * best-so-far read it from the profile's start date.
 */
export function weighInsSince(db: Db, from: string, to: string): { localDate: string; weightKg: number }[] {
  return dailyWeighIns(weighInsRaw(db, from, to)).map(({ localDate, weightKg }) => ({ localDate, weightKg }));
}

/**
 * Every live weigh-in from `from` to `to` (inclusive), as the shared trend reads them: the trend
 * picks one per day itself (weight-trend.md A2: a manual entry, then the earliest), so the month
 * review matches the connector's get_month_review (#961). No per-day pick here.
 */
export function weighInsRaw(db: Db, from: string, to: string): { localDate: string; weightKg: number; measuredAt: string; manual: boolean }[] {
  return db
    .select({ localDate: weightEntries.localDate, weightKg: weightEntries.weightKg, measuredAt: weightEntries.measuredAt, source: weightEntries.source })
    .from(weightEntries)
    .where(and(isNull(weightEntries.deletedAt), between(weightEntries.localDate, from, to)))
    .orderBy(asc(weightEntries.localDate), asc(weightEntries.measuredAt))
    .all()
    .map((r) => ({ localDate: r.localDate, weightKg: r.weightKg, measuredAt: r.measuredAt, manual: isManualWeighIn(r.source) }));
}

/**
 * The newest date's weigh-in by the shared pick (A2, #1036), or null with none: the Progress hero's
 * scale line and Profile's "Current weight", so they show the same weigh-in as the trend and chart.
 */
export function latestWeighIn(db: Db): { localDate: string; weightKg: number } | null {
  const newest = db
    .select({ localDate: weightEntries.localDate })
    .from(weightEntries)
    .where(isNull(weightEntries.deletedAt))
    .orderBy(desc(weightEntries.localDate))
    .limit(1)
    .get();
  return newest ? (weighInsSince(db, newest.localDate, newest.localDate)[0] ?? null) : null;
}

/** The last `limit` live weigh-ins, newest first, for the Progress list. documentId null = not synced yet. */
export function lastWeighIns(db: Db, limit = 7) {
  return db
    .select({
      clientId: weightEntries.clientId,
      documentId: weightEntries.documentId,
      localDate: weightEntries.localDate,
      measuredAt: weightEntries.measuredAt,
      weightKg: weightEntries.weightKg,
      // Health Connect imports are labelled (P3)
      source: weightEntries.source,
    })
    .from(weightEntries)
    .where(isNull(weightEntries.deletedAt))
    .orderBy(desc(weightEntries.measuredAt))
    .limit(limit)
    .all();
}
export type WeighInRow = ReturnType<typeof lastWeighIns>[number];

/** Any weigh-in row at all, tombstones included (the start-weight seeding guard). */
export function hasAnyWeighIn(db: Db): boolean {
  return !!db.select({ clientId: weightEntries.clientId }).from(weightEntries).limit(1).get();
}

export interface OutboxCounts {
  /** Ops still to send. */
  pending: number;
  /** Ops the server refused for good (retry or discard them). */
  failed: number;
  /** Pending ops that already failed at least once with a server error (backing off). */
  retrying: number;
  /** Pending ops whose last attempt found no connection. */
  offline: number;
}

const aheadList = () => `(${[...AHEAD_OF_SERVER].map((e) => `'${e}'`).join(', ')})`;

/** The banner's counts, in one aggregate query over the (small) outbox. */
export function outboxCounts(db: Db): OutboxCounts {
  const row = db
    .select({
      pending: sql<number>`coalesce(sum(case when ${outbox.status} = 'pending' then 1 else 0 end), 0)`,
      failed: sql<number>`coalesce(sum(case when ${outbox.status} = 'failed' then 1 else 0 end), 0)`,
      // A type ahead of the server whose last answer said the route isn't there (404/405/501) is
      // waiting for the server, not failing: it stays out of "Sync failed, retrying" (Retry can't help)
      retrying: sql<number>`coalesce(sum(case when ${outbox.status} = 'pending' and ${outbox.attempts} > 0 and not (${outbox.entity} in ${sql.raw(aheadList())} and coalesce(json_extract(${outbox.lastError}, '$.status'), 0) in ${sql.raw(`(${NOT_ON_SERVER_STATUSES.join(', ')})`)}) then 1 else 0 end), 0)`,
      offline: sql<number>`coalesce(sum(case when ${outbox.status} = 'pending' and json_extract(${outbox.lastError}, '$.kind') = 'offline' then 1 else 0 end), 0)`,
    })
    .from(outbox)
    .get();
  return {
    pending: Number(row?.pending ?? 0),
    failed: Number(row?.failed ?? 0),
    retrying: Number(row?.retrying ?? 0),
    offline: Number(row?.offline ?? 0),
  };
}
