/**
 * History: pure maths for the day list, the "Last 7 days" tiles and the weekly rollups.
 * Days off and unlogged days are neutral states and are left out of every average, as in the
 * check-in (A15, A22): the protein maths is the check-in's own `proteinDays`.
 */
import { proteinDays } from '@nokaru/shared';

import { groupThousands, heroState } from '@/features/today/logic';
import type { HistoryRange } from './queries';

/** Days per page of the list (one aggregate query each). */
export const PAGE_DAYS = 30;

const DAY_MS = 86_400_000;
const utc = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
/** `date` plus `n` calendar days (n may be negative); no timezone involved. */
export const addDays = (date: string, n: number): string => new Date(utc(date) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * How far back History can add to a day (a forgotten meal, a weigh-in, a day off): the server
 * refuses a new record dated more than a year from its today (#245, date_out_of_range), so the
 * app stops a little inside that. Older days are still shown; deleting stays possible.
 */
export const BACKFILL_DAYS = 365;
export const canBackfill = (date: string, today: string): boolean => date >= addDays(today, -BACKFILL_DAYS);
/** Whole days from `a` to `b` (b − a). */
export const daysBetween = (a: string, b: string): number => Math.round((utc(b) - utc(a)) / DAY_MS);

/** "Wed" */
export const weekdayName = (date: string): string =>
  new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(utc(date)));
/** "Wed 25" (Intl orders weekday-plus-day as "25 Wed", so it is built by hand) */
export const shortDay = (date: string): string => `${weekdayName(date)} ${Number(date.slice(8, 10))}`;
/** "Wed, Nov 25" */
export const longDay = (date: string): string =>
  new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(utc(date)),
  );
/** "Nov 23" */
export const monthDay = (date: string): string =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(utc(date)));

/** The Monday on or before `date` (rollup weeks run Monday to Sunday). */
export const mondayOf = (date: string): string => addDays(date, -((new Date(utc(date)).getUTCDay() + 6) % 7));

/**
 * Page `page` (0 = newest) of the list: `to` back to `from`, both inclusive, never before the
 * profile's start date. Null past the last page.
 */
export function pageBounds(today: string, startDate: string, page: number): { from: string; to: string } | null {
  const to = addDays(today, -page * PAGE_DAYS);
  if (to < startDate) return null;
  const from = addDays(to, -(PAGE_DAYS - 1));
  return { from: from < startDate ? startDate : from, to };
}

/** The dates of a page, newest first. */
export function datesDesc(from: string, to: string): string[] {
  const n = daysBetween(from, to);
  return Array.from({ length: n + 1 }, (_, i) => addDays(to, -i));
}

export type DayKind = 'today' | 'logged' | 'off' | 'empty';

export interface DayRow {
  localDate: string;
  kind: DayKind;
  icon: string;
  label: string;
  main: string;
  sub: string;
  /** Muted main text: days off and unlogged days are neutral. */
  muted: boolean;
  segments: number[];
  target: number | null;
  workout: boolean;
  /** The whole row, read aloud. */
  spoken: string;
}

/**
 * The kcal line of a logged day: "1,880 · on target", "2,070 · ~210 over", "1,720 · 140 under".
 * With a meal still unknown: "· estimating" while one is being estimated, else "· add numbers"
 * (every unknown one failed to estimate: the meal needs its numbers typed; QA on #106).
 */
export function kcalLine(kcal: number, target: number | null, kcalKnown: boolean, estimating = true): string {
  const eaten = groupThousands(Math.round(kcal));
  if (!kcalKnown) return `${eaten} so far · ${estimating ? 'estimating' : 'add numbers'}`;
  if (target == null) return `${eaten} kcal`;
  const s = heroState(Math.round(kcal), target);
  if (s.kind === 'at') return `${eaten} · on target`;
  if (s.kind === 'over') return `${eaten} · ~${groupThousands(s.n)} over`;
  return `${eaten} · ${groupThousands(s.n)} under`;
}

