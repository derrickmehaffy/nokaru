/**
 * The lift chart's model (Progress): per exercise, the top working set's weight in each saved
 * session, from local sessions only (works offline). Loaded moves (`exerciseLoad` external) chart
 * their weight; assisted moves chart their help, where less is stronger (#1125, the PM: each
 * session's least help, no estimated 1RM); bodyweight and band moves are left out. An exercise is
 * what was actually done: the swap when swapped (a swap has its own history, as progression does).
 *
 * Weights stay as entered. When an exercise's sessions mix lb and kg, the chart alone shows them
 * in the profile's unit, converted, and says so.
 */
import { exerciseLoad, kgToLb, lbToKg, topWorkingWeight, type WeightUnit } from '@nokaru/shared';

import { liftName } from '@/features/gym/library';
import type { WorkoutSessionRow } from '@/features/gym/schema';
import { isProgressSet } from '@/features/gym/setCount';

export interface LiftPoint {
  localDate: string;
  sequenceNo: number;
  /** As entered in that session. */
  weight: number;
  unit: WeightUnit;
  /** In the series' unit (converted only when the series mixes units). */
  value: number;
  /** The session's estimated one-rep max in the series' unit ({@link estimatedOneRepMax}); null without a usable set. */
  e1rm: number | null;
}

/** Sets above this many reps aren't used: the Epley estimate drifts too far past ~12. */
export const E1RM_MAX_REPS = 12;

/**
 * The Epley estimate of a one-rep max from one set: weight × (1 + reps / 30); a single rep is the
 * weight itself. Null for sets it can't use (no weight, no reps, or more than {@link E1RM_MAX_REPS}).
 * Display only: an estimate from logged sets, never a target.
 */
export function estimatedOneRepMax(weight: number, reps: number | null): number | null {
  if (!(weight > 0) || reps == null || !Number.isInteger(reps) || reps < 1 || reps > E1RM_MAX_REPS) return null;
  return reps === 1 ? weight : weight * (1 + reps / 30);
}

export interface LiftSeries {
  exerciseId: string;
  name: string;
  unit: WeightUnit;
  /** True when some sessions were in the other unit and were converted for the chart. */
  converted: boolean;
  /** An assisted move: the values are help, less is stronger, and there's no estimated 1RM. */
  assisted: boolean;
  points: LiftPoint[];
}

type Row = Pick<WorkoutSessionRow, 'localDate' | 'sequenceNo' | 'startedAt' | 'sets'>;

const round1 = (n: number) => Math.round(n * 10) / 10;

function convert(weight: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return weight;
  return round1(to === 'lb' ? kgToLb(weight) : lbToKg(weight));
}

/** Every loaded exercise's series, most recently done first (ties: name). */
export function liftSeries(rows: readonly Row[], preferred: WeightUnit): LiftSeries[] {
  const sorted = [...rows].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.sequenceNo - b.sequenceNo);
  // The best estimate from the session's done working sets, in each set's own unit
  type Raw = Omit<LiftPoint, 'value' | 'e1rm'> & { best: { value: number; unit: WeightUnit } | null };
  const raw = new Map<string, Raw[]>();
  for (const row of sorted) {
    const byExercise = new Map<string, Row['sets']>();
    for (const s of row.sets ?? []) {
      const id = s.swapId ?? s.exerciseId;
      byExercise.set(id, [...(byExercise.get(id) ?? []), s]);
    }
    for (const [id, sets] of byExercise) {
      const load = exerciseLoad(id);
      if (load !== 'external' && load !== 'assisted') continue;
      // An assisted move's top set is its least help (the shared rule)
      const top = topWorkingWeight(sets.map((s) => ({ ...s, reps: s.reps ?? null })), load);
      if (!top) continue;
      let best: Raw['best'] = null;
      for (const set of load === 'assisted' ? [] : sets) {
        if (!isProgressSet(set)) continue;
        const est = estimatedOneRepMax(set.weight, set.reps ?? null);
        if (est == null) continue;
        const inTop = convert(est, set.unit, top.unit);
        if (!best || inTop > best.value) best = { value: inTop, unit: top.unit };
      }
      raw.set(id, [...(raw.get(id) ?? []), { localDate: row.localDate, sequenceNo: row.sequenceNo, ...top, best }]);
    }
  }
  const out: LiftSeries[] = [];
  for (const [id, pts] of raw) {
    const units = new Set(pts.map((p) => p.unit));
    const unit: WeightUnit = units.size === 1 ? pts[0].unit : preferred;
    out.push({
      exerciseId: id,
      name: liftName(id),
      unit,
      converted: units.size > 1,
      assisted: exerciseLoad(id) === 'assisted',
      points: pts.map(({ best, ...p }) => ({ ...p, value: convert(p.weight, p.unit, unit), e1rm: best ? round1(convert(best.value, best.unit, unit)) : null })),
    });
  }
  const last = (s: LiftSeries) => s.points[s.points.length - 1];
  return out.sort((a, b) => last(b).localDate.localeCompare(last(a).localDate) || a.name.localeCompare(b.name));
}

