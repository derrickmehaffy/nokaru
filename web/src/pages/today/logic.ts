/**
 * Today's pure helpers. Small ones are copied from the app so the web says and counts exactly what
 * the phone does; each names the file it came from.
 */
import { CALORIE_FLOOR, computeTargets } from '@nokaru/shared/targets';
import { kgToLb } from '@nokaru/shared/units';
import type { MealEntry, Profile } from '@nokaru/shared/schemas';
import { addDays } from '../../data/dates';

export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const SLOTS: readonly Slot[] = ['breakfast', 'lunch', 'dinner', 'snack'];
/** app/src/features/today/logic.ts SLOT_LABEL */
export const SLOT_LABEL: Record<Slot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

/** "1,550" (the app's groupThousands). */
export const group = (n: number): string => Math.round(n).toLocaleString('en-US');

export interface DailyTargets {
  calories: number;
  proteinG: number;
}

/**
 * The day's targets, as app/src/features/today/logic.ts dailyTargets: the profile's overrides when
 * set, else computed from the profile; never below the calorie floor. Null without a basis.
 */
export function dailyTargets(p: Profile | null | undefined, asOf: string): DailyTargets | null {
  if (!p) return null;
  const basis = p.formulaBasis ?? (p as { sex?: Profile['formulaBasis'] }).sex;
  if (!basis) return null;
  const computed = computeTargets(
    {
      formulaBasis: basis,
      birthDate: p.birthDate,
      heightCm: p.heightCm,
      weightKg: p.startWeightKg,
      activityLevel: p.activityLevel,
      goalWeightKg: p.goalWeightKg,
      targetsVersion: p.targetsVersion,
    },
    asOf,
  );
  return {
    calories: Math.max(p.calorieTarget ?? computed.calories, CALORIE_FLOOR[basis]),
    proteinG: p.proteinTargetG ?? computed.proteinG,
  };
}

export type HeroState = { kind: 'left'; n: number } | { kind: 'at' } | { kind: 'over'; n: number };

/** app/src/features/today/logic.ts heroState: within ±50 reads "Right around your target". */
export function heroState(eaten: number, target: number): HeroState {
  const diff = target - eaten;
  if (eaten > 0 && Math.abs(diff) <= 50) return { kind: 'at' };
  if (diff >= 0) return { kind: 'left', n: diff };
  return { kind: 'over', n: Math.round(-diff / 10) * 10 };
}

export type MealStatus = 'estimating' | 'failed' | 'limit' | 'low' | 'estimated' | 'exact';

/** As app/src/features/today/logic.ts mealStatus, for the server's row. */
export function mealStatus(m: Pick<MealEntry, 'calories' | 'estimateStatus' | 'estimateError' | 'source'>): MealStatus {
  if (m.estimateStatus === 'failed' && m.calories == null) return m.estimateError === 'daily_limit' ? 'limit' : 'failed';
  if (m.calories == null) return 'estimating';
  if (m.estimateStatus === 'failed') return 'exact';
  if (m.estimateStatus === 'low') return 'low';
  if (m.source === 'ai' || m.source === 'photo') return 'estimated';
  return 'exact';
}

/** The row's figure: "~420 kcal" for an estimate, "420 kcal" for the user's own numbers. */
export function mealFigure(status: MealStatus, calories: number | null | undefined): string {
  switch (status) {
    case 'estimating':
      return 'Estimating…';
    case 'failed':
      return 'Couldn’t estimate';
    case 'limit':
      return 'Estimates used up';
    case 'low':
    case 'estimated':
      return `~${group(calories ?? 0)} kcal`;
    default:
      return `${group(calories ?? 0)} kcal`;
  }
}

/**
 * The past 7 days' average (app/src/features/today/weekAverage.ts): a day counts when it has a
 * meal, isn't a day off, and every meal has calories. Fewer than 3 counted days: null.
 */
