/**
 * History and Progress: the pure read models over the user's rows. Ported from the app's own pure
 * helpers so the web says what the phone says:
 * - day rows and the kcal line: app/src/features/history/logic.ts;
 * - targets: app/src/features/today/logic.ts (dailyTargets);
 * - water units: app/src/features/water/units.ts.
 */
import { computeTargets, CALORIE_FLOOR } from '@nokaru/shared/targets';
import { dailyWeighIns } from '@nokaru/shared/trend';
import { kgToLb } from '@nokaru/shared/units';
import type { ActivitySession, DailySteps, DayOff, MealEntry, Profile, WaterEntry, WeightEntry, WorkoutSession } from '@nokaru/shared/schemas';
import { addDays, dateRange } from '../../data/dates';
import { fmtInt } from '../../ui/parts';

export type Units = 'imperial' | 'metric';

/* ---------- targets (app/src/features/today/logic.ts dailyTargets) ---------- */

export interface DailyTargets {
  calories: number;
  proteinG: number;
}

export function dailyTargets(p: Profile | null | undefined, asOf: string): DailyTargets | null {
  if (!p) return null;
  const basis = p.formulaBasis ?? p.sex;
  if (!basis) return null;
  const computed = computeTargets(
    { formulaBasis: basis, birthDate: p.birthDate, heightCm: p.heightCm, weightKg: p.startWeightKg, activityLevel: p.activityLevel, goalWeightKg: p.goalWeightKg, targetsVersion: p.targetsVersion },
    asOf,
  );
  return { calories: Math.max(p.calorieTarget ?? computed.calories, CALORIE_FLOOR[basis]), proteinG: p.proteinTargetG ?? computed.proteinG };
}

/** Within ±50 kcal reads "on target" (app/src/features/today/logic.ts AT_TARGET_KCAL). */
const AT_TARGET_KCAL = 50;

/** "on target", "~210 over" or "140 under" (history/logic.ts kcalLine, without the total). */
export function kcalVsTarget(kcal: number, target: number | null): string | null {
  if (target == null) return null;
  const d = Math.round(kcal) - target;
  if (Math.abs(d) <= AT_TARGET_KCAL) return 'on target';
  return d > 0 ? `~${fmtInt(d)} over` : `${fmtInt(-d)} under`;
}

/* ---------- units ---------- */

export const weightUnit = (u: Units) => (u === 'imperial' ? 'lb' : 'kg');
/** A body weight in the user's units, the number only, one decimal. */
export const bodyWeight = (kg: number, u: Units): number => Math.round((u === 'imperial' ? kgToLb(kg) : kg) * 10) / 10;
export const bodyWeightText = (kg: number, u: Units): string => `${bodyWeight(kg, u).toFixed(1)} ${weightUnit(u)}`;

const ML_PER_OZ = 29.5735;
export const waterUnit = (u: Units) => (u === 'metric' ? 'ml' : 'oz');
export const waterAmount = (ml: number, u: Units): number => (u === 'metric' ? Math.round(ml) : Math.round(ml / ML_PER_OZ));
export const waterText = (ml: number, u: Units): string => `${fmtInt(waterAmount(ml, u))} ${waterUnit(u)}`;

export const distanceText = (m: number, u: Units): string => (u === 'imperial' ? `${(m / 1609.344).toFixed(2)} mi` : `${(m / 1000).toFixed(2)} km`);

/* ---------- days ---------- */

export interface DayFacts {
  date: string;
  meals: MealEntry[];
  /** Sum of the known meal calories; undefined with no meals. */
  calories: number | undefined;
  proteinG: number | undefined;
  /** Some meal's calories are still unknown (being estimated, or failed). */
  kcalPending: boolean;
  waterMl: number | undefined;
  steps: number | undefined;
  /** The day's weigh-in (weight-trend.md A2: manual first, then the earliest). */
  weightKg: number | undefined;
  weighIns: WeightEntry[];
  gym: WorkoutSession[];
  activities: ActivitySession[];
  dayOff: DayOff | null;
}

export interface Rows {
  meals: MealEntry[];
  weights: WeightEntry[];
  steps: DailySteps[];
  water: WaterEntry[];
  sessions: WorkoutSession[];
  activities: ActivitySession[];
  dayOffs: DayOff[];
}

const push = <T,>(m: Map<string, T[]>, k: string, v: T) => {
  const l = m.get(k);
  if (l) l.push(v);
  else m.set(k, [v]);
};

/** Every day's facts, by date. */
export function indexDays(r: Rows): Map<string, DayFacts> {
  const meals = new Map<string, MealEntry[]>();
  for (const m of r.meals) push(meals, m.localDate, m);
  const weights = new Map<string, WeightEntry[]>();
  for (const w of r.weights) push(weights, w.localDate, w);
  const picked = new Map(dailyWeighIns(r.weights.map((w) => ({ ...w, manual: w.source !== 'health_connect' }))).map((w) => [w.localDate, w.weightKg]));
  const steps = new Map<string, number>();
  for (const s of r.steps) steps.set(s.localDate, Math.max(steps.get(s.localDate) ?? 0, s.steps));
  const water = new Map<string, number>();
  for (const w of r.water) water.set(w.localDate, (water.get(w.localDate) ?? 0) + w.amountMl);
  const gym = new Map<string, WorkoutSession[]>();
  for (const s of r.sessions) push(gym, s.localDate, s);
  const acts = new Map<string, ActivitySession[]>();
  for (const a of r.activities) push(acts, a.localDate, a);
  const off = new Map(r.dayOffs.map((d) => [d.localDate, d]));

  const dates = new Set<string>([...meals.keys(), ...weights.keys(), ...steps.keys(), ...water.keys(), ...gym.keys(), ...acts.keys(), ...off.keys()]);
  const out = new Map<string, DayFacts>();
  for (const date of dates) out.set(date, makeDay(date, { meals, weights, picked, steps, water, gym, acts, off }));
  return out;
}

