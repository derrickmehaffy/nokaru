/**
 * Nutrition details (owner request): calories and protein for a day, a week (Monday to Sunday) or
 * a month, against the targets. Days that count are the History rule: meals logged, not a day off,
 * and every meal's calories known. Label nutrients (fat, carbs, sugar, fibre, sodium) show only
 * when meals carry them, with how many meals did: no goals for them.
 */
import { proteinDays } from '@nokaru/shared';

import { addDays, mondayOf } from '@/features/history/logic';
import type { MealDayAggregate } from '@/features/history/queries';
import { heroState } from '@/features/today/logic';

export type Period = 'day' | 'week' | 'month';
export const PERIODS: readonly Period[] = ['day', 'week', 'month'];

export const isPeriod = (v: unknown): v is Period => v === 'day' || v === 'week' || v === 'month';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (v: unknown): v is string => typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** The first and last date of the period holding `date`. */
export function periodBounds(period: Period, date: string): { from: string; to: string } {
  if (period === 'day') return { from: date, to: date };
  if (period === 'week') {
    const from = mondayOf(date);
    return { from, to: addDays(from, 6) };
  }
  const [y, m] = date.split('-').map(Number);
  const from = `${y}-${String(m).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    from,
    to: `${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}`,
  };
}

/** The same period one step back (-1) or on (+1). */
export function shiftPeriod(period: Period, date: string, by: -1 | 1): string {
  if (period === 'day') return addDays(date, by);
  if (period === 'week') return addDays(mondayOf(date), 7 * by);
  const [y, m] = date.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 10);
}

/**
 * The dates of the period that count, from the start date: a week or a month only up to yesterday
 * (today is still going, as in History's "Last 7 days"); a day is itself.
 */
export function periodDates(period: Period, date: string, today: string, start: string): string[] {
  if (period === 'day') return date >= start && date <= today ? [date] : [];
  const { from, to } = periodBounds(period, date);
  const out: string[] = [];
  for (let d = from < start ? start : from; d <= to && d < today; d = addDays(d, 1)) out.push(d);
  return out;
}

export interface PeriodStats {
  /** Days in the period so far (from the start date, up to today). */
  days: number;
  /** Days that count: meals logged, not a day off, all calories known. */
  counted: number;
  kcal: {
    total: number;
    avg: number | null;
    avgTarget: number | null;
    at: number;
    under: number;
    over: number;
  };
  protein: {
    total: number;
    avg: number | null;
    target: number | null;
    reached: number;
    of: number;
  };
  daysOff: number;
}

/**
 * The period's numbers from History's per-day aggregates. `kcalTargetOf` gives a date's calorie
 * target (it can change over time); `proteinTargetG` is the protein target (as the check-in uses).
 */
export function periodStats(
  dates: readonly string[],
  meals: ReadonlyMap<string, MealDayAggregate>,
  dayOffs: ReadonlySet<string>,
  kcalTargetOf: (date: string) => number | null,
  proteinTargetG: number | null,
): PeriodStats {
  const counted = dates.filter((d) => {
    const m = meals.get(d);
    return !!m && m.meals > 0 && m.kcalKnown && !dayOffs.has(d);
  });
  const kcals = counted.map((d) => (meals.get(d) as MealDayAggregate).kcal);
  const proteins = counted.map((d) => (meals.get(d) as MealDayAggregate).proteinG);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const avg = (xs: number[]) => (xs.length ? sum(xs) / xs.length : null);
  let at = 0;
  let under = 0;
  let over = 0;
  const targets: number[] = [];
  for (const d of counted) {
    const target = kcalTargetOf(d);
    if (target == null) continue;
    targets.push(target);
    const s = heroState(Math.round((meals.get(d) as MealDayAggregate).kcal), target);
    if (s.kind === 'at') at++;
    else if (s.kind === 'over') over++;
    else under++;
  }
  const pd =
    proteinTargetG == null
      ? { reached: 0, of: 0 }
      : proteinDays({
          proteinG: proteinTargetG,
          days: dates.map((d) => {
            const m = meals.get(d);
            return {
              proteinG: m?.proteinG ?? 0,
              logged: !!m && m.meals > 0 && m.kcalKnown,
              dayOff: dayOffs.has(d),
            };
          }),
        });
  return {
    days: dates.length,
    counted: counted.length,
    kcal: {
      total: sum(kcals),
      avg: avg(kcals),
      avgTarget: avg(targets),
      at,
      under,
      over,
    },
    protein: {
      total: sum(proteins),
      avg: avg(proteins),
      target: proteinTargetG,
      reached: pd.reached,
      of: pd.of,
    },
    daysOff: dates.filter((d) => dayOffs.has(d)).length,
  };
}

// --- label nutrients -----------------------------------------------------------------------

export type Nutrient = 'fatG' | 'carbsG' | 'sugarG' | 'fibreG' | 'sodiumMg';
export const NUTRIENTS: readonly {
  key: Nutrient;
  name: string;
  unit: 'g' | 'mg';
}[] = [
  { key: 'fatG', name: 'Fat', unit: 'g' },
  { key: 'carbsG', name: 'Carbs', unit: 'g' },
  { key: 'sugarG', name: 'Sugar', unit: 'g' },
  { key: 'fibreG', name: 'Fibre', unit: 'g' },
  { key: 'sodiumMg', name: 'Sodium', unit: 'mg' },
];
export type MealNutrients = Partial<Record<Nutrient, number>>;

/**
 * An item's label nutrients (My foods contract, docs/contracts/my-foods.md §1: `nutrients` on a
 * meal item, for the whole row, only from a label), or null without any. Finite, non-negative
 * values of the five known keys only; anything else is ignored.
 */
export function nutrientsOf(item: unknown): MealNutrients | null {
  const raw = item && typeof item === 'object' ? (item as { nutrients?: unknown }).nutrients : null;
  if (!raw || typeof raw !== 'object') return null;
  const out: MealNutrients = {};
  for (const { key } of NUTRIENTS) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * A meal's nutrients: the sum of its items' (the contract keeps no per-meal totals), each nutrient
 * present when any item has it. Null when no item has any (today, every meal: the rows stay hidden).
 */
export function mealNutrients(meal: { items?: readonly unknown[] | null }): MealNutrients | null {
  const out: MealNutrients = {};
  for (const item of meal.items ?? []) {
    const n = nutrientsOf(item);
    if (!n) continue;
    for (const { key } of NUTRIENTS) if (n[key] != null) out[key] = (out[key] ?? 0) + (n[key] as number);
  }
  return Object.keys(out).length ? out : null;
}

export interface NutrientRow {
  key: Nutrient;
  name: string;
  unit: 'g' | 'mg';
  total: number;
  /** How many of the meals carried this nutrient. */
  from: number;
  of: number;
}

/** One row per nutrient that at least one meal carries: its total over those meals and the coverage ("from N of M meals"). */
export function nutrientRows(perMeal: readonly (MealNutrients | null)[]): NutrientRow[] {
  return NUTRIENTS.flatMap(({ key, name, unit }) => {
    const have = perMeal.map((n) => n?.[key]).filter((v): v is number => v != null);
    return have.length
      ? [
          {
            key,
            name,
            unit,
            total: have.reduce((a, b) => a + b, 0),
            from: have.length,
            of: perMeal.length,
          },
        ]
      : [];
  });
}
