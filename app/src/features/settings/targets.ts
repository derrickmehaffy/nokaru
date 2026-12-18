/**
 * Settings › Daily targets: a manual calorie target (K6, A17). The typed number goes through the
 * shared `clampManualTarget` (rounded to 10, never under the formula basis's floor) and is saved
 * through the offline profile patch: it shows at once, and is sent now when online or by the next
 * sync otherwise. `null` goes back to the computed target. Protein (1.8) is the same, without a
 * floor: a whole number of grams in the profile's range.
 */
import { clampManualTarget, type FormulaBasis } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { flushProfileNow } from '@/features/checkin/profileSync';
import { useNetwork } from '@/state/network';
import { errorKind } from '@/features/meal/logSafe';
import { queueProfilePatch, type ProfilePatch } from '@/state/profilePatch';

export interface CalorieSave {
  /** What was saved: the clamped target, or null for the computed one. */
  target: number | null;
  /** The floor applied (`target.clamped`). */
  clamped: boolean;
  /** 'sent', 'pending' (kept on the phone), 'invalid' (refused: nothing saved) or 'failed' (not stored). */
  result: SaveResult;
}

/** The typed text as a whole number of kcal in the ProfileInput's range, or null. */
export function parseCalories(text: string): number | null {
  const t = text.replace(/[\s,]/g, '');
  if (!/^\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 6000 ? n : null;
}

export type SaveResult = 'sent' | 'pending' | 'invalid' | 'failed';

/** Queues a profile change (shown at once) and sends it now when online; otherwise sync sends it. */
export async function saveProfileChange(db: Db | null, patch: ProfilePatch): Promise<SaveResult> {
  try {
    queueProfilePatch(patch);
  } catch (e) {
    console.warn('settings: could not store the profile change', errorKind(e));
    return 'failed';
  }
  if (useNetwork.getState().online === false) return 'pending';
  try {
    const r = await flushProfileNow(db);
    return r.result === 'sent' ? 'sent' : r.result === 'invalid' ? 'invalid' : 'pending';
  } catch (e) {
    console.warn('settings: the profile change is kept for the next sync', errorKind(e));
    return 'pending';
  }
}

export async function saveCalorieTarget(db: Db | null, requested: number | null, basis: FormulaBasis): Promise<CalorieSave> {
  const { target, clamped } = requested === null ? { target: null, clamped: false } : clampManualTarget({ formulaBasis: basis, requested });
  return { target, clamped, result: await saveProfileChange(db, { calorieTarget: target }) };
}

/** The profile's protein target range (shared ProfileInput `proteinTargetG`). */
export const PROTEIN_MIN_G = 20;
export const PROTEIN_MAX_G = 400;

/** The typed text as whole grams in the ProfileInput's range, or null. */
export function parseProtein(text: string): number | null {
  const t = text.replace(/[\s,]/g, '').replace(/g$/i, '');
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= PROTEIN_MIN_G && n <= PROTEIN_MAX_G ? n : null;
}

/** Saves a manual protein target (grams), or `null` for the computed one, like the calorie target. */
export function saveProteinTarget(db: Db | null, requested: number | null): Promise<SaveResult> {
  return saveProfileChange(db, { proteinTargetG: requested });
}
