import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { computeTargets, localDateOf, proteinDayFor, type ActivityLevel } from '@nokaru/shared';

import { basisOfProfile } from '../../setup/formulaBasis';
import { groupThousands } from '../../setup/targets';

/** "1.0.0 (12)" from the installed APK; the app.config version when native info is missing. */
export function appVersionLabel(
  app: { nativeApplicationVersion: string | null; nativeBuildVersion: string | null } = Application,
): string {
  const name = app.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'unknown';
  return app.nativeBuildVersion ? `${name} (${app.nativeBuildVersion})` : name;
}

/** The build's commit (EXPO_PUBLIC_GIT_SHA, shortened), or "dev". */
export function buildCommit(sha: string | undefined = process.env.EXPO_PUBLIC_GIT_SHA): string {
  const s = sha?.trim();
  return s ? s.slice(0, 7) : 'dev';
}

export interface TargetSummary {
  calories: string;
  caloriesSource: 'auto' | 'override';
  protein: string;
  proteinSource: 'auto' | 'override';
  proteinDay: string;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * Current daily targets from the /api/me profile: an override when set, else
 * the computed value. Null when the profile lacks what the formula needs.
 */
export function targetSummary(profile: Record<string, unknown> | null | undefined, at: Date = new Date()): TargetSummary | null {
  if (!profile) return null;
  // formulaBasis (server PR #35), or the deprecated `sex` from an older server.
  const formulaBasis = basisOfProfile(profile);
  const heightCm = num(profile.heightCm);
  const weightKg = num(profile.startWeightKg);
  const goalWeightKg = num(profile.goalWeightKg);
  const birthDate = str(profile.birthDate);
  if (!formulaBasis || heightCm == null || weightKg == null || goalWeightKg == null || !birthDate) return null;
  let asOf: string;
  try {
    asOf = localDateOf(at, str(profile.timezone) ?? 'UTC');
  } catch {
    asOf = at.toISOString().slice(0, 10);
  }
  // The starting target's factor is fixed by the targets version, whatever the usual-day answer
  const activityLevel = (str(profile.activityLevel) ?? 'sedentary') as ActivityLevel;
  const targetsVersion = profile.targetsVersion === 2 ? 2 : null;
  const computed = computeTargets({ formulaBasis, birthDate, heightCm, weightKg, activityLevel, goalWeightKg, targetsVersion }, asOf);
  const calOverride = num(profile.calorieTarget);
  const proteinOverride = num(profile.proteinTargetG);
  return {
    calories: groupThousands(calOverride ?? computed.calories),
    caloriesSource: calOverride != null ? 'override' : 'auto',
    protein: `${proteinOverride ?? computed.proteinG} g`,
    proteinSource: proteinOverride != null ? 'override' : 'auto',
    // From the protein target shown, as the check-in counts protein days (proteinDayFor(target))
    proteinDay: `${proteinDayFor(proteinOverride ?? computed.proteinG)} g`,
  };
}
