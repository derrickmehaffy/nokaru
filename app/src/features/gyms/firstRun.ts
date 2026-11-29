/**
 * The first-run "Where do you train?" step (brief §1.1, plan J1): asked once per account,
 * after a readiness check that ends with the plan open. Device-only (brief §7): a kv-store
 * flag, never a gym field, never an outbox op. Cleared with the account's other gym state
 * (features/gym/accountState.ts), so another account on this phone is asked again.
 */
import Storage from 'expo-sqlite/kv-store';

import type { Db } from '@/data/db';
import { listGyms } from './data';

export const FIRST_GYM_ASKED_KEY = 'gym.firstGymAsked';

export function firstGymAsked(): boolean {
  try {
    return Storage.getItemSync(FIRST_GYM_ASKED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markFirstGymAsked(): void {
  try {
    Storage.setItemSync(FIRST_GYM_ASKED_KEY, '1');
  } catch {
    // A storage failure only means the step may be offered again; Skip still creates nothing.
  }
}

/**
 * Whether to offer the step now: not asked before, and the account has no live gym (one
 * added in Settings, or pulled from another device, already answers the question).
 */
export function shouldAskFirstGym(db: Db): boolean {
  if (firstGymAsked()) return false;
  return listGyms(db).length === 0;
}
