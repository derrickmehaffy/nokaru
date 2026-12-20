/**
 * Month in review (docs/reference/review-share-sleep-media.md §1, owner decision 2026-12-03): a
 * calm record of one month on Progress: the days with a workout, the personal bests and the weight
 * trend's change. Computed on the device from data the app already has.
 *
 * The review (`monthReview`, `hasReview`) is the shared one (server/src/shared/month-review.ts, #961),
 * which `get_month_review` on the connector uses too; this file keeps the card's words and lines.
 *
 * A record, never a score: no streaks, no "best month", no comparison with other months, and no
 * most-logged meals (decided 2026-12-03). A part with nothing in it is left out, never "0 workouts".
 */
import type { MonthReview, Units } from '@nokaru/shared';
import { weightFigure, weightText } from '@/units/weight';

// The review itself is shared with the connector's get_month_review (#961), so both give the same answer
export { hasReview, monthReview, REVIEW_MIN_WEIGH_INS, type MonthReview, type MonthReviewInput } from '@nokaru/shared';

/** The card at the top of Progress shows last month's review on days 1 to 7 of a new month. */
export const REVIEW_TOP_DAYS = 7;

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