/** One list row from the range's facts. `targetOf` gives a date's calorie target. */
export function dayRow(
  date: string,
  today: string,
  r: HistoryRange,
  targetOf: (date: string) => number | null,
  /** Formats a day's water total ("64 oz"); without it the row shows no water. */
  water?: (ml: number) => string,
): DayRow {
  const meals = r.meals.get(date);
  const steps = r.steps.get(date);
  const workout = r.sessions.has(date);
  const target = targetOf(date);
  const isToday = date === today;
  const label = isToday ? `Today · ${shortDay(date)}` : shortDay(date);
  const ml = r.water?.get(date);
  const extras = [
    workout ? 'workout' : null,
    steps != null ? `${groupThousands(steps)} steps` : null,
    water && ml != null && ml > 0 ? `${water(ml)} water` : null,
  ].filter(
    (s): s is string => !!s,
  );

  if (r.dayOffs.has(date)) {
    const sub = ['Not counted', ...extras].join(' · ');
    return {
      localDate: date,
      kind: 'off',
      icon: 'beach_access',
      label,
      main: 'Day off',
      sub,
      muted: true,
      segments: [],
      target: null,
      workout,
      spoken: `${longDay(date)}. Day off, not counted.`,
    };
  }
  if (!meals || meals.meals === 0) {
    const sub = isToday ? 'Nothing logged yet' : 'Tap to add anything you remember';
    return {
      localDate: date,
      kind: isToday ? 'today' : 'empty',
      icon: isToday ? 'today' : 'more_horiz',
      label,
      main: 'Nothing logged',
      sub: extras.length ? `${extras.join(' · ')}` : sub,
      muted: true,
      segments: [],
      target: null,
      workout,
      spoken: `${longDay(date)}. Nothing logged.`,
    };
  }
  const main = isToday
    ? `${groupThousands(Math.round(meals.kcal))} so far`
    : kcalLine(meals.kcal, target, meals.kcalKnown, meals.estimating);
  const over = target != null && meals.kcalKnown && heroState(Math.round(meals.kcal), target).kind === 'over';
  const sub = [`${Math.round(meals.proteinG)} g protein`, ...extras].join(' · ');
  return {
    localDate: date,
    kind: isToday ? 'today' : 'logged',
    icon: isToday ? 'today' : over ? 'radio_button_unchecked' : 'check_circle',
    label,
    main,
    sub,
    muted: false,
    segments: meals.segments.filter((n) => n > 0),
    target,
    workout,
    spoken: `${longDay(date)}. ${main.replace(/~/g, 'about ')}. ${sub}.`,
  };
}

export interface WeekStats {
  /** Average kcal over counted days, or null with none. */
  avgKcal: number | null;
  /** Protein days reached / counted (days off and unlogged days left out). */
  protein: { reached: number; of: number };
  avgProteinG: number | null;
  avgSteps: number | null;
  /** Days with something logged (meals or a day off). */
  logged: number;
}

/**
 * Stats over `dates`: a day counts for kcal when it has meals, isn't a day off and every meal's
 * kcal is known; protein days use the check-in's `proteinDays`; steps average the days that have
 * a stored count and aren't days off.
 */
export function weekStats(dates: readonly string[], r: HistoryRange, proteinTargetG: number | null): WeekStats {
  const counted = dates
    .map((d) => r.meals.get(d))
    .filter((m): m is NonNullable<typeof m> => !!m && m.meals > 0 && !r.dayOffs.has(m.localDate) && m.kcalKnown);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const protein =
    proteinTargetG == null
      ? { reached: 0, of: 0 }
      : proteinDays({
          proteinG: proteinTargetG,
          days: dates.map((d) => {
            const m = r.meals.get(d);
            return { proteinG: m?.proteinG ?? 0, logged: !!m && m.meals > 0 && m.kcalKnown, dayOff: r.dayOffs.has(d) };
          }),
        });
  const steps = dates.filter((d) => !r.dayOffs.has(d) && r.steps.has(d)).map((d) => r.steps.get(d) as number);
  return {
    avgKcal: avg(counted.map((m) => m.kcal)),
    protein: { reached: protein.reached, of: protein.of },
    avgProteinG: avg(counted.map((m) => m.proteinG)),
    avgSteps: avg(steps),
    logged: dates.filter((d) => r.dayOffs.has(d) || (r.meals.get(d)?.meals ?? 0) > 0).length,
  };
}

/** The rollup header of the week starting `monday`: "Week of Nov 23 · avg 1,840 · protein 3 of 6". */
export function weekHeader(monday: string, s: WeekStats): string {
  const parts = [`Week of ${monthDay(monday)}`];
  if (s.avgKcal != null) parts.push(`avg ${groupThousands(Math.round(s.avgKcal))}`);
  if (s.protein.of > 0) parts.push(`protein ${s.protein.reached} of ${s.protein.of}`);
  return parts.join(' · ');
}
