import { kgToLb } from './units';

export type Sex = 'male' | 'female';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active';

export type TargetInput = {
  sex: Sex;
  /** YYYY-MM-DD */
  birthDate: string;
  heightCm: number;
  weightKg: number;
  activityLevel: ActivityLevel;
  goalWeightKg: number;
};

export type Targets = {
  /** Mifflin–St Jeor, unrounded */
  bmr: number;
  /** bmr × activity factor, unrounded */
  tdee: number;
  /** tdee − 500, floored by sex, rounded to the nearest 10 */
  calories: number;
  /** 0.8 g per lb of goal weight, rounded to the nearest 5 */
  proteinG: number;
  /** The "protein day" threshold (a day that reaches it counts): 85% of proteinG, rounded down to 5 */
  proteinDayG: number;
};

const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
};

const DEFICIT_KCAL = 500;
/** The lowest daily calorie target ever set or accepted, by sex. */
export const CALORIE_FLOOR: Record<Sex, number> = { male: 1500, female: 1200 };
const PROTEIN_G_PER_LB_GOAL = 0.8;
const PROTEIN_DAY_SHARE = 0.85;

/** Round half up to a multiple of `step`, tolerant of float noise (1824.9999… is 1825). */
const roundTo = (value: number, step: number): number => Math.round(value / step + 1e-9) * step;

/** Round down to a multiple of `step`, tolerant of float noise (124.99999… is 125). */
const floorTo = (value: number, step: number): number => Math.floor(value / step + 1e-9) * step;

/** The "protein day" threshold for a protein target: 85% of it, rounded down to the nearest 5 g. */
export const proteinDayFor = (proteinG: number): number => floorTo(PROTEIN_DAY_SHARE * proteinG, 5);

/** Whole years between `birthDate` and `asOf`, both YYYY-MM-DD. */
const ageOn = (birthDate: string, asOf: string): number => {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [ay, am, ad] = asOf.split('-').map(Number);
  const hadBirthday = am > bm || (am === bm && ad >= bd);
  return ay - by - (hadBirthday ? 0 : 1);
};

/**
 * Daily targets from the profile: Mifflin–St Jeor BMR × activity factor, a 500 kcal deficit with a
 * floor of 1,500 (male) or 1,200 (female), and protein from the goal weight.
 *
 * @param asOf YYYY-MM-DD the age is counted at; default today in UTC.
 */
export function computeTargets(p: TargetInput, asOf?: string): Targets {
  const age = ageOn(p.birthDate, asOf ?? new Date().toISOString().slice(0, 10));
  const bmr = 10 * p.weightKg + 6.25 * p.heightCm - 5 * age + (p.sex === 'male' ? 5 : -161);
  const tdee = bmr * ACTIVITY_FACTOR[p.activityLevel];
  const calories = roundTo(Math.max(tdee - DEFICIT_KCAL, CALORIE_FLOOR[p.sex]), 10);
  const proteinG = roundTo(PROTEIN_G_PER_LB_GOAL * kgToLb(p.goalWeightKg), 5);
  const proteinDayG = proteinDayFor(proteinG);
  return { bmr, tdee, calories, proteinG, proteinDayG };
}
