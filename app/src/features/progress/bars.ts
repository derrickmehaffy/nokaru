/**
 * Daily bars (water and steps on Progress): one bar per day for the last 7 or 30 days, a target
 * line, a top label and the first and last date under the plot. Pure geometry; DailyBars.tsx
 * draws it with react-native-svg primitives only (SEC-038).
 */
import { addDays } from './chart';

export type BarRange = '7d' | '30d';
export const BAR_RANGE_DAYS: Record<BarRange, number> = { '7d': 7, '30d': 30 };

export interface BarDay {
  localDate: string;
  /** The day's value, or null with nothing recorded. */
  value: number | null;
}

/** The dates of a range, oldest first, ending today, never before `start` (the user's start date). */
export function rangeDates(range: BarRange, today: string, start: string): string[] {
  const n = BAR_RANGE_DAYS[range];
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = addDays(today, -i);
    if (d >= start) out.push(d);
  }
  return out;
}

export interface BarInput {
  days: readonly BarDay[];
  target: number | null;
  width: number;
  height: number;
  /** Scaled font size of the labels (fontScale × 12), so 200% text keeps its room. */
  fontSize: number;
  /** The value as shown: "64 oz", "8,000". */
  format: (v: number) => string;
}

export interface BarGeometry {
  plot: { x0: number; x1: number; y0: number; y1: number };
  bars: { localDate: string; x: number; y: number; w: number; h: number; atTarget: boolean }[];
  targetY: number | null;
  /**
   * One label on the left: the target's value just above its line when there's a target (a round
   * scale top in ml reads oddly in oz: "67.6 oz"), else the scale's top.
   */
  topLabel: string;
  topY: number;
}

/** A round top for the scale: 1, 2 or 5 × a power of ten, at least `v`. */
export function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export function barGeometry(input: BarInput): BarGeometry {
  const { days, target, width, height, fontSize, format } = input;
  const max = niceCeil(Math.max(target ?? 0, ...days.map((d) => d.value ?? 0)));
  const topLabel = format(target ?? max);
  // The top label sits above the plot (its own line), so the bars use the full width
  const plot = { x0: 0, x1: width, y0: fontSize + 8, y1: height - fontSize - 8 };
  const n = Math.max(days.length, 1);
  const slot = (plot.x1 - plot.x0) / n;
  const gap = Math.min(4, slot * 0.25);
  const y = (v: number) => plot.y1 - (v / max) * (plot.y1 - plot.y0);
  const bars = days
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => d.value != null && d.value > 0)
    .map(({ d, i }) => {
      const top = y(d.value as number);
      return {
        localDate: d.localDate,
        x: plot.x0 + i * slot + gap / 2,
        y: top,
        w: Math.max(1, slot - gap),
        h: plot.y1 - top,
        atTarget: target != null && (d.value as number) >= target,
      };
    });
  const targetY = target != null ? y(target) : null;
  // Above the target line, but never above the top of the card
  const topY = targetY != null ? Math.max(fontSize, targetY - 4) : fontSize;
  return { plot, bars, targetY, topLabel, topY };
}

/** Average over the days with a value (null with none). */
export function averageOf(days: readonly BarDay[]): number | null {
  const xs = days.map((d) => d.value).filter((v): v is number => v != null && v > 0);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/** Days at or over the target. */
export const daysAtTarget = (days: readonly BarDay[], target: number): number =>
  days.filter((d) => d.value != null && d.value >= target).length;

/**
 * Days at the target in a row, ending today if today is already there, else ending yesterday
 * (today is still going, so it never breaks a streak). A `skipped` day (a planned break,
 * pauses.md §3c) neither counts nor breaks it: the run steps over it.
 */
export function streak(valueOf: (date: string) => number | null, target: number, today: string, start: string, skipped: (date: string) => boolean = () => false): number {
  let d = (valueOf(today) ?? 0) >= target || skipped(today) ? today : addDays(today, -1);
  let n = 0;
  while (d >= start) {
    if (skipped(d)) {
      d = addDays(d, -1);
      continue;
    }
    if ((valueOf(d) ?? 0) < target) break;
    n++;
    d = addDays(d, -1);
  }
  return n;
}
