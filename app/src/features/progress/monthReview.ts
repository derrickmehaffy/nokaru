/**
 * Month in review (docs/reference/review-share-sleep-media.md §1, owner decision 2026-12-03): a
 * calm record of one month on Progress: the days with a workout, the personal bests and the weight
 * trend's change. Computed on the device from data the app already has.
 *
 * Pure (no React, no database, no kv), so Server can lift `monthReview` into `@nokaru/shared` for
 * `get_month_review` on the connector, and both give the same answer.
 *
 * A record, never a score: no streaks, no "best month", no comparison with other months, and no
 * most-logged meals (decided 2026-12-03). A part with nothing in it is left out, never "0 workouts".
 */
import type { Units } from '@nokaru/shared';
import { weightFigure, weightText } from '@/units/weight';

/** The trend needs this many weigh-ins in the month before its change is shown (as Progress's hero). */
export const REVIEW_MIN_WEIGH_INS = 3;
/** The card at the top of Progress shows last month's review on days 1 to 7 of a new month. */
export const REVIEW_TOP_DAYS = 7;

export interface MonthReviewInput {
  /** "2026-11". */
  month: string;
  /** Dates with a workout or an activity (any month; the month's are counted). */
  moveDays: Iterable<string>;
  /** Each strength session's date and the exercises it set a personal best on. */
  bests: readonly { localDate: string; exerciseIds: Iterable<string> }[];
  /** The weight trend (`emaTrend`), one point per weigh-in day, oldest first, from before the month on. */
  trend: readonly { localDate: string; trendKg: number }[];
  /** A day counts when it's shown (on or after the start date, not in the future). */
  inRange: (date: string) => boolean;
}

export interface MonthReview {
  month: string;
  /** Days in the month with a workout or an activity; null when none. */
  workoutDays: number | null;
  /** Personal bests in the month: how many (one per session and exercise) and which exercises, first first. */
  bests: { count: number; exerciseIds: string[] } | null;
  /** The trend's change over the month in kg (negative is down); null with too few weigh-ins. */
  trendChangeKg: number | null;
}

const inMonth = (date: string, month: string) => date.slice(0, 7) === month;

export function monthReview({ month, moveDays, bests, trend, inRange }: MonthReviewInput): MonthReview {
  const days = new Set([...moveDays].filter((d) => inMonth(d, month) && inRange(d)));

  let count = 0;
  const ids: string[] = [];
  for (const b of [...bests].filter((x) => inMonth(x.localDate, month) && inRange(x.localDate)).sort((a, z) => a.localDate.localeCompare(z.localDate))) {
    for (const id of b.exerciseIds) {
      count += 1;
      if (!ids.includes(id)) ids.push(id);
    }
  }

  // The change from where the trend stood going into the month (its last point before, else its
  // first point in the month) to its last point in the month
  const inside = trend.filter((p) => inMonth(p.localDate, month) && inRange(p.localDate));
  const before = trend.filter((p) => p.localDate < `${month}-01`);
  const from = before.length ? before[before.length - 1] : inside[0];
  const to = inside[inside.length - 1];
  const trendChangeKg = inside.length >= REVIEW_MIN_WEIGH_INS && from && to ? to.trendKg - from.trendKg : null;

  return { month, workoutDays: days.size || null, bests: count ? { count, exerciseIds: ids } : null, trendChangeKg };
}

/** Whether there's anything to show. */
export const hasReview = (r: MonthReview) => r.workoutDays != null || r.bests != null || r.trendChangeKg != null;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1];

export const reviewCopy = {
  title: '{month} in review',
  row: 'Month in review',
  dismiss: 'Dismiss',
  dismissA11y: 'Dismiss {month} in review',
  workouts: 'Workouts on {n} days',
  workoutsOne: 'Workouts on 1 day',
  bestsOne: '1 personal best: {names}',
  bests: '{n} personal bests: {names}',
  more: '{names} and {n} more',
  // Calm either way (PM 2026-12-18): a flat month reads "about the same"
  trendFlat: 'Trend: about the same',
  trend: 'Trend: {dir} {amount} {unit}',
} as const;

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]));

/** Names, at most 3, then "and N more": the line stays short at 200% text. */
function nameList(ids: readonly string[], nameOf: (id: string) => string): string {
  const names = ids.map(nameOf);
  if (names.length <= 3) return names.join(', ');
  return fill(reviewCopy.more, { names: names.slice(0, 3).join(', '), n: names.length - 3 });
}

export type ReviewLine = { id: 'workouts' | 'bests' | 'trend'; icon: string; text: string };

/** The review's lines in order, in plain words. Each is also its own TalkBack label. */
export function reviewLines(r: MonthReview, units: Units, nameOf: (id: string) => string, showBoth = false): ReviewLine[] {
  const lines: ReviewLine[] = [];
  if (r.workoutDays != null) {
    lines.push({ id: 'workouts', icon: 'fitness_center', text: r.workoutDays === 1 ? reviewCopy.workoutsOne : fill(reviewCopy.workouts, { n: r.workoutDays }) });
  }
  if (r.bests) {
    const names = nameList(r.bests.exerciseIds, nameOf);
    lines.push({ id: 'bests', icon: 'emoji_events', text: r.bests.count === 1 ? fill(reviewCopy.bestsOne, { names }) : fill(reviewCopy.bests, { n: r.bests.count, names }) });
  }
  if (r.trendChangeKg != null) {
    const amount = weightFigure(Math.abs(r.trendChangeKg), units);
    const flat = Number(amount) === 0;
    // With Show both the amount carries both units itself ("2.2 lb (1.0 kg)")
    const both = showBoth ? { amount: weightText(Math.abs(r.trendChangeKg), { units, showBoth }), unit: '' } : { amount, unit: units === 'imperial' ? 'lb' : 'kg' };
    lines.push({
      id: 'trend',
      icon: flat ? 'trending_flat' : r.trendChangeKg < 0 ? 'trending_down' : 'trending_up',
      text: flat ? reviewCopy.trendFlat : fill(reviewCopy.trend, { dir: r.trendChangeKg < 0 ? 'down' : 'up', ...both }).trimEnd(),
    });
  }
  return lines;
}

/** The month whose review sits at the top of Progress today (last month, on days 1–7), or null. */
export function topReviewMonth(today: string): string | null {
  if (Number(today.slice(8, 10)) > REVIEW_TOP_DAYS) return null;
  const [y, m] = today.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export const reviewTitle = (month: string) => fill(reviewCopy.title, { month: monthName(month) });
export const dismissLabel = (month: string) => fill(reviewCopy.dismissA11y, { month: monthName(month) });
