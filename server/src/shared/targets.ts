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
/**
 * Which starting-targets formula applies (targets-v2.md): 1 is ×1.2 with 0.8 g protein per lb of
 * goal weight, 2 is ×1.4 with 2.0 g per kg of goal weight. Stored on the profile as
 * `targetsVersion`; null or absent is 1, so an existing user keeps their numbers until they accept.
 */
export type TargetsVersion = 1 | 2;
/** maintenance.md §1 (#958): the user's goal. Absent or null reads as `'lose'`. */
export const GOALS = ['lose', 'maintain'] as const;
export type Goal = (typeof GOALS)[number];
export const goalOf = (p: { goal?: Goal | null }): Goal => (p.goal === 'maintain' ? 'maintain' : 'lose');

type TargetFields = {
  /** YYYY-MM-DD */
  birthDate: string;
  heightCm: number;
  weightKg: number;
  activityLevel: ActivityLevel;
  goalWeightKg: number;
  /** The formula version (targets-v2.md). Absent or null: version 1. */
  targetsVersion?: TargetsVersion | null;
  /** maintenance.md §2: `'maintain'` drops the deficit. Absent or null: `'lose'`, as before. */
  goal?: Goal | null;
};

/** The profile fields the targets use. `sex` is the deprecated name of `formulaBasis` (one release). */
export type TargetInput = TargetFields & ({ formulaBasis: FormulaBasis; sex?: never } | { sex: FormulaBasis; formulaBasis?: never });

export type Targets = {
  /** Mifflin–St Jeor, unrounded */
  bmr: number;
  /** bmr × the version's activity factor (1.2 or 1.4), unrounded */
  tdee: number;
  /** tdee − 500 (no deficit with `goal: 'maintain'`), floored by formula basis, rounded to the nearest 10 */
  calories: number;
  /** Version 1: 0.8 g per lb of goal weight. Version 2: 2.0 g per kg of goal weight. Rounded to 5 */
  proteinG: number;
  /** The "protein day" threshold (a day that reaches it counts): 85% of proteinG, rounded down to 5 */
  proteinDayG: number;
};

/**
 * The activity factor by formula version (targets-v2.md): a fixed constant, whatever the activity
 * answer. `activityLevel` is stored as context only ("your usual day"); the week-4 adaptive target
 * corrects the estimate. Don't wire the activity answer back in here.
 */
export const ACTIVITY_FACTOR: Readonly<Record<TargetsVersion, number>> = { 1: 1.2, 2: 1.4 };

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
/** Version 1's protein: grams per lb of goal weight. */
const PROTEIN_G_PER_LB_GOAL = 0.8;
/** Version 2's protein: grams per kg of goal weight. */
const PROTEIN_G_PER_KG_GOAL = 2.0;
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

/** The formula version of a target input or profile: 2 only when it says 2, else 1. */
export const targetsVersionOf = (p: { targetsVersion?: TargetsVersion | null }): TargetsVersion => (p.targetsVersion === 2 ? 2 : 1);

/**
 * Daily targets from the profile: Mifflin–St Jeor BMR × the version's factor (1.2 or 1.4), a
 * 500 kcal deficit with the formula basis's floor (1,500 male, 1,200 female, 1,350 average), and
 * protein from the goal weight (targets-v2.md).
 *
 * @param asOf YYYY-MM-DD the age is counted at; default today in UTC.
 */
export function computeTargets(p: TargetInput, asOf?: string): Targets {
  const age = ageOn(p.birthDate, asOf ?? new Date().toISOString().slice(0, 10));
  const basis = formulaBasisOf(p);
  const bmr = 10 * p.weightKg + 6.25 * p.heightCm - 5 * age + BMR_CONSTANT[basis];
  const version = targetsVersionOf(p);
  // The starting target ignores the activity answer (see ACTIVITY_FACTOR)
  const tdee = bmr * (version === 2 ? ACTIVITY_FACTOR[2] : ACTIVITY_FACTOR[1]);
  // maintenance.md §2: no deficit in maintain; the floor always holds
  const deficit = goalOf(p) === 'maintain' ? 0 : DEFICIT_KCAL;
  const calories = roundTo(Math.max(tdee - deficit, CALORIE_FLOOR[basis]), 10);
  const proteinG = version === 2 ? roundTo(PROTEIN_G_PER_KG_GOAL * p.goalWeightKg, 5) : roundTo(PROTEIN_G_PER_LB_GOAL * kgToLb(p.goalWeightKg), 5);
  const proteinDayG = proteinDayFor(proteinG);
  return { bmr, tdee, calories, proteinG, proteinDayG };
}
