/**
 * The calorie formula's basis (owner decision, final): `formulaBasis` is 'male',
 * 'female' or 'average'. It is the basis of the Mifflin–St Jeor constant and the
 * calorie floor, never an identity: the UI never shows it as one and never says "sex".
 *
 * Contract: server PR #35 (docs/contracts/profile.md on server/formula-basis).
 * TODO(#35): once server PR #35 is merged, main's @nokaru/shared has `formulaBasis`,
 * `FormulaBasis`, `BMR_CONSTANT`, `CALORIE_FLOOR.average` and a ×1.2-only
 * `computeTargets`. Then delete this adapter's mirror: import those, validate with the
 * shared ProfileInput directly and stop sending the deprecated `sex` alias.
 *
 * Until then main's shared ProfileInput only has `sex: 'male' | 'female'`, so this
 * module is the ONE place that bridges the two:
 *  - validation runs main's ProfileInput with a stand-in `sex`;
 *  - the wire payload carries `formulaBasis`, plus `sex` for 'male' / 'female' (the
 *    server accepts both for one release; 'average' goes only as formulaBasis);
 *  - the targets preview mirrors PR #35's constants (midpoint −78, floor 1,350) and
 *    its ×1.2-always rule. The server computes the real targets anyway.
 */
import { computeTargets, Profile, type Targets } from '@nokaru/shared';

export type FormulaBasis = 'male' | 'female' | 'average';
export const FORMULA_BASES: readonly FormulaBasis[] = ['male', 'female', 'average'];

export const isFormulaBasis = (v: unknown): v is FormulaBasis =>
  typeof v === 'string' && (FORMULA_BASES as readonly string[]).includes(v);

/** UI copy (owner decision; verbatim). */
export const FORMULA_BASIS_COPY = {
  label: 'Body basis for the calorie formula',
  short: 'Formula basis',
  notSure: 'Not sure?',
  help:
    "Pick what best fits your body right now. If you've been on hormone therapy for about a year or more, the option that matches your current hormones is usually closer. This only sets the starting estimate. From week 4, Nokaru adjusts it to your real results.",
  choices: {
    male: 'Male-typical',
    female: 'Female-typical',
    average: 'In between (average)',
  } satisfies Record<FormulaBasis, string>,
} as const;

/** Mirrors PR #35's targets.ts: the Mifflin–St Jeor constant per basis. */
export const BMR_CONSTANT: Record<FormulaBasis, number> = { male: 5, female: -161, average: -78 };
/** Mirrors PR #35's targets.ts: the calorie floor per basis. */
export const CALORIE_FLOOR: Record<FormulaBasis, number> = { male: 1500, female: 1200, average: 1350 };
/** The starting target always uses ×1.2, whatever "your usual day" says (spec §10). */
export const STARTING_ACTIVITY_FACTOR = 1.2;
const DEFICIT_KCAL = 500;

const roundTo = (value: number, step: number): number => Math.round(value / step + 1e-9) * step;

export interface PreviewInput {
  formulaBasis: FormulaBasis;
  /** YYYY-MM-DD */
  birthDate: string;
  heightCm: number;
  weightKg: number;
  goalWeightKg: number;
}

/**
 * The starting targets, as PR #35's computeTargets gives them: BMR × 1.2 (always),
 * a 500 kcal deficit with the basis's floor, protein from the goal weight.
 * Male and female go through main's shared computeTargets with the sedentary
 * factor (×1.2), so they are exactly what the shared code computes. 'average' takes
 * the same BMR with the midpoint constant (the only term that depends on the basis).
 */
export function previewTargets(p: PreviewInput, asOf: string): Targets & { floored: boolean } {
  const shared = computeTargets(
    {
      sex: 'male',
      birthDate: p.birthDate,
      heightCm: p.heightCm,
      weightKg: p.weightKg,
      activityLevel: 'sedentary',
      goalWeightKg: p.goalWeightKg,
    },
    asOf,
  );
  const bmr = shared.bmr - BMR_CONSTANT.male + BMR_CONSTANT[p.formulaBasis];
  const tdee = bmr * STARTING_ACTIVITY_FACTOR;
  const floor = CALORIE_FLOOR[p.formulaBasis];
  const calories = roundTo(Math.max(tdee - DEFICIT_KCAL, floor), 10);
  return { ...shared, bmr, tdee, calories, floored: tdee - DEFICIT_KCAL < floor };
}

/**
 * A stand-in `sex` so main's shared ProfileInput (which requires it) can validate the
 * rest of the profile. 'average' validates as 'female': the lowest floor, so it never
 * refuses a value PR #35 would accept. Never sent for 'average'.
 */
export function validationSex(basis: FormulaBasis): 'male' | 'female' {
  return basis === 'male' ? 'male' : 'female';
}

/** The profile body sent to PUT /api/me/profile: `formulaBasis`, plus the `sex` alias where it exists. */
export function toWireProfile<T extends Record<string, unknown>>(
  validated: T,
  basis: FormulaBasis,
): Omit<T, 'sex'> & { formulaBasis: FormulaBasis; sex?: 'male' | 'female' } {
  const { sex: _drop, ...rest } = validated;
  void _drop;
  return basis === 'average' ? { ...rest, formulaBasis: basis } : { ...rest, formulaBasis: basis, sex: basis };
}

/** The basis stored on a profile answer: `formulaBasis`, or the deprecated `sex` (older servers). */
export function basisOfProfile(profile: Record<string, unknown>): FormulaBasis | null {
  if (isFormulaBasis(profile.formulaBasis)) return profile.formulaBasis;
  if (isFormulaBasis(profile.sex)) return profile.sex;
  return null;
}

/**
 * The cached profile: main's shared Profile plus the basis. Read the basis with
 * basisOfProfile(), never from `sex` (for 'average' it holds the validation stand-in).
 * TODO(#35): drop this once the shared Profile has formulaBasis.
 */
export type AppProfile = Profile & { formulaBasis?: FormulaBasis };

/**
 * Parses a server profile (PR #35's `formulaBasis` with its `sex` mirror, or an older
 * server's `sex`) with main's shared Profile schema, through the stand-in `sex`.
 * Null when it has no basis or fails the schema.
 */
export function parseProfile(raw: unknown): AppProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const basis = basisOfProfile(raw as Record<string, unknown>);
  if (!basis) return null;
  const parsed = Profile.safeParse({ ...(raw as Record<string, unknown>), sex: validationSex(basis) });
  return parsed.success ? { ...parsed.data, formulaBasis: basis } : null;
}
