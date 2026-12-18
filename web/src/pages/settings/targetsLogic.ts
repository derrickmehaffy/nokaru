/**
 * The targets the app shows, from the profile (app/src/features/settings/appInfo.ts targetSummary
 * and app/src/features/targetsUpdate/model.ts): the shared formula on the starting weight, at the
 * profile's own date, overridden by a target set by hand.
 */
import type { Profile } from '@nokaru/shared/schemas';
import { CALORIE_FLOOR, computeTargets, proteinDayFor, type FormulaBasis } from '@nokaru/shared/targets';
import { localDateOf } from '@nokaru/shared/dates';

export { CALORIE_FLOOR };

export const PROTEIN_MIN_G = 20;
export const PROTEIN_MAX_G = 400;
export const STEP_CAP_DEFAULT = 8000;
export const STEP_CAP_CHOICES = [6000, 7000, 8000, 9000, 10000, 11000, 12000] as const;
export const WATER_MIN_ML = 500;
export const WATER_MAX_ML = 6000;
/** One US fluid ounce in ml (app/src/features/water/units.ts). */
export const ML_PER_OZ = 29.5735;
/** The app's default goal when the profile has none (app/src/features/water/settings.ts). */
export const waterDefaultMl = (units: Profile['units']) => (units === 'metric' ? 1900 : Math.round(64 * ML_PER_OZ * 10) / 10);

export const BASIS_WORD: Record<FormulaBasis, string> = {
  male: 'Male-typical',
  female: 'Female-typical',
  average: 'In between (average)',
};

function asOf(p: Pick<Profile, 'timezone'>): string {
  try {
    return localDateOf(new Date(), p.timezone || 'UTC');
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** Nokaru's own estimate for this profile, at a targets version (the profile's when not given). */
export function estimate(p: Profile, version?: 1 | 2) {
  return computeTargets(
    {
      formulaBasis: p.formulaBasis,
      birthDate: p.birthDate,
      heightCm: p.heightCm,
      weightKg: p.startWeightKg,
      activityLevel: p.activityLevel,
      goalWeightKg: p.goalWeightKg,
      targetsVersion: version ?? (p.targetsVersion === 2 ? 2 : null),
    },
    asOf(p),
  );
}

export interface TargetsNow {
  calories: number;
  caloriesOwn: boolean;
  proteinG: number;
  proteinOwn: boolean;
  proteinDayG: number;
  auto: ReturnType<typeof computeTargets>;
}

/** What applies now: the user's own target where set, else the estimate. */
export function computedTargets(p: Profile): TargetsNow {
  const auto = estimate(p);
  const calories = p.calorieTarget ?? auto.calories;
  const proteinG = p.proteinTargetG ?? auto.proteinG;
  return { calories, caloriesOwn: p.calorieTarget != null, proteinG, proteinOwn: p.proteinTargetG != null, proteinDayG: proteinDayFor(proteinG), auto };
}

/** A17: a typed target rounded to 10 (half up), never under the basis's floor (shared clampManualTarget). */
export function clampCalories(basis: FormulaBasis, requested: number): { target: number; clamped: boolean } {
  const rounded = Math.round(requested / 10 + 1e-9) * 10;
  const floor = CALORIE_FLOOR[basis];
  return { target: Math.max(rounded, floor), clamped: rounded < floor };
}

/** The typed text as whole kcal in the ProfileInput's range, or null (app settings/targets.ts). */
export function parseCalories(text: string): number | null {
  const t = text.replace(/[\s,]/g, '');
  if (!/^\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 6000 ? n : null;
}

export function parseProtein(text: string): number | null {
  const t = text.replace(/[\s,]/g, '').replace(/g$/i, '');
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= PROTEIN_MIN_G && n <= PROTEIN_MAX_G ? n : null;
}

export function parseSteps(text: string): number | null {
  const t = text.replace(/[\s,]/g, '');
  if (!/^\d{1,6}$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 100_000 ? n : null;
}

/**
 * A new formula basis (app/src/features/profile/logic.ts basisChange): a target set by hand under the
 * new basis's floor goes up to it in the same patch, since the server checks the merged profile.
 */
export function basisChange(p: Pick<Profile, 'calorieTarget'>, basis: FormulaBasis): { patch: { formulaBasis: FormulaBasis; calorieTarget?: number }; raisedTo: number | null } {
  const floor = CALORIE_FLOOR[basis];
  const manual = p.calorieTarget;
  if (manual != null && manual < floor) return { patch: { formulaBasis: basis, calorieTarget: floor }, raisedTo: floor };
  return { patch: { formulaBasis: basis }, raisedTo: null };
}
