import { proteinDayFor } from '../targets';
import { emaTrend, milestones, type WeighIn } from '../trend';
import { kgToLb } from '../units';
import { roundDp } from './constants';

/** The protein-day threshold, as the check-in shows it: `proteinDayFor` from targets.ts. */
export const proteinDayThreshold = (input: { proteinG: number }): { proteinDayG: number } => ({
  proteinDayG: proteinDayFor(input.proteinG),
});

/** One day of the week's food log. `logged: false` is an unlogged day. */
export type ProteinDay = { proteinG: number; logged?: boolean; dayOff?: boolean };

/**
 * Protein days in a week: a day **at** the threshold (`proteinDayFor`, 85 % rounded down to 5 g)
 * counts. A22: out of logged days that aren't days off; unlogged days and days off are left out
 * of both numbers ("3 of 5").
 */
export function proteinDays(input: { proteinG: number; days: ProteinDay[] }): {
  proteinDayG: number;
  reached: number;
  of: number;
} {
  const proteinDayG = proteinDayFor(input.proteinG);
  const counted = input.days.filter((d) => d.logged !== false && !d.dayOff);
  return { proteinDayG, reached: counted.filter((d) => d.proteinG >= proteinDayG).length, of: counted.length };
}

/** Within this many lb of a step counts as on it (as in `milestones`). */
const STEP_TOLERANCE_LB = 0.01;
/** The best-so-far marker shows when the current trend is at least this far above it (A24). */
const BEST_MARKER_LB = 0.5;
/** "−5 % body weight", from the profile start weight (A25). */
const FIVE_PERCENT_SHARE = 0.95;

export type MilestoneInput = {
  startWeightKg: number;
  goalWeightKg: number;
} & ({ trendKg: number[]; weighIns?: never } | { weighIns: WeighIn[]; trendKg?: never });

export type MilestoneProgress = {
  /** Only when built from `weighIns`: the last `emaTrend` value, 3 dp. */
  trendKgLast?: number;
  /** The staircase from `milestones()`, in lb (2 dp); the fill maths uses these values. */
  stepsLb: number[];
  /** Steps filled by the best-so-far trend. */
  filled: number;
  /** The next step to fill, `null` at the goal. */
  nextLb: number | null;
  /** Progress from the last filled step toward the next, from the current trend, 0–1 (3 dp). */
  partial: number;
  bestSoFarLb: number;
  currentLb: number;
  showBestMarker: boolean;
  fivePercentReached: boolean;
};

/**
 * The milestone staircase (`milestones()` from trend.ts: every 5 lb below the start, then the goal;
 * A26 keeps a first step under 1 lb below the start).
 * - A23: a step is **filled** when the best-so-far trend (the lowest EMA ever) is at or below it,
 *   with 0.01 lb tolerance; it never un-fills. The **partial** fill is the progress from the last
 *   filled step (or the start) toward the next one by the **current** trend, clamped to 0–1.
 * - A24: the best-so-far marker shows when the current trend is ≥ 0.5 lb above the best.
 * - A25: −5 % is reached when the best trend is at or below 95 % of the profile start weight.
 * Takes the trend series (`trendKg`, oldest first) or raw `weighIns`, which go through `emaTrend`.
 */
export function milestoneProgress(input: MilestoneInput): MilestoneProgress {
  const fromWeighIns = input.weighIns !== undefined;
  const trend = fromWeighIns ? emaTrend(input.weighIns as WeighIn[]).map((p) => p.trendKg) : (input.trendKg as number[]);
  const series = trend.length > 0 ? trend : [input.startWeightKg];

  const stepsKg = milestones(input.startWeightKg, input.goalWeightKg);
  // The steps as shown (lb, 2 dp): 220 lb, not the 219.9993 lb its stored 3-dp kg converts back to
  const stepsLb = stepsKg.map((kg) => roundDp(kgToLb(kg), 2));
  const bestKg = Math.min(...series);
  const currentKg = series[series.length - 1];
  const bestLb = kgToLb(bestKg);
  const currentLb = kgToLb(currentKg);

  const filled = stepsLb.filter((s) => bestLb <= s + STEP_TOLERANCE_LB).length;
  let partial = 1;
  if (filled < stepsLb.length) {
    const fromLb = filled === 0 ? kgToLb(input.startWeightKg) : stepsLb[filled - 1];
    const toLb = stepsLb[filled];
    partial = Math.min(1, Math.max(0, (fromLb - currentLb) / (fromLb - toLb)));
  }

  return {
    ...(fromWeighIns ? { trendKgLast: roundDp(currentKg, 3) } : {}),
    stepsLb,
    filled,
    nextLb: filled < stepsLb.length ? stepsLb[filled] : null,
    partial: roundDp(partial, 3),
    bestSoFarLb: roundDp(bestLb, 1),
    currentLb: roundDp(currentLb, 1),
    showBestMarker: currentLb - bestLb >= BEST_MARKER_LB,
    fivePercentReached: bestKg <= FIVE_PERCENT_SHARE * input.startWeightKg,
  };
}
