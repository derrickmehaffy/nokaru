/**
 * "Update my targets?" (targets-v2.md §3, Research #497, PM 2026-12-02): a user on targets version 1
 * sees their current numbers next to version 2's and chooses. Never a silent change.
 *
 * - **Offered only** while the server announces `targetsVersion: true`, the profile is on version 1
 *   (null or 1) and nothing waits to be sent that already carries the version.
 * - **On Today** as one calm banner: the first time, then once more at least 30 days after a
 *   "Not now", and never after a second "Not now". **Settings › Daily targets** keeps an
 *   "Update targets" row for as long as the user is on version 1, so they can opt in any time.
 * - **"Update"** queues ONE offline profile patch (`targetsVersion: 2`, plus `calorieTarget: null`
 *   / `proteinTargetG: null` only for an override the user chose to drop), sent by the usual PUT.
 * - The "Not now" count is this phone's (kv), like every "asked" flag; the server doesn't need it.
 */
import { computeTargets, type Profile } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { saveProfileChange, type SaveResult } from '@/features/settings/targets';
import type { ProfilePatch } from '@/state/profilePatch';

export { ASK_AGAIN_MS, noteNotNow, offerDue, resetTargetsOffer, TARGETS_OFFER_KEY } from './offer';


export interface TargetsUpdate {
  /** What applies now (an override, else version 1's estimate). */
  current: { calories: number; proteinG: number };
  /** Version 2's estimates. */
  next: { calories: number; proteinG: number };
  /** The user's own targets, when set: kept unless they choose to drop them. */
  calorieOverride: number | null;
  proteinOverride: number | null;
}

type ProfileLike = Pick<Profile, 'birthDate' | 'heightCm' | 'startWeightKg' | 'goalWeightKg' | 'activityLevel' | 'calorieTarget' | 'proteinTargetG'> & {
  formulaBasis?: Profile['formulaBasis'];
  sex?: Profile['sex'];
  targetsVersion?: 1 | 2 | null;
};

/** The comparison for a version-1 profile, or null (already on 2, no basis, or not computable). */
export function targetsUpdateFor(p: ProfileLike | null, asOf: string): TargetsUpdate | null {
  if (!p || p.targetsVersion === 2) return null;
  const basis = p.formulaBasis ?? p.sex;
  if (!basis) return null;
  try {
    const input = { formulaBasis: basis, birthDate: p.birthDate, heightCm: p.heightCm, weightKg: p.startWeightKg, activityLevel: p.activityLevel, goalWeightKg: p.goalWeightKg };
    const v1 = computeTargets({ ...input, targetsVersion: 1 }, asOf);
    const v2 = computeTargets({ ...input, targetsVersion: 2 }, asOf);
    const calorieOverride = typeof p.calorieTarget === 'number' ? p.calorieTarget : null;
    const proteinOverride = typeof p.proteinTargetG === 'number' ? p.proteinTargetG : null;
    return {
      current: { calories: calorieOverride ?? v1.calories, proteinG: proteinOverride ?? v1.proteinG },
      next: { calories: v2.calories, proteinG: v2.proteinG },
      calorieOverride,
      proteinOverride,
    };
  } catch {
    return null;
  }
}

/** The one patch "Update" queues (targets-v2.md §3). */
export function updatePatch(choice: { dropCalorieOverride: boolean; dropProteinOverride: boolean }): ProfilePatch {
  return {
    targetsVersion: 2,
    ...(choice.dropCalorieOverride ? { calorieTarget: null } : {}),
    ...(choice.dropProteinOverride ? { proteinTargetG: null } : {}),
  };
}

/** "Update": one offline profile patch, shown at once, sent now when online, else by the next sync. */
export function acceptTargetsUpdate(db: Db | null, choice: { dropCalorieOverride: boolean; dropProteinOverride: boolean }): Promise<SaveResult> {
  return saveProfileChange(db, updatePatch(choice));
}
