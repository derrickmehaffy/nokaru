/**
 * The weight chart's geometry (Progress mockups): raw weigh-in dots, the trend line with a soft
 * area under it, the end value, three y gridlines and the next milestone as a dashed line. Pure:
 * WeightChart.tsx only draws what this returns. Values are in the user's units.
 */
import { kgToLb, type TrendPoint, type Units, type WeighIn } from '@nokaru/shared';

export type ChartRange = '30d' | '90d' | 'all';
export const RANGE_DAYS: Record<Exclude<ChartRange, 'all'>, number> = { '30d': 30, '90d': 90 };

const DAY_MS = 86_400_000;
const utc = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / DAY_MS);
export const addDays = (date: string, n: number): string => new Date(utc(date) + n * DAY_MS).toISOString().slice(0, 10);
const shortDate = (date: string, withYear = false) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(
    new Date(utc(date)),
  );
/**
 * The start date carries its year when it isn't this year's ("Nov 30, 2025"), so a long range can't
 * read as today (QA on #108). A year apart by date, not by a day count: 364 days can cross years.
 */
export const startNeedsYear = (start: string, today: string): boolean => start.slice(0, 4) !== today.slice(0, 4);

/** kg → the user's units, 1 dp as shown. */
export const toUnits = (kg: number, units: Units): number => Math.round((units === 'imperial' ? kgToLb(kg) : kg) * 10) / 10;
const fmt = (n: number) => n.toFixed(1);

export interface ChartInput {
  /** The range's weigh-ins, one per date, oldest first. */
  weighIns: WeighIn[];
  /** The trend to draw over the range, oldest first. */
  trend: TrendPoint[];
  /** The value the hero shows (Q2: the end label is always the hero's 90-day trend). */
  endKg: number | null;
  nextMilestoneKg: number | null;
  today: string;
  units: Units;
  width: number;
  height: number;
}

export interface ChartGeometry {
  dots: { x: number; y: number }[];
  /** SVG path data. */
  line: string;
  area: string;
  /** The label sits left of the point, or right of it when the point is at the left edge. */
  end: { x: number; y: number; label: string; labelX: number; labelY: number; labelAnchor: 'start' | 'end' } | null;
  yTicks: { y: number; label: string }[];
  /** The label sits at the right end unless that would collide with the end label; then at the left. */
  milestone: { y: number; label: string; labelX: number; labelAnchor: 'start' | 'end' } | null;
  plot: { x0: number; x1: number; y0: number; y1: number };
  startLabel: string;
  spoken: string;
}

/** Left gutter for the y labels, top and bottom padding (the mockup's 296 × 170 layout). */
const X0 = 30;
const TOP = 14;
const BOTTOM = 32;
/** A milestone further than this (in the user's units) below the data is left off the chart. */
const MILESTONE_REACH = 5;
/** Two 12–13 px labels whose baselines are closer than this overlap. */
const LABEL_CLEARANCE = 16;
/** The end label is right-aligned about this wide; a milestone label at the right end shares its x range. */
const END_LABEL_REACH = 72;
/** About how wide the end label ("220.5" at 13 px) is. */
const END_LABEL_WIDTH = 44;

/**
 * The chart for one range. The x axis runs from the range's first weigh-in to today; the y axis
 * fits the dots, the trend and a nearby milestone, rounded to whole units with three gridlines.
 */
