import { kgToLb, lbToKg } from './units';

export type WeighIn = { localDate: string; weightKg: number };
export type TrendPoint = { localDate: string; trendKg: number };

/** How many weigh-ins seed the trend with their running mean before the EMA takes over. */
const SEED_POINTS = 3;

/**
 * The weight trend:
 * 1. one weigh-in per `localDate` (when a date appears twice, the later entry in the input wins),
 *    sorted by date;
 * 2. points 1–3 are the running mean of the weigh-ins so far (point 3 is the mean of the first 3);
 * 3. from point 4, an exponential moving average: `trend = prev + alpha × (weight − prev)`.
 * Days without a weigh-in are skipped: a gap is one step to the next weigh-in, with no decay and no
 * interpolation.
 */
export function emaTrend(points: WeighIn[], alpha = 0.1): TrendPoint[] {
  const byDate = new Map<string, number>();
  for (const p of points) byDate.set(p.localDate, p.weightKg);

  const dates = [...byDate.keys()].sort();
  const out: TrendPoint[] = [];
  let trend = 0;
  let sum = 0;
  for (const [i, localDate] of dates.entries()) {
    const weight = byDate.get(localDate) as number;
    if (i < SEED_POINTS) {
      sum += weight;
      trend = sum / (i + 1);
    } else {
      trend = trend + alpha * (weight - trend);
    }
    out.push({ localDate, trendKg: trend });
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
