/**
 * The check-in week. Dates are the profile's local `YYYY-MM-DD` strings (profileDate.ts) and the maths is calendar
 * arithmetic on them (no clock, no time zone). Tracking days and complete weeks are the shared
 * rules' (`trackingDay`, `completeWeeksAt` in @nokaru/shared): `startDate` is day 1 (A3).
 */
import { completeWeeksAt, trackingDay } from '@nokaru/shared';

export { trackingDay };

const DAY_MS = 86_400_000;
const utc = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

/** `date` moved by `days` calendar days. */
export const addDays = (date: string, days: number): string => new Date(utc(date) + days * DAY_MS).toISOString().slice(0, 10);

/** The Monday on or before `date`: a check-in's `weekOf`. */
export const mondayOf = (date: string): string => addDays(date, -((new Date(utc(date)).getUTCDay() + 6) % 7));

export interface CheckInWeek {
  due: boolean;
  /** This week's Monday. */
  weekOf: string;
  /** The check-in's number ("Week {n}"): the complete tracking weeks at `weekOf`; 0 before the first. */
  weekNo: number;
  completeWeeks: number;
}

/**
 * Whether this week's check-in is due. The check-in belongs to the Monday (`weekOf`): it's due
 * from that Monday through Sunday once a tracking week is complete at the Monday, unless this
 * `weekOf` was already completed. Every number is taken at the Monday, so opening it later in the
 * week changes nothing (with a mid-week start the week in review still ends before the Monday).
 */
export function isCheckInDue(a: { today: string; startDate: string; lastCompletedWeekOf: string | null }): CheckInWeek {
  const weekOf = mondayOf(a.today);
  const completeWeeks = Math.max(0, completeWeeksAt(trackingDay(a.startDate, weekOf)));
  const done = a.lastCompletedWeekOf !== null && a.lastCompletedWeekOf >= weekOf;
  return { due: completeWeeks >= 1 && !done, weekOf, weekNo: completeWeeks, completeWeeks };
}
