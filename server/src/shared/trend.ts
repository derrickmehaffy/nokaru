import { kgToLb, lbToKg } from './units';

export type WeighIn = { localDate: string; weightKg: number };
export type TrendPoint = { localDate: string; trendKg: number };

/**
 * An exponential moving average of daily weights: `trend = trend + alpha × (weight − trend)`,
 * seeded with the first weigh-in. Input order does not matter (it is sorted by `localDate`); when a
 * date appears twice, the later entry in the input wins. Days without a weigh-in are skipped, not
 * interpolated: each step uses the next weigh-in, however far away.
 */
export function emaTrend(points: WeighIn[], alpha = 0.1): TrendPoint[] {
  const byDate = new Map<string, number>();
  for (const p of points) byDate.set(p.localDate, p.weightKg);

  const dates = [...byDate.keys()].sort();
  const out: TrendPoint[] = [];
  let trend: number | undefined;
  for (const localDate of dates) {
    const weight = byDate.get(localDate) as number;
    trend = trend === undefined ? weight : trend + alpha * (weight - trend);
    out.push({ localDate, trendKg: trend });
  }
  return out;
}

/**
 * The milestone weights between `startKg` and `goalKg`, in kg: every multiple of `stepLb` pounds
 * strictly past the start, toward the goal, and then the goal itself. 210 → 180 lb gives 205, 200,
 * …, 185, 180 (as kg).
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