function makeDay(
  date: string,
  ix: { meals: Map<string, MealEntry[]>; weights: Map<string, WeightEntry[]>; picked: Map<string, number>; steps: Map<string, number>; water: Map<string, number>; gym: Map<string, WorkoutSession[]>; acts: Map<string, ActivitySession[]>; off: Map<string, DayOff> },
): DayFacts {
  const ms = [...(ix.meals.get(date) ?? [])].sort((a, b) => a.eatenAt.localeCompare(b.eatenAt));
  const known = ms.filter((m) => m.calories != null);
  return {
    date,
    meals: ms,
    calories: ms.length ? known.reduce((s, m) => s + (m.calories ?? 0), 0) : undefined,
    proteinG: ms.length ? ms.reduce((s, m) => s + (m.proteinG ?? 0), 0) : undefined,
    kcalPending: known.length < ms.length,
    waterMl: ix.water.get(date),
    steps: ix.steps.get(date),
    weightKg: ix.picked.get(date),
    weighIns: ix.weights.get(date) ?? [],
    gym: [...(ix.gym.get(date) ?? [])].sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
    activities: [...(ix.acts.get(date) ?? [])].sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
    dayOff: ix.off.get(date) ?? null,
  };
}

export const emptyDay = (date: string): DayFacts => ({
  date,
  meals: [],
  calories: undefined,
  proteinG: undefined,
  kcalPending: false,
  waterMl: undefined,
  steps: undefined,
  weightKg: undefined,
  weighIns: [],
  gym: [],
  activities: [],
  dayOff: null,
});

/** Whether anything at all was recorded on the day. */
export const hasAnything = (d: DayFacts) => d.meals.length > 0 || d.waterMl != null || d.steps != null || d.weightKg != null || d.gym.length > 0 || d.activities.length > 0 || d.dayOff != null;

/** Every date from the first record (or the profile's start) to today, newest first. */
export function allDates(days: Map<string, DayFacts>, today: string, startDate?: string | null): string[] {
  let first = startDate && startDate <= today ? startDate : today;
  for (const d of days.keys()) if (d < first) first = d;
  return dateRange(first, today).reverse();
}

/** Mean of the defined values, or null with none. */
export function mean(xs: readonly (number | undefined | null)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === 'number');
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/**
 * A week's averages (history/logic.ts weekStats): calories and protein over days with meals whose
 * calories are all known and that aren't days off; steps over days with a count that aren't days off.
 */
export interface WeekStats {
  week: string;
  avgKcal: number | null;
  avgProteinG: number | null;
  proteinReached: number;
  counted: number;
  avgSteps: number | null;
  avgWaterMl: number | null;
  logged: number;
}

export function weekStats(week: string, to: string, days: Map<string, DayFacts>, proteinTargetG: number | null): WeekStats {
  const end = addDays(week, 6) < to ? addDays(week, 6) : to;
  const ds = dateRange(week, end).map((d) => days.get(d) ?? emptyDay(d));
  const counted = ds.filter((d) => d.meals.length > 0 && !d.dayOff && !d.kcalPending);
  return {
    week,
    avgKcal: mean(counted.map((d) => d.calories)),
    avgProteinG: mean(counted.map((d) => d.proteinG)),
    proteinReached: proteinTargetG == null ? 0 : counted.filter((d) => (d.proteinG ?? 0) >= proteinTargetG).length,
    counted: counted.length,
    avgSteps: mean(ds.filter((d) => !d.dayOff).map((d) => d.steps)),
    avgWaterMl: mean(ds.filter((d) => !d.dayOff).map((d) => d.waterMl)),
    logged: ds.filter((d) => d.dayOff || d.meals.length > 0).length,
  };
}

/* ---------- small text helpers ---------- */

export const plural = (n: number, one: string, many = `${one}s`) => `${fmtInt(n)} ${n === 1 ? one : many}`;

/** Whole minutes between two instants, at least 1 (app review.ts sessionMinutes). */
export function minutesBetween(a: string, b: string | null | undefined): number | null {
  if (!b) return null;
  const ms = Date.parse(b) - Date.parse(a);
  return Number.isFinite(ms) ? Math.max(1, Math.round(ms / 60_000)) : null;
}

/** An ISO instant as the value of a datetime-local input, in the browser's zone. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** A datetime-local value back to ISO, or null when it isn't one. */
export function fromLocalInput(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** The activity type's name (app/src/features/activity/copy.ts typeName). */
export const ACTIVITY_NAME: Record<ActivitySession['type'], string> = {
  walk: 'Walk',
  run: 'Run',
  ride: 'Ride',
  hike: 'Hike',
  elliptical: 'Elliptical',
  row: 'Row',
  swim: 'Swim',
  yoga: 'Yoga',
  other: 'Workout',
};

/** Effort chips (app/src/features/activity/effort.ts EFFORT_CHIPS). */
export const EFFORT_CHIPS = [
  { value: 3, label: 'Easy' },
  { value: 5, label: 'OK' },
  { value: 7, label: 'Hard' },
  { value: 9, label: 'Very hard' },
] as const;
