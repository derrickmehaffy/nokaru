/**
 * The check-in's water line (owner request): the reviewed week's average water a day, read-only.
 * Kept out of the stored `stats` on purpose: those go to the server with the check-in row, and the
 * server's schema has no water field. Water is device-local information here.
 */
import { and, between, isNull, sql } from 'drizzle-orm';
import { completeWeeksAt, dateOfTrackingDay, trackingDay } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { waterEntries } from '@/features/water/schema';
import { mondayOf } from './week';

/** The 7 dates the check-in reviews for the week of `today` (its last complete tracking week). */
export function reviewWeekDates(startDate: string, today: string): string[] {
  const n = completeWeeksAt(trackingDay(startDate, mondayOf(today)));
  if (n < 1) return [];
  return Array.from({ length: 7 }, (_, i) => dateOfTrackingDay(startDate, 7 * (n - 1) + 1 + i));
}

export interface WeekWater {
  /** The average over the days with any water; null with none in the week. */
  avgMl: number | null;
  /** Each day's total (Monday first), null on a day with none. */
  daily: (number | null)[];
}

export function weekWater(db: Db, dates: readonly string[]): WeekWater {
  if (dates.length === 0) return { avgMl: null, daily: [] };
  const rows = db
    .select({ localDate: waterEntries.localDate, ml: sql<number>`sum(${waterEntries.amountMl})` })
    .from(waterEntries)
    .where(and(isNull(waterEntries.deletedAt), between(waterEntries.localDate, dates[0], dates[dates.length - 1])))
    .groupBy(waterEntries.localDate)
    .all();
  const by = new Map(rows.map((r) => [r.localDate, Number(r.ml)]));
  const daily = dates.map((d) => (by.has(d) && (by.get(d) as number) > 0 ? (by.get(d) as number) : null));
  const have = daily.filter((v): v is number => v != null);
  return { avgMl: have.length ? have.reduce((a, b) => a + b, 0) / have.length : null, daily };
}