export function weekAverage(today: string, meals: readonly { localDate: string; calories?: number | null }[], daysOff: Iterable<string>): { avgKcal: number; days: number } | null {
  const to = addDays(today, -1);
  const from = addDays(today, -7);
  const off = new Set(daysOff);
  const days = new Map<string, { kcal: number; known: boolean }>();
  for (const m of meals) {
    if (m.localDate < from || m.localDate > to) continue;
    const d = days.get(m.localDate) ?? { kcal: 0, known: true };
    if (m.calories == null) d.known = false;
    else d.kcal += m.calories;
    days.set(m.localDate, d);
  }
  const counted = [...days.entries()].filter(([date, d]) => d.known && !off.has(date)).map(([, d]) => d.kcal);
  if (counted.length < 3) return null;
  return { avgKcal: Math.round(counted.reduce((s, k) => s + k, 0) / counted.length), days: counted.length };
}

/* ---------- water (app/src/features/water/units.ts and settings.ts) ---------- */

export type WaterUnit = 'oz' | 'ml';
const ML_PER_OZ = 29.5735;
export const roundMl = (ml: number): number => Math.round(ml * 10) / 10;
export const waterUnitFor = (units: 'imperial' | 'metric' | undefined | null): WaterUnit => (units === 'metric' ? 'ml' : 'oz');
export const toMl = (amount: number, unit: WaterUnit): number => roundMl(unit === 'oz' ? amount * ML_PER_OZ : amount);
export const fromMl = (ml: number, unit: WaterUnit): number => (unit === 'oz' ? Math.round((ml / ML_PER_OZ) * 10) / 10 : Math.round(ml));
export const waterAmount = (ml: number, unit: WaterUnit): string => `${fromMl(ml, unit).toLocaleString('en-US', { maximumFractionDigits: 1 })} ${unit}`;
export const waterNumber = (ml: number, unit: WaterUnit): string => fromMl(ml, unit).toLocaleString('en-US', { maximumFractionDigits: 1 });

/** The app's seeded containers ("My containers" stay on the phone, so the web uses the defaults). */
export function containers(unit: WaterUnit): { id: string; name: string; ml: number }[] {
  return unit === 'ml'
    ? [
        { id: 'glass', name: 'Glass', ml: 250 },
        { id: 'bottle', name: 'Bottle', ml: 500 },
      ]
    : [
        { id: 'glass', name: 'Glass', ml: toMl(8, 'oz') },
        { id: 'bottle', name: 'Bottle', ml: toMl(16.9, 'oz') },
      ];
}
/** The app's default goal when the profile has none (64 fl oz, or 1,900 ml). */
export const defaultWaterGoal = (unit: WaterUnit): number => (unit === 'ml' ? 1900 : toMl(64, 'oz'));
export const MAX_WATER_ENTRIES_PER_DAY = 100;

/** app/src/features/water/WaterCard.tsx waterCopy (the strings the web uses). */
export const waterCopy = {
  logged: (amount: string) => `${amount} of water logged`,
  removed: (amount: string) => `${amount} of water removed`,
  full: 'That’s the most one day can hold (100 drinks).',
};

/* ---------- weight ---------- */

export type Units = 'imperial' | 'metric';
export const weightIn = (kg: number, units: Units): number => (units === 'imperial' ? kgToLb(kg) : kg);
export const weightUnit = (units: Units): string => (units === 'imperial' ? 'lb' : 'kg');
export const fmtWeight1 = (kg: number, units: Units): string => weightIn(kg, units).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const spokenUnit = (units: Units): string => (units === 'imperial' ? 'pounds' : 'kilograms');

/* ---------- day off (app/src/features/dayoff/copy.ts) ---------- */

export const dayOffCopy = {
  'menu.hint': 'A day off drops out of your averages. You can undo it.',
  'menu.hint.off': 'Counts in your averages again.',
  'line.text': 'Day off · not counted',
  'toast.marked': 'Marked as a day off',
  'toast.unmarked': 'Day off removed',
} as const;
