/**
 * The milestone staircase (Progress mockups), from the check-in's shared `milestoneProgress`:
 * a step per 5 lb below the start, then the goal. A step is filled once the best-so-far trend
 * reaches it and never un-fills (A23); the next step fills partly by the current trend.
 */
import { kgToLb, lbToKg, milestoneProgress, type Units } from '@nokaru/shared';

export interface Stair {
  label: string;
  /** 0–1 of the tallest step. */
  height: number;
  /** 0–1 filled. */
  fill: number;
  state: 'done' | 'next' | 'todo';
  goal: boolean;
}

export interface StaircaseView {
  stairs: Stair[];
  /** "Next 140 · 2.8 to go", or "Goal reached". */
  nextLine: string;
  nextLabel: string | null;
  /** The next step in kg, for the chart's dashed line, so both read the same after a rebound (PM ruling on #108). */
  nextKg: number | null;
  toGo: string | null;
  goalLabel: string;
  /** "Best so far 139.6" when the current trend is ≥ 0.5 lb above the best (A24). */
  bestLine: string | null;
  spoken: string;
}

const show = (lb: number, units: Units): string =>
  units === 'imperial' ? String(Math.round(lb * 10) / 10).replace(/\.0$/, '') : (Math.round(lbToKg(lb) * 10) / 10).toFixed(1);

/**
 * `trendKg`: the trend series over the whole history (oldest first), whose last value is the
 * hero's current trend. Null when there is no goal below or above the start.
 */
export function staircase(p: { startWeightKg: number; goalWeightKg: number; trendKg: number[]; units: Units }): StaircaseView | null {
  const m = milestoneProgress({ startWeightKg: p.startWeightKg, goalWeightKg: p.goalWeightKg, trendKg: p.trendKg });
  const n = m.stepsLb.length;
  if (n === 0) return null;
  const stairs: Stair[] = m.stepsLb.map((lb, k) => ({
    // Whole pounds under the bars (a 150.8 lb goal reads "151"); the header keeps the exact goal
    label: p.units === 'imperial' ? String(Math.round(lb)) : show(lb, p.units),
    height: n === 1 ? 1 : 1 - (0.6 * k) / (n - 1),
    fill: k < m.filled ? 1 : k === m.filled ? m.partial : 0,
    state: k < m.filled ? 'done' : k === m.filled ? 'next' : 'todo',
    goal: k === n - 1,
  }));
  const goalLabel = show(m.stepsLb[n - 1], p.units);
  const unit = p.units === 'imperial' ? 'lb' : 'kg';

  if (m.nextLb == null) {
    return {
      stairs,
      nextLine: 'Goal reached',
      nextLabel: null,
      nextKg: null,
      toGo: null,
      goalLabel,
      bestLine: null,
      spoken: `Staircase of ${n} milestones; all done, goal reached`,
    };
  }
  const toGoLb = Math.max(0, m.currentLb - m.nextLb);
  const toGo = p.units === 'imperial' ? (Math.round(toGoLb * 10) / 10).toFixed(1) : (Math.round(lbToKg(toGoLb) * 10) / 10).toFixed(1);
  const nextLabel = show(m.nextLb, p.units);
  // The step being filled runs from the last filled step (or the start) to the next one
  const fromLb = m.filled === 0 ? kgToLb(p.startWeightKg) : m.stepsLb[m.filled - 1];
  const fromLabel = show(fromLb, p.units);
  const pct = Math.round(m.partial * 100);
  return {
    stairs,
    nextLine: `Next ${nextLabel} · ${toGo} to go`,
    nextLabel,
    nextKg: lbToKg(m.nextLb),
    toGo,
    goalLabel,
    bestLine: m.showBestMarker ? `Best so far ${show(m.bestSoFarLb, p.units)} ${unit}` : null,
    spoken: `Staircase of ${n} milestones; ${m.filled} done; step ${fromLabel} to ${nextLabel} is ${pct} percent done`,
  };
}

/** The gap between bars, and the caption size under them (Staircase.tsx). */
export const STAIR_GAP = 4;
export const STAIR_LABEL_SIZE = 12;
/** Tabular digits are about 0.62 em wide; a little slack either side. */
const DIGIT_EM = 0.62;
const LABEL_SLACK = 4;

/**
 * Every how many bars a label fits: 1 shows them all; 2 every other one, and so on. Counted back
 * from the goal, so the goal always has its label. Labels never truncate (QA on #108: 12 steps
 * read "2…" at 100%). `fontScale` is capped as the labels' maxFontSizeMultiplier caps it.
 */
export function labelStride(p: { count: number; longest: number; width: number; fontScale: number; maxScale: number }): number {
  const { count, longest, width } = p;
  if (count <= 1 || width <= 0) return 1;
  const colW = (width - STAIR_GAP * (count - 1)) / count;
  const need = longest * DIGIT_EM * STAIR_LABEL_SIZE * Math.min(p.fontScale, p.maxScale) + LABEL_SLACK;
  let stride = 1;
  while (stride < count && stride * colW + (stride - 1) * STAIR_GAP < need) stride += 1;
  return stride;
}
