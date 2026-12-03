import { kgToLb, lbToKg } from './units';

/**
 * One weigh-in. `measuredAt` (ISO) and `manual` let the trend pick one per day (docs/reference/
 * weight-trend.md, A2): a manual entry beats imports, then the earliest of the day.
 */
export type WeighIn = { localDate: string; weightKg: number; measuredAt?: string; manual?: boolean };
export type TrendPoint = { localDate: string; trendKg: number };

/**
 * Whether a weigh-in counts as "manual" for the day's pick (A2): anything the user entered
 * themselves, by hand or from a photo; only a Health Connect import isn't. The one definition the
 * app and the connector both use.
 */
export const isManualWeighIn = (source: string | null | undefined): boolean => source !== 'health_connect';

/** How many weigh-ins seed the trend with their running mean before the EMA takes over. */
const SEED_POINTS = 3;
const DAY_MS = 86_400_000;

/** Whole days from `a` to `b`, both YYYY-MM-DD. */
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** Whether `a` is the day's weigh-in rather than `b` (A2): manual first, then the earlier `measuredAt`. */
const beats = (a: WeighIn, b: WeighIn): boolean => {
  if ((a.manual === true) !== (b.manual === true)) return a.manual === true;
  if (a.measuredAt && b.measuredAt) return Date.parse(a.measuredAt) < Date.parse(b.measuredAt);
  return false;
};

/**
 * One weigh-in per `localDate`, sorted by date (weight-trend.md A2): a manual entry beats imports,
 * then the earliest `measuredAt`; without `measuredAt`, the first in input order. The weight trend
 * and the check-in's rate both read this, so the two never pick different weigh-ins.
 */
export function dailyWeighIns<T extends WeighIn>(points: readonly T[]): T[] {
  const byDate = new Map<string, T>();
  for (const p of points) {
    const held = byDate.get(p.localDate);
    if (!held || beats(p, held)) byDate.set(p.localDate, p);
  }
  return [...byDate.values()].sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));
}

/**
 * The weight trend:
 * 1. one weigh-in per `localDate` (`dailyWeighIns`), sorted by date;
 * 2. points 1–3 are the running mean of the weigh-ins so far (point 3 is the mean of the first 3);
 * 3. from point 4, an exponential moving average that's time-aware (weight-trend.md B2): after a gap
 *    of Δ days the step is `1 − (1 − alpha)^Δ`, so one day is `alpha` and a long gap catches up
 *    instead of counting as one step. Missing days are never interpolated.
 */
export function emaTrend(points: WeighIn[], alpha = 0.1): TrendPoint[] {
  const out: TrendPoint[] = [];
  let trend = 0;
  let sum = 0;
  let prevDate = '';
  for (const [i, p] of dailyWeighIns(points).entries()) {
    if (i < SEED_POINTS) {
      sum += p.weightKg;
      trend = sum / (i + 1);
    } else {
      const step = 1 - Math.pow(1 - alpha, Math.max(1, daysBetween(prevDate, p.localDate)));
      trend = trend + step * (p.weightKg - trend);
    }
    prevDate = p.localDate;
    out.push({ localDate: p.localDate, trendKg: trend });
  }
  return out;
}

/**
 * The milestone weights between `startKg` and `goalKg`, in kg: every multiple of `stepLb` pounds
 * strictly past the start, toward the goal, and then the goal itself. 250 → 200 lb gives 245, 240,
 * …, 205, 200 (as kg).
 */
export function milestones(startKg: number, goalKg: number, stepLb = 5): number[] {
  const startLb = kgToLb(startKg);
  const goalLb = kgToLb(goalKg);
  if (Math.abs(startLb - goalLb) < 0.01) return [];

  const down = goalLb < startLb;
  const out: number[] = [];
  // Weights are stored to 3 dp of a kg (≤ 0.0011 lb off), so 150 lb comes back as 149.9996 lb.
  // Within 0.01 lb of a step counts as on it.
  const eps = 0.01;
  let next = down ? Math.floor((startLb - eps) / stepLb) * stepLb : Math.ceil((startLb + eps) / stepLb) * stepLb;
  while (down ? next > goalLb + eps : next < goalLb - eps) {
    out.push(lbToKg(next));
    next += down ? -stepLb : stepLb;
  }
  out.push(goalKg);
  return out;
}
