/**
 * Month in review (docs/reference/review-share-sleep-media.md §1, owner decision 2026-12-03; #961):
 * a calm record of one month: the days with a workout, the personal bests and the weight trend's
 * change. Lifted from the app (features/progress/monthReview.ts, personalBest.ts) so the app's card
 * and the connector's `get_month_review` give the same answer.
 *
 * A record, never a score: no streaks, no "best month", no comparison with other months, and no
 * most-logged meals (decided 2026-12-03). A part with nothing in it is null, never "0 workouts".
 * Pure: every date and fact comes from the inputs.
 */
import { exerciseLoad } from './gym/library';
import { lbToKg } from './units';

/** The trend needs this many weigh-ins in the month before its change is shown (as Progress's hero). */
export const REVIEW_MIN_WEIGH_INS = 3;
/** The trend's warm-up before the month: the same 90 days Progress's trend reads. */
export const REVIEW_TREND_LEAD_DAYS = 90;

export interface MonthReviewInput {
  /** "2026-11". */
  month: string;
  /** Dates with a workout or an activity (any month; the month's are counted). */
  moveDays: Iterable<string>;
  /** Each strength session's date and the exercises it set a personal best on (`personalBests`). */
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

/** The first and last day of a month ("2026-11" → 2026-11-01 … 2026-11-30). */
export function monthSpan(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/** A day is shown when it's not in the future and on or after the start date (when there is one). */
export const shownDay = (date: string, today: string, startDate: string | null) => date <= today && (!startDate || date >= startDate);

/** The sets `personalBests` reads (gym.md `WorkoutSet`): loose, so stored JSON can be passed as is. */
type PbSet = { exerciseId?: unknown; swapId?: unknown; weight?: unknown; unit?: unknown; reps?: unknown; done?: unknown; warmup?: unknown; eased?: unknown };
export type PbSession = { clientId: string; startedAt: string; sequenceNo: number; sets: readonly unknown[] | null | undefined };

const score = (s: PbSet) => (s.unit === 'kg' ? Number(s.weight) : lbToKg(Number(s.weight))) * Number(s.reps ?? 0);

/**
 * Personal bests (History and the session review): a session has a personal best for an exercise
 * when one of its done working sets beats every earlier session's sets for that exercise on
 * weight × reps. Weights are compared in kg (a set logged in lb and one in kg compare fairly).
 * - Loaded moves only (`exerciseLoad` external): assisted weight is help, and bodyweight and band
 *   moves have no weight to multiply.
 * - Eased sets are never a record (eased-sets.md §3): they neither count as one nor raise the bar.
 * - The exercise is what was done: a swap is its own exercise (its own history, as progression).
 * - An exercise's first session is never a personal best: there is nothing earlier to beat.
 * - Strictly greater: matching the best isn't a new one.
 * Answers, for each session (clientId), the exercises it set a personal best on.
 */
export function personalBests(rows: readonly PbSession[]): Map<string, Set<string>> {
  const sorted = [...rows].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.sequenceNo - b.sequenceNo);
  const best = new Map<string, number>();
  const out = new Map<string, Set<string>>();
  for (const row of sorted) {
    const top = new Map<string, number>();
    for (const raw of row.sets ?? []) {
      const s = (raw ?? {}) as PbSet;
      // Done working sets only (the same rule as the set count: warm-ups never count), not eased
      if (!s.done || s.warmup || s.eased === true || s.reps == null) continue;
      const id = typeof s.swapId === 'string' && s.swapId ? s.swapId : typeof s.exerciseId === 'string' ? s.exerciseId : null;
      if (!id || exerciseLoad(id) !== 'external') continue;
      const value = score(s);
      if (!Number.isFinite(value)) continue;
      top.set(id, Math.max(top.get(id) ?? 0, value));
    }
    for (const [id, value] of top) {
      const before = best.get(id);
      if (before !== undefined && value > before + 1e-9) out.set(row.clientId, new Set([...(out.get(row.clientId) ?? []), id]));
      if (before === undefined || value > before) best.set(id, value);
    }
  }
  return out;
}
