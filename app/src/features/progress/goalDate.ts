/**
 * When the goal might be reached, as a loose range of months ("around Jun–Aug"). Shown only
 * after 4 weeks of trend, while the trend moves toward the goal; never a single date.
 */
import type { TrendPoint } from '@nokaru/shared';

export const GOAL_DATE_MIN_DAYS = 28;
/** Further out than this, say nothing (a two-year guess is noise). */
const MAX_WEEKS = 104;
/** The range around the straight-line estimate. */
const EARLY = 0.8;
const LATE = 1.3;

const DAY_MS = 86_400_000;
const utc = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const month = (ms: number) => new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }).format(new Date(ms));
const year = (ms: number) => new Date(ms).getUTCFullYear();

/**
 * "around Jun–Aug" (years added when not this year's), from the trend's pace over its last
 * 28 days. Null with under 4 weeks of trend, a trend not moving toward the goal, the goal
 * already reached, or a date over two years out.
 */
export function goalDateRange(trend: readonly TrendPoint[], goalKg: number, today: string): string | null {
  if (trend.length < 2) return null;
  const last = trend[trend.length - 1];
  if ((utc(today) - utc(trend[0].localDate)) / DAY_MS < GOAL_DATE_MIN_DAYS) return null;
  const cutoff = utc(last.localDate) - GOAL_DATE_MIN_DAYS * DAY_MS;
  const before = [...trend].reverse().find((p) => utc(p.localDate) <= cutoff);
  if (!before) return null;
  const weeks = (utc(last.localDate) - utc(before.localDate)) / DAY_MS / 7;
  const ratePerWeek = (last.trendKg - before.trendKg) / weeks; // kg per week, signed
  const remaining = goalKg - last.trendKg; // signed
  if (remaining === 0 || ratePerWeek === 0 || Math.sign(remaining) !== Math.sign(ratePerWeek)) return null;
  const etaWeeks = remaining / ratePerWeek;
  if (etaWeeks > MAX_WEEKS) return null;
  const now = utc(today);
  const from = now + etaWeeks * EARLY * 7 * DAY_MS;
  const to = now + etaWeeks * LATE * 7 * DAY_MS;
  const thisYear = year(now);
  const label = (ms: number, withYear: boolean) => (withYear ? `${month(ms)} ${year(ms)}` : month(ms));
  if (month(from) === month(to) && year(from) === year(to)) return `around ${label(from, year(from) !== thisYear)}`;
  if (year(from) === year(to)) return `around ${month(from)}–${label(to, year(to) !== thisYear)}`;
  return `around ${label(from, true)}–${label(to, true)}`;
}
