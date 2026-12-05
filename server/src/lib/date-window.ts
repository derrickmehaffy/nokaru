/**
 * The window a per-user record's own date must fall in when it is set (docs/contracts/sync.md,
 * "Dates are bounded"): the server's UTC today, one calendar year either way, plus 2 days of
 * time-zone slack. It bounds how far rows can spread across days (per-day caps bound a day, not the
 * total; security, info on #237). It never applies to birth dates, plan or medication start dates,
 * or gym renewal dates, which aren't record dates.
 */
export const DATE_SLACK_DAYS = 2;

/** The record-date fields the window applies to. */
export const RECORD_DATE_FIELDS = ['localDate', 'weekOf'] as const;

const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The server's today. Tests pin it with `NOKARU_TEST_TODAY` (YYYY-MM-DD), which is read **only
 * when `NODE_ENV` is `test`**, so their fixed dates never age out of the window; anywhere else it is
 * ignored.
 */
export const windowToday = (): Date => {
  const pinned = process.env.NODE_ENV === 'test' ? process.env.NOKARU_TEST_TODAY : undefined;
  return pinned && /^\d{4}-\d{2}-\d{2}$/.test(pinned) ? new Date(`${pinned}T12:00:00Z`) : new Date();
};

/** `{ from, to }` as YYYY-MM-DD, inclusive, for `now`. */
export function dateWindow(now: Date = windowToday()): { from: string; to: string } {
  const from = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate() - DATE_SLACK_DAYS));
  const to = new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate() + DATE_SLACK_DAYS));
  return { from: day(from), to: day(to) };
}

/** Whether a valid YYYY-MM-DD date is inside the window (string order is date order). */
export const inDateWindow = (date: string, now: Date = windowToday()): boolean => {
  const { from, to } = dateWindow(now);
  return date >= from && date <= to;
};
