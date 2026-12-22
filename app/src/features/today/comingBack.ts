/**
 * Coming back after a gap (docs/reference/coming-back.md, Research #530; PM 2026-12-02: A1 and C1).
 *
 * - **A1, Today's welcome-back card:** after 7 or more days with nothing logged, Today shows one
 *   quiet card. It never counts the days and never says "missed" (health-copy.md). It shows once
 *   per gap: a ✕ hides it for that gap, and logging anything ends the gap.
 * - **C1, the check-in while data rebuilds:** when a gap of 7 or more days ended in the last 3
 *   weeks, the check-in's "not enough data" line explains the rebuild instead.
 *
 * "Logged" is anything the user records, read from the local tables: meals, weigh-ins, water,
 * gym sessions, activities logged in Nokaru, body measurements and days off. Steps and sleep from
 * Health Connect arrive on their own, so they don't count. All by `localDate` (the user's day),
 * tombstones left out. Nothing new is stored on the server.
 */
import { and, desc, gte, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import Storage from 'expo-sqlite/kv-store';

import { overlapsPause, pausedOn, type PauseLike } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { dayOffs, mealEntries, weightEntries } from '@/data/schema';
import { activitySessions } from '@/features/activity/schema';
import { workoutSessions } from '@/features/gym/schema';
import { bodyMeasurements } from '@/features/progress/body/schema';
import { waterEntries } from '@/features/water/schema';

/** Days with nothing logged before the card shows. */
export const AWAY_DAYS = 7;
/** How long after a gap the check-in explains the rebuild (the rate needs about 3 weeks of weigh-ins). */
export const REBUILD_DAYS = 21;
/** kv: the last logged day of the gap whose card was dismissed (account data: auth/accountDeviceState clears it). */
export const WELCOME_BACK_SEEN_KEY = 'today.welcomeBackSeen';

/** The tables whose rows count as "logged", for useLive. */
export const LOGGED_TABLES = ['meal_entries', 'weight_entries', 'water_entries', 'workout_sessions', 'activity_sessions', 'body_measurements', 'day_offs'] as const;

const DAY = 86_400_000;
const dayNo = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
const minusDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);

/** Whole days with nothing logged between two logged days (0 for the same or the next day). */
export const emptyDaysBetween = (earlier: string, later: string) => Math.max(0, dayNo(later) - dayNo(earlier) - 1);

/**
 * A1: whether Today shows the welcome-back card. `lastLogged` is the latest logged day up to
 * today (null: nothing ever, a new user, who isn't "back"). Days before today count; today is
 * still open. `seen` is the gap whose card was dismissed.
 */
export function welcomeBackDue(p: { today: string; lastLogged: string | null; seen: string | null }): boolean {
  if (!p.lastLogged || p.lastLogged >= p.today) return false;
  if (emptyDaysBetween(p.lastLogged, p.today) < AWAY_DAYS) return false;
  return p.seen !== p.lastLogged;
}

/**
 * C1: whether a gap of AWAY_DAYS or more ended within the last REBUILD_DAYS. `days` are the logged
 * days from REBUILD_DAYS + AWAY_DAYS back to today, sorted, with the latest logged day before that
 * window first when there is one (so a gap that started before the window still counts).
 */
export function rebuildingAfterGap(today: string, days: readonly string[]): boolean {
  const since = minusDays(today, REBUILD_DAYS);
  for (let i = 1; i < days.length; i++) {
    if (days[i]! >= since && days[i]! <= today && emptyDaysBetween(days[i - 1]!, days[i]!) >= AWAY_DAYS) return true;
  }
  return false;
}

type Logged = { table: SQLiteTable; localDate: SQLiteColumn; deletedAt: SQLiteColumn; extra?: SQL };
const LOGGED: Logged[] = [
  { table: mealEntries, localDate: mealEntries.localDate, deletedAt: mealEntries.deletedAt },
  { table: weightEntries, localDate: weightEntries.localDate, deletedAt: weightEntries.deletedAt },
  { table: waterEntries, localDate: waterEntries.localDate, deletedAt: waterEntries.deletedAt },
  { table: workoutSessions, localDate: workoutSessions.localDate, deletedAt: workoutSessions.deletedAt },
  // Activities read from Health Connect arrive on their own: only ones logged in Nokaru count
  { table: activitySessions, localDate: activitySessions.localDate, deletedAt: activitySessions.deletedAt, extra: sql`${activitySessions.source} = 'nokaru'` },
  { table: bodyMeasurements, localDate: bodyMeasurements.localDate, deletedAt: bodyMeasurements.deletedAt },
  { table: dayOffs, localDate: dayOffs.localDate, deletedAt: dayOffs.deletedAt },
];

const live = (l: Logged, ...more: SQL[]) => and(isNull(l.deletedAt), ...(l.extra ? [l.extra] : []), ...more);

/**
 * Planned breaks (pauses.md §3c): what a break means for the welcome-back card. `during`: today is
 * inside a break, so no card at all (nothing asks during a break). `after`: a break ended in the gap,
 * so the card is the calm "Welcome back from your break" one. Null: no break in the gap.
 */
export function breakInGap(breaks: readonly PauseLike[], lastLogged: string, today: string): 'during' | 'after' | null {
  if (pausedOn(breaks, today)) return 'during';
  return overlapsPause(breaks, minusDays(lastLogged, -1), minusDays(today, 1)) ? 'after' : null;
}

/** The latest logged day on or before `today`, or null. */
export function lastLoggedDay(db: Db, today: string): string | null {
  let latest: string | null = null;
  for (const l of LOGGED) {
    const row = db.select({ d: l.localDate }).from(l.table).where(live(l, lte(l.localDate, today))).orderBy(desc(l.localDate)).limit(1).get() as { d: string } | undefined;
    if (row && (latest === null || row.d > latest)) latest = row.d;
  }
  return latest;
}

/** The logged days for rebuildingAfterGap, as it describes them. */
export function loggedDaysForRebuild(db: Db, today: string): string[] {
  const from = minusDays(today, REBUILD_DAYS + AWAY_DAYS);
  const days = new Set<string>();
  for (const l of LOGGED) {
    const rows = db.selectDistinct({ d: l.localDate }).from(l.table).where(live(l, gte(l.localDate, from), lte(l.localDate, today))).all() as { d: string }[];
    for (const r of rows) days.add(r.d);
  }
  const before = lastLoggedDay(db, minusDays(from, 1));
  return [...(before ? [before] : []), ...[...days].sort()];
}

export function welcomeBackSeen(): string | null {
  try {
    return Storage.getItemSync(WELCOME_BACK_SEEN_KEY);
  } catch {
    return null;
  }
}

/** The ✕: this gap's card stays hidden (a later gap has another last day, so it shows again). */
export function dismissWelcomeBack(lastLogged: string): void {
  try {
    Storage.setItemSync(WELCOME_BACK_SEEN_KEY, lastLogged);
  } catch {
    // kv unavailable: the card shows again next time, nothing worse
  }
}

/** Another account's sign-in: its dismissed gap isn't this account's. */
export function clearWelcomeBackSeen(): void {
  try {
    Storage.removeItemSync(WELCOME_BACK_SEEN_KEY);
  } catch {
    // nothing stored
  }
}
