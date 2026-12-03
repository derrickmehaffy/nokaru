/**
 * The weekly view under the Today hero (docs/reference/weekly-budget.md K1): the average of the
 * past 7 days' logged intake against today's target. Information only: nothing carries over and
 * nothing is banked.
 *
 * The days counted follow the check-in's weekly average (checkin/inputs.ts `avgKcal`): a day counts
 * when it has a meal, isn't a day off, and every meal has calories (none still estimating).
 * Unlogged days are left out, never counted as zero. Today is left out too: it isn't over yet.
 */
import { previousDate } from './logic';

/** Fewer counted days than this and there's no average (the check-in's rule). */
export const WEEK_AVERAGE_MIN_DAYS = 3;
/** How many days before today the average looks back. */
export const WEEK_AVERAGE_DAYS = 7;

export interface WeekAverage {
  /** Rounded kcal a day over the counted days. */
  avgKcal: number;
  /** How many days the average covers. */
  days: number;
}

/** The window's first and last dates: the 7 days before `today` (YYYY-MM-DD, inclusive). */
export function weekAverageWindow(today: string): { from: string; to: string } {
  const to = previousDate(today);
  let from = to;
  for (let i = 1; i < WEEK_AVERAGE_DAYS; i++) from = previousDate(from);
  return { from, to };
}

export function weekAverage(
  today: string,
  meals: readonly { localDate: string; calories: number | null }[],
  daysOff: Iterable<string>,
): WeekAverage | null {
  const { from, to } = weekAverageWindow(today);
  const off = new Set(daysOff);
  const days = new Map<string, { kcal: number; known: boolean }>();
  for (const m of meals) {
    if (m.localDate < from || m.localDate > to) continue;
    const d = days.get(m.localDate) ?? { kcal: 0, known: true };
    if (m.calories === null) d.known = false;
    else d.kcal += m.calories;
    days.set(m.localDate, d);
  }
  const counted = [...days.entries()].filter(([date, d]) => d.known && !off.has(date)).map(([, d]) => d.kcal);
  if (counted.length < WEEK_AVERAGE_MIN_DAYS) return null;
  return { avgKcal: Math.round(counted.reduce((s, k) => s + k, 0) / counted.length), days: counted.length };
}

/** The line's copy (health-copy.md: never "save up", "earn", "cheat day" or "make up for it"). */
export const weekAverageCopy = {
  line: (avg: string, days: number, target: string) => `Past 7 days: ${avg} a day on average (${days} logged days) · target ${target}`,
  a11y: (avg: string, days: number, target: string) =>
    `Past 7 days: ${avg} calories a day on average, over ${days} logged days. Your daily target is ${target}.`,
} as const;
