/**
 * Settings › Daily targets: a manual calorie target (K6, A17). The typed number goes through the
 * shared `clampManualTarget` (rounded to 10, never under the formula basis's floor) and is saved
 * through the offline profile patch: it shows at once, and is sent now when online or by the next
 * sync otherwise. `null` goes back to the computed target.
 */
import { clampManualTarget, type FormulaBasis } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { flushProfileNow } from '@/features/checkin/profileSync';
import { useNetwork } from '@/state/network';
import { queueProfilePatch } from '@/state/profilePatch';

export interface CalorieSave {
  /** What was saved: the clamped target, or null for the computed one. */
  target: number | null;
  /** The floor applied (`target.clamped`). */
  clamped: boolean;
  /** 'sent', 'pending' (kept on the phone), 'invalid' (refused: nothing saved) or 'failed' (not stored). */
  result: 'sent' | 'pending' | 'invalid' | 'failed';
}

/** The typed text as a whole number of kcal in the ProfileInput's range, or null. */
export function parseCalories(text: string): number | null {
  const t = text.replace(/[\s,]/g, '');
  if (!/^\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 6000 ? n : null;
}

export async function saveCalorieTarget(db: Db | null, requested: number | null, basis: FormulaBasis): Promise<CalorieSave> {
  const { target, clamped } = requested === null ? { target: null, clamped: false } : clampManualTarget({ formulaBasis: basis, requested });
  try {
    queueProfilePatch({ calorieTarget: target });
  } catch (e) {
    console.warn('settings: could not store the calorie target', e);
    return { target, clamped, result: 'failed' };
  }
  if (useNetwork.getState().online === false) return { target, clamped, result: 'pending' };
  try {
    const r = await flushProfileNow(db);
    return { target, clamped, result: r.result === 'sent' ? 'sent' : r.result === 'invalid' ? 'invalid' : 'pending' };
  } catch (e) {
    console.warn('settings: the calorie target is kept for the next sync', e);
    return { target, clamped, result: 'pending' };
  }
}
