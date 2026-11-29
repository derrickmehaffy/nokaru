/**
 * The check-in's one profile write: an accepted offer (the slow offer's −150 kcal or +3,000
 * steps, the fast-loss +200, and its Undo). PM ruling (K5): it uses the existing ONLINE
 * `PUT /api/me/profile`; offline or on any failure nothing changes and the caller keeps the offer
 * open. K6 (PR 17) swaps this for the offline profile patch (`queueProfilePatch`): that is the
 * only line to change.
 *
 * "Only the changed fields": the server's PUT takes the whole ProfileInput and sets a field that
 * is left out to null (server/src/api/me/controllers/me.ts; favoriteRecipes to []), so the body is
 * the cached profile with only the changed fields replaced. medicationMode and its start date are
 * left out, which the server keeps as they are.
 */
import { Profile, ProfileInput } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';

import { ApiError, apiFetch } from '@/api/client';
import { setProfile, useProfile } from '@/state/profile';
import { useNetwork } from '@/state/network';
import { DEV_SAMPLE_KEY } from './flags';

/** A dev build with "Seed sample weeks" on: the cached profile is the sample's, never sent. */
function sampleWeeksHere(): boolean {
  if (!__DEV__) return false;
  try {
    return Storage.getItemSync(DEV_SAMPLE_KEY) !== null;
  } catch {
    return false;
  }
}

/** What an offer may change. */
export type ProfileChange = Partial<Pick<Profile, 'calorieTarget' | 'stepsTarget'>>;

/** The full PUT body: the cached profile's writable fields with `change` applied. */
export function profileInputWith(p: Profile, change: ProfileChange): ProfileInput | null {
  const parsed = ProfileInput.safeParse({
    heightCm: p.heightCm,
    birthDate: p.birthDate,
    activityLevel: p.activityLevel,
    goalWeightKg: p.goalWeightKg,
    startWeightKg: p.startWeightKg,
    startDate: p.startDate,
    calorieTarget: p.calorieTarget,
    proteinTargetG: p.proteinTargetG,
    stepsTarget: p.stepsTarget,
    units: p.units,
    timezone: p.timezone,
    theme: p.theme,
    favoriteRecipes: p.favoriteRecipes ?? [],
    formulaBasis: p.formulaBasis ?? p.sex,
    ...change,
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Applies `change` to the profile on the server and, once it answers, to the cached profile.
 * Resolves true when saved; false when offline, invalid or refused (nothing changed). Never throws.
 */
export async function writeProfileChange(change: ProfileChange): Promise<boolean> {
  const p = useProfile.getState().profile;
  if (!p || useNetwork.getState().online === false || sampleWeeksHere()) return false;
  const data = profileInputWith(p, change);
  if (!data) return false;
  try {
    const saved = await apiFetch('/api/me/profile', { method: 'PUT', body: JSON.stringify({ data }), schema: Profile });
    setProfile(saved);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'invalid' && e.status != null && e.status >= 200 && e.status < 300) {
      // Saved, but the answer has a shape we didn't expect: keep the change locally
      setProfile({ ...p, ...change });
      return true;
    }
    console.warn('checkin: the profile change was not saved', e);
    return false;
  }
}
