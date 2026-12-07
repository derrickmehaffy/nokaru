/** Calendar-date helpers on YYYY-MM-DD strings, in UTC so no zone shifts a day. */

const DAY_MS = 86_400_000;

export const toDate = (d: string): Date => new Date(`${d}T00:00:00Z`);
export const fromDate = (d: Date): string => d.toISOString().slice(0, 10);

export const addDays = (d: string, n: number): string => fromDate(new Date(toDate(d).getTime() + n * DAY_MS));
export const daysBetween = (a: string, b: string): number => Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY_MS);

/** Every date from `from` to `to`, inclusive. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Today in the browser's own zone, as YYYY-MM-DD. */
export function localToday(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 0 = Monday … 6 = Sunday. */
export const weekday = (d: string): number => (toDate(d).getUTCDay() + 6) % 7;
/** The Monday of `d`'s week. */
export const weekStart = (d: string): string => addDays(d, -weekday(d));

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts });
const long = fmt({ weekday: 'long', day: 'numeric', month: 'long' });
const medium = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const short = fmt({ day: 'numeric', month: 'short' });
const monthYear = fmt({ month: 'long', year: 'numeric' });
const dayOnly = fmt({ weekday: 'narrow' });

export const formatLong = (d: string) => long.format(toDate(d));
export const formatMedium = (d: string) => medium.format(toDate(d));
export const formatShort = (d: string) => short.format(toDate(d));
export const formatMonth = (d: string) => monthYear.format(toDate(d));
export const formatWeekdayInitial = (d: string) => dayOnly.format(toDate(d));

export function formatTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/** "Today", "Yesterday" or the medium date. */
export function relativeDay(d: string, today: string): string {
  const n = daysBetween(d, today);
  if (n === 0) return 'Today';
  if (n === 1) return 'Yesterday';
  return formatMedium(d);
}
