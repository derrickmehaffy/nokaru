import { z } from 'zod';

import { LocalDate } from './schemas';

/**
 * Planned pauses, "a planned break" (docs/contracts/pauses.md, #981): a stretch of days the user marks
 * as a break. Dates only: no reason field and no free text. The app and the server both read these
 * helpers, so the check-in, the counts and the connector never disagree about which days are paused.
 */

/** §1: the longest pause, in days, `fromDate` and `toDate` included. */
export const PAUSE_MAX_DAYS = 28;
/** §1: how far back a create (or an update's newly paused days) may reach, from today in the profile's zone. */
export const PAUSE_BACKDATE_DAYS = 14;
/** §1: how far ahead a pause may start. */
export const PAUSE_AHEAD_DAYS = 365;
/** §1: live pauses not yet over (`toDate` today or later). */
export const MAX_OPEN_PAUSES = 5;
/** §1: live pause rows in all, history included. */
export const MAX_PAUSE_ROWS = 200;

const DAY_MS = 86_400_000;
const dayNo = (localDate: string): number => Math.round(Date.parse(`${localDate}T00:00:00Z`) / DAY_MS);
/** A LocalDate `n` days after `localDate` (negative goes back). */
export const pauseAddDays = (localDate: string, n: number): string => new Date((dayNo(localDate) + n) * DAY_MS).toISOString().slice(0, 10);
/** Whole days from `a` to `b`. */
const daysFrom = (a: string, b: string): number => dayNo(b) - dayNo(a);

/** §1: the fields, strict (no reason, no note, no other key). Plain, so an update can take `.partial()`. */
export const PauseFields = z
  .object({
    clientId: z.uuid(),
    fromDate: LocalDate,
    toDate: LocalDate,
  })
  .strict();
/** Whole days from `fromDate` to `toDate`, inclusive; the server checks it on the merged row too. */
export const pauseLengthDays = (fromDate: string, toDate: string): number => daysFrom(fromDate, toDate) + 1;
/** §1: the shape a client sends, with the length rule. The date-relative rules (back, ahead, overlap, caps) are the server's. */
export const PauseInput = PauseFields.superRefine((p, ctx) => {
  const span = daysFrom(p.fromDate, p.toDate);
  if (span < 0) ctx.addIssue({ code: 'custom', path: ['toDate'], message: 'toDate is on or after fromDate' });
  else if (span > PAUSE_MAX_DAYS - 1) ctx.addIssue({ code: 'custom', path: ['toDate'], message: `A pause is at most ${PAUSE_MAX_DAYS} days`, params: { code: 'pause_too_long' } });
});
export type PauseInput = z.infer<typeof PauseInput>;

/** A pause as the helpers read it: a tombstoned one (`deletedAt` set) never counts. */
export type PauseLike = { fromDate: string; toDate: string; deletedAt?: string | Date | null };
const live = (pauses: readonly PauseLike[]): PauseLike[] => pauses.filter((p) => !p.deletedAt);

/** Whether `localDate` is inside a live pause (`toDate` inclusive). */
export function pausedOn(pauses: readonly PauseLike[], localDate: string): boolean {
  return live(pauses).some((p) => p.fromDate <= localDate && localDate <= p.toDate);
}

/** How many days of `from`–`to` (inclusive) are inside a live pause; a day in two pauses counts once. */
export function pausedDaysIn(pauses: readonly PauseLike[], from: string, to: string): number {
  const n = daysFrom(from, to);
  let count = 0;
  for (let i = 0; i <= n; i++) if (pausedOn(pauses, pauseAddDays(from, i))) count++;
  return count;
}

/** Whether any day of `from`–`to` is inside a live pause. */
export function overlapsPause(pauses: readonly PauseLike[], from: string, to: string): boolean {
  return live(pauses).some((p) => p.fromDate <= to && from <= p.toDate);
}

/** Whether every day of `from`–`to` is inside a live pause (pauses may be back to back). */
export function insidePause(pauses: readonly PauseLike[], from: string, to: string): boolean {
  const n = daysFrom(from, to);
  return n >= 0 && pausedDaysIn(pauses, from, to) === n + 1;
}
