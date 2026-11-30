/**
 * The first-run "Where do you train?" step (brief §1.1, plan J1). Device-only (brief §7): one
 * kv-store value, never a gym field, never an outbox op, cleared with the account's other gym
 * state (features/gym/accountState.ts), so another account on this phone is asked again.
 *
 * The ask is pending, not one-shot:
 *  - a readiness check that ends with the plan open marks it `'pending'` (when it was never set),
 *    unless the gyms are already pulled and one is here: then it is answered at once;
 *  - the step shows only while it is pending, the device has completed a gyms pull, and the
 *    account has no live gym. Before the first pull (a new device, a reinstall, an offline
 *    sign-in) an existing account only looks gymless, and Continue would add a duplicate
 *    default; so it waits;
 *  - the first gyms pull settles it (the gyms first-pull hook, ./syncHooks): a pull that brings
 *    a gym answers the question, the value becomes `'1'` and the step never shows, even if every
 *    gym is deleted before the gate next checks (QA nit on #79: it used to be settled lazily at
 *    the gate);
 *  - Skip and Continue set `'1'`. Leaving the step any other way (a restart) keeps it pending,
 *    so it shows again next time.
 */
import Storage from 'expo-sqlite/kv-store';

import type { Db } from '@/data/db';
import { hasPulled } from '@/data/syncMarks';
import { listGyms } from './data';

export const FIRST_GYM_ASKED_KEY = 'gym.firstGymAsked';

export type FirstGymState = 'unset' | 'pending' | 'done';

export function firstGymState(): FirstGymState {
  try {
    const v = Storage.getItemSync(FIRST_GYM_ASKED_KEY);
    if (v === 'pending') return 'pending';
    return v ? 'done' : 'unset';
  } catch {
    return 'unset';
  }
}

function write(v: string): void {
  try {
    Storage.setItemSync(FIRST_GYM_ASKED_KEY, v);
  } catch {
    // A storage failure only means the step may be offered again; Skip still creates nothing.
  }
}

/** The account has a live gym and the device has pulled its gyms: the question is answered. */
const answeredByGyms = (db: Db) => hasPulled(db, 'gyms') && listGyms(db).length > 0;

/** After a readiness check that opens the plan: ask once the gyms are known (never re-arms an answer). */
export function markFirstGymPending(db: Db): void {
  if (firstGymState() !== 'unset') return;
  write(answeredByGyms(db) ? '1' : 'pending');
}

/** Skip, Continue, or a pull that brought a gym: never ask again on this account. */
export function markFirstGymAsked(): void {
  write('1');
}

/**
 * The gyms first-pull step (registered in ./syncHooks; runs in the pull's last transaction): a
 * pending ask whose first pull brought a live gym is answered. Enqueues nothing (device-only).
 */
export function settleFirstGymAfterPull(tx: Db): void {
  if (firstGymState() === 'pending' && listGyms(tx).length > 0) markFirstGymAsked();
}

/** Whether to show the step now: pending, gyms pulled, and no live gym. Reads only. */
export function shouldAskFirstGym(db: Db): boolean {
  if (firstGymState() !== 'pending') return false;
  if (!hasPulled(db, 'gyms')) return false;
  return listGyms(db).length === 0;
}