export interface LiftGeometry {
  plot: { x0: number; x1: number; y0: number; y1: number };
  /** Axis text size: 12 at 100%, following the font scale (capped at 2×) so 200% stays readable. */
  fontSize: number;
  /** The weight unit, written above the y-axis. */
  unitLabel: { x: number; y: number; text: string };
  /** The date labels under the plot: the first and last session, or one under a single dot. */
  dateLabels: { x: number; y: number; anchor: 'start' | 'middle' | 'end'; text: string }[];
  dots: { x: number; y: number }[];
  line: string | null;
  /** The estimated 1RM, dashed: a path through the sessions that have one (null with fewer than 2). */
  e1rmLine: string | null;
  e1rmDots: { x: number; y: number }[];
  yTicks: { y: number; label: string }[];
  startLabel: string;
  endLabel: string;
  /** What a screen reader hears for the whole chart. */
  spoken: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthDay = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const fmtW = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** The chart's height for a font scale: room for the unit above and the dates below. */
export const liftChartHeight = (fontScale = 1): number => Math.round(140 + 3 * 12 * Math.min(2, Math.max(1, fontScale)));

/** Where to draw a series in a width × height box: one dot per session, evenly spaced in session order. */
export function liftGeometry(s: LiftSeries, width: number, height: number, fontScale = 1): LiftGeometry {
  const fontSize = Math.round(12 * Math.min(2, Math.max(1, fontScale)));
  // The y labels' column grows with the text (up to "1000"), the unit sits above, the dates below.
  // The top tick's text rises about half a line above its gridline: two lines of room keep it off the unit.
  const plot = { x0: Math.ceil(fontSize * 2.6) + 6, x1: Math.max(48, width - 12), y0: 2 * fontSize + 4, y1: Math.max(24, height - fontSize - 12) };
  const values = [...s.points.map((p) => p.value), ...s.points.flatMap((p) => (p.e1rm == null ? [] : [p.e1rm]))];
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (hi - lo < 10) {
    const mid = (hi + lo) / 2;
    lo = Math.max(0, mid - 5);
    hi = lo + 10;
  }
  const pad = (hi - lo) * 0.1;
  lo = Math.max(0, lo - pad);
  hi += pad;
  const y = (v: number) => plot.y1 - ((v - lo) / (hi - lo)) * (plot.y1 - plot.y0);
  const n = s.points.length;
  const x = (i: number) => (n === 1 ? (plot.x0 + plot.x1) / 2 : plot.x0 + (i / (n - 1)) * (plot.x1 - plot.x0));
  const dots = s.points.map((p, i) => ({ x: x(i), y: y(p.value) }));
  const line = n > 1 ? dots.map((d, i) => `${i ? 'L' : 'M'}${d.x.toFixed(1)} ${d.y.toFixed(1)}`).join(' ') : null;
  const e1rmDots = s.points.flatMap((p, i) => (p.e1rm == null ? [] : [{ x: x(i), y: y(p.e1rm) }]));
  const e1rmLine = e1rmDots.length > 1 ? e1rmDots.map((d, i) => `${i ? 'L' : 'M'}${d.x.toFixed(1)} ${d.y.toFixed(1)}`).join(' ') : null;
  const yTicks = [lo, (lo + hi) / 2, hi].map((v) => ({ y: y(v), label: fmtW(Math.round(v)) }));
  const first = s.points[0];
  const last = s.points[n - 1];
  const w = (p: LiftPoint) => `${fmtW(p.value)} ${s.unit}`;
  const lastEst = [...s.points].reverse().find((p) => p.e1rm != null);
  const help = (p: LiftPoint) => (p.value === 0 ? 'no help' : `${fmtW(p.value)} ${s.unit} of help`);
  const least = s.points.reduce((a, p) => (p.value < a.value ? p : a), first);
  const spoken = s.assisted
    ? (n === 1
        ? `${s.name}, ${help(first)} on ${monthDay(first.localDate)}, 1 session`
        : `${s.name}, help from ${help(first)} on ${monthDay(first.localDate)} to ${help(last)} on ${monthDay(last.localDate)}, ${n} sessions. Less help is stronger; the least was ${help(least)} on ${monthDay(least.localDate)}`)
    : (n === 1
      ? `${s.name}, top set ${w(first)} on ${monthDay(first.localDate)}, 1 session`
      : `${s.name}, top set from ${w(first)} on ${monthDay(first.localDate)} to ${w(last)} on ${monthDay(last.localDate)}, ${n} sessions`) +
    (lastEst ? `. Estimated one-rep max about ${fmtW(Math.round(lastEst.e1rm!))} ${s.unit}` : '');
  const dateY = height - 4;
  const dateLabels: LiftGeometry['dateLabels'] =
    n === 1
      ? [{ x: dots[0].x, y: dateY, anchor: 'middle', text: monthDay(first.localDate) }]
      : [
          { x: plot.x0, y: dateY, anchor: 'start', text: monthDay(first.localDate) },
          { x: plot.x1, y: dateY, anchor: 'end', text: monthDay(last.localDate) },
        ];
  return {
    plot,
    fontSize,
    unitLabel: { x: 0, y: fontSize, text: s.assisted ? `${s.unit} help` : s.unit },
    dateLabels,
    dots,
    line,
    e1rmLine,
    e1rmDots,
    yTicks,
    startLabel: monthDay(first.localDate),
    endLabel: monthDay(last.localDate),
    spoken,
  };
}

export const liftCopy = {
  title: 'Lifts',
  sub: 'Top set each session',
  converted: 'Shown in {unit}: some sessions were logged in {other}, converted for this chart only.',
  last: 'Last: {weight} {unit} on {date}',
  legendTop: 'Top set',
  legendE1rm: 'Estimated 1RM',
  e1rm: 'Estimated 1RM: about {weight} {unit}, from your sets (reps of 12 or fewer)',
  /** An assisted move (#1125, the PM): help over time, less is stronger. */
  subAssisted: 'Help (less is stronger)',
  lastHelp: 'Last: {weight} {unit} of help on {date}',
  lastNoHelp: 'Last: no help on {date}',
  leastHelp: 'Least help: {weight} {unit} on {date}',
  leastNoHelp: 'Least help: no help on {date}',
  rowHelp: '{weight} {unit} of help',
  rowNoHelp: 'No help',
} as const;