export function chartGeometry(input: ChartInput): ChartGeometry {
  const { units, width, height, today } = input;
  const x1 = Math.max(X0 + 1, width - 8);
  const y0 = TOP;
  const y1 = Math.max(TOP + 1, height - BOTTOM);
  const plot = { x0: X0, x1, y0, y1 };
  const dotsU = input.weighIns.map((w) => ({ date: w.localDate, v: toUnits(w.weightKg, units) }));
  const trendU = input.trend.map((p) => ({ date: p.localDate, v: toUnits(p.trendKg, units) }));
  const unit = units === 'imperial' ? 'lb' : 'kg';

  if (dotsU.length === 0) {
    return { dots: [], line: '', area: '', end: null, yTicks: [], milestone: null, plot, startLabel: '', spoken: 'No weigh-ins in this range yet' };
  }

  const first = dotsU[0].date;
  const span = Math.max(1, daysBetween(first, today));
  const xOf = (date: string) => X0 + (Math.min(span, Math.max(0, daysBetween(first, date))) / span) * (x1 - X0);

  const values = [...dotsU.map((d) => d.v), ...trendU.map((p) => p.v)];
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const milestoneU = input.nextMilestoneKg != null ? toUnits(input.nextMilestoneKg, units) : null;
  const showMilestone = milestoneU != null && milestoneU >= lo - MILESTONE_REACH && milestoneU <= hi + MILESTONE_REACH;
  if (showMilestone) {
    lo = Math.min(lo, milestoneU);
    hi = Math.max(hi, milestoneU);
  }
  lo = Math.floor(lo);
  hi = Math.ceil(hi);
  if (hi - lo < 2) hi = lo + 2;
  if ((hi - lo) % 2 === 1) hi += 1;
  const yOf = (v: number) => y0 + ((hi - v) / (hi - lo)) * (y1 - y0);
  const mid = (lo + hi) / 2;
  const yTicks = [hi, mid, lo].map((v) => ({ y: yOf(v), label: String(v) }));

  const pts = trendU.map((p) => ({ x: xOf(p.date), y: yOf(p.v) }));
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(p.x)},${fmt(p.y)}`).join(' ');
  const area =
    pts.length > 1
      ? `${line} L${fmt(pts[pts.length - 1].x)},${fmt(y1)} L${fmt(pts[0].x)},${fmt(y1)} Z`
      : '';
  const last = pts[pts.length - 1];
  const endV = input.endKg != null ? toUnits(input.endKg, units) : (trendU[trendU.length - 1]?.v ?? null);
  const end =
    last && endV != null
      ? {
          x: last.x,
          y: last.y,
          label: fmt(endV),
          // A single day (or a first weigh-in today) puts the point at the left edge: label to its right,
          // or it would run over the y labels and clip
          ...(last.x - END_LABEL_WIDTH < X0
            ? { labelX: last.x + 8, labelAnchor: 'start' as const }
            : { labelX: last.x - 8, labelAnchor: 'end' as const }),
          labelY: last.y < y0 + 16 ? last.y + 20 : last.y - 10,
        }
      : null;

  let milestone: ChartGeometry['milestone'] = null;
  if (showMilestone) {
    const my = yOf(milestoneU);
    const labelY = my - 6;
    const collides = end != null && end.labelAnchor === 'end' && end.labelX > x1 - END_LABEL_REACH && Math.abs(end.labelY - labelY) < LABEL_CLEARANCE;
    milestone = collides
      ? { y: my, label: `Next ${milestoneU}`, labelX: X0 + 4, labelAnchor: 'start' }
      : { y: my, label: `Next ${milestoneU}`, labelX: x1, labelAnchor: 'end' };
  }
  const startLabel = shortDate(first, startNeedsYear(first, today));

  const firstV = dotsU[0].v;
  const lastV = dotsU[dotsU.length - 1].v;
  const dir = lastV < firstV ? 'down to' : lastV > firstV ? 'up to' : 'steady at';
  const spoken = [
    `Weigh-ins from ${fmt(firstV)} ${dir} ${fmt(lastV)} ${unit} since ${startLabel}`,
    endV != null ? `trend weight ${fmt(endV)}` : null,
    showMilestone ? `next milestone ${milestoneU} marked` : null,
  ]
    .filter(Boolean)
    .join('; ');

  return {
    dots: dotsU.map((d) => ({ x: xOf(d.date), y: yOf(d.v) })),
    line,
    area,
    end,
    yTicks,
    milestone,
    plot,
    startLabel,
    spoken,
  };
}

/** The first date of a range ending today; "All" starts at the profile's start date. */
export function rangeStart(range: ChartRange, today: string, startDate: string): string {
  if (range === 'all') return startDate < today ? startDate : today;
  const from = addDays(today, -(RANGE_DAYS[range] - 1));
  return from;
}

/**
 * The trend change over the last 7 days of `trend` (kg, negative = down): the last point
 * against the last point on or before 7 days earlier. Null without one that old.
 */
export function weekChangeKg(trend: readonly TrendPoint[]): number | null {
  if (trend.length < 2) return null;
  const last = trend[trend.length - 1];
  const cutoff = addDays(last.localDate, -7);
  const before = [...trend].reverse().find((p) => p.localDate <= cutoff);
  return before ? last.trendKg - before.trendKg : null;
}
