import { kgToLb } from './units';

/**
 * The basis of the calorie formula: which Mifflin–St Jeor constant (and which floor) applies.
 * A formula basis, not an identity: `average` is the midpoint for anyone the male/female constants
 * don't fit. Stored as the profile's `formulaBasis`; never sent to a model.
 */
export type FormulaBasis = 'male' | 'female' | 'average';
/** @deprecated The old name of {@link FormulaBasis}, kept for one release. */
export type Sex = FormulaBasis;
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active';

type TargetFields = {
  /** YYYY-MM-DD */
  birthDate: string;
  heightCm: number;
  weightKg: number;
  activityLevel: ActivityLevel;
  goalWeightKg: number;
};

/** The profile fields the targets use. `sex` is the deprecated name of `formulaBasis` (one release). */
export type TargetInput = TargetFields & ({ formulaBasis: FormulaBasis; sex?: never } | { sex: FormulaBasis; formulaBasis?: never });

export type Targets = {
  /** Mifflin–St Jeor, unrounded */
  bmr: number;
  /** bmr × activity factor, unrounded */
  tdee: number;
  /** tdee − 500, floored by formula basis, rounded to the nearest 10 */
  calories: number;
  /** 0.8 g per lb of goal weight, rounded to the nearest 5 */
  proteinG: number;
  /** The "protein day" threshold (a day that reaches it counts): 85% of proteinG, rounded down to 5 */
  proteinDayG: number;
};

/**
 * The starting target always uses the sedentary factor, whatever the activity answer (spec §10):
 * it's conservative, and the week-4 adaptive target corrects it. `activityLevel` is stored as
 * context only ("your usual day"). Don't wire the activity answer back in here.
 */
export const STARTING_ACTIVITY_FACTOR = 1.2;

/**
 * The Mifflin–St Jeor constant per formula basis. `average` is the midpoint of the male (+5) and
 * female (−161) constants, (5 + −161) / 2 = −78 (docs/research/library/20-inclusive-energy.md).
 */
export const BMR_CONSTANT: Record<FormulaBasis, number> = { male: 5, female: -161, average: -78 };

const DEFICIT_KCAL = 500;
/**
 * The lowest daily calorie target ever set or accepted, by formula basis. `average` is the
 * midpoint of the other two (20-inclusive-energy.md).
 */
export const CALORIE_FLOOR: Record<FormulaBasis, number> = { male: 1500, female: 1200, average: 1350 };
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

/** The formula basis of a target input (`formulaBasis`, or the deprecated `sex`). */
export const formulaBasisOf = (p: { formulaBasis?: FormulaBasis; sex?: FormulaBasis }): FormulaBasis =>
  (p.formulaBasis ?? p.sex) as FormulaBasis;

/**
 * Daily targets from the profile: Mifflin–St Jeor BMR × 1.2 (always, spec §10), a 500 kcal
 * deficit with the formula basis's floor (1,500 male, 1,200 female, 1,350 average), and protein
 * from the goal weight.
 *
 * @param asOf YYYY-MM-DD the age is counted at; default today in UTC.
 */
export function computeTargets(p: TargetInput, asOf?: string): Targets {
  const age = ageOn(p.birthDate, asOf ?? new Date().toISOString().slice(0, 10));
  const basis = formulaBasisOf(p);
  const bmr = 10 * p.weightKg + 6.25 * p.heightCm - 5 * age + BMR_CONSTANT[basis];
  // Spec §10: the starting target ignores the activity answer (see STARTING_ACTIVITY_FACTOR)
  const tdee = bmr * STARTING_ACTIVITY_FACTOR;
  const calories = roundTo(Math.max(tdee - DEFICIT_KCAL, CALORIE_FLOOR[basis]), 10);
  const proteinG = roundTo(PROTEIN_G_PER_LB_GOAL * kgToLb(p.goalWeightKg), 5);
  const proteinDayG = proteinDayFor(proteinG);
  return { bmr, tdee, calories, proteinG, proteinDayG };
}
