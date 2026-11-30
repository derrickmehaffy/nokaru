/**
 * The check-in's side of the offline profile patch (state/profilePatch.ts, follow-up 3).
 *
 * Decision: an accepted offer QUEUES and records the answer after a later flush. Accept queues the
 * profile change together with its answer (one kv write) and, when the device is online, sends it
 * at once; a pass of sync sends it otherwise (registered in data/useSyncTriggers.ts, before the
 * outbox). The answer is written to the week's row only when the PUT is acknowledged, so "nothing
 * recorded until saved" holds and a kill at any point leaves both or neither once sync has run.
 *
 * Developer options' sample weeks: a change is queued (so the pending state can be seen) but never
 * sent while the sample is here, and "Remove sample weeks" discards it (devSeed.ts): the sample's
 * profile never reaches the server.
 */
import { apiFetch } from '@/api/client';
import { handleForbidden } from '@/auth/state';
import type { Db } from '@/data/db';
import { runGuarded, type Api } from '@/data/sync';
import { useNetwork } from '@/state/network';
import {
  flushProfilePatchDetailed,
  queueProfilePatch,
  type PendingCheckIn,
  type ProfileFlushDetail,
  type ProfilePatch,
  useProfilePatch,
} from '@/state/profilePatch';
import { recordPendingCheckIns } from './complete';
import { sampleWeeksHere } from './devSample';

/**
 * Sends the pending patch with `api` (already guarded by the caller's sync run) and records the
 * answers that waited for it. Held while the dev sample is here.
 */
export function flushProfileChanges(db: Db | null, api: Api, onForbidden?: () => void): Promise<ProfileFlushDetail> {
  if (sampleWeeksHere()) return Promise.resolve({ result: 'offline' });
  return flushProfilePatchDetailed(api, {
    onForbidden,
    ...(db ? { onSent: (sent) => recordPendingCheckIns(db, sent.checkIns) } : {}),
  });
}

/** `flushProfileChanges` now, as a guarded sync run (it stops with sync on sign-out or a wipe). */
export async function flushProfileNow(db: Db | null, api: Api = apiFetch): Promise<ProfileFlushDetail> {
  return (await runGuarded(api, (guarded) => flushProfileChanges(db, guarded, () => handleForbidden()))) ?? { result: 'offline' };
}

/**
 * Queues a check-in's profile change with its answer, then tries to send it.
 * - 'sent': saved, and the answer recorded;
 * - 'pending': kept on the device (offline, the server unreachable, the sample here): the answer is
 *   recorded when it is sent;
 * - 'invalid': refused (400): nothing recorded, the patch discarded, the local profile restored;
 * - 'failed': it couldn't even be stored: nothing changed.
 */
export async function queueProfileChange(
  db: Db,
  change: ProfilePatch,
  checkIn: PendingCheckIn,
  api: Api = apiFetch,
): Promise<'sent' | 'pending' | 'invalid' | 'failed'> {
  try {
    queueProfilePatch(change, { checkIn });
  } catch (e) {
    console.warn('checkin: could not store the profile change', e);
    return 'failed';
  }
  if (useNetwork.getState().online === false) return 'pending';
  try {
    const r = await flushProfileNow(db, api);
    if (r.result === 'sent' && !stillWaiting(checkIn)) return 'sent';
    return r.result === 'invalid' ? 'invalid' : 'pending';
  } catch (e) {
    console.warn('checkin: the profile change is kept for the next sync', e);
    return 'pending';
  }
}

/** Whether this answer still waits (a flush that was already on the wire didn't carry it). */
function stillWaiting(c: PendingCheckIn): boolean {
  const same = (w: PendingCheckIn) => w.weekOf === c.weekOf && w.card === c.card && JSON.stringify(w.answer) === JSON.stringify(c.answer);
  return useProfilePatch.getState().record?.checkIns.some(same) ?? false;
}
