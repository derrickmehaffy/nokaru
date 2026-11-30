/**
 * Whether Developer options' "Seed sample weeks" data is on this device (devSeed.ts), read
 * without importing the seed itself (so release bundles never contain it). Outside __DEV__ the
 * answer is always no.
 *
 * While the sample is here:
 * - a profile change is queued but never sent (profileSync.ts), and Remove discards it: the sample
 *   profile never reaches the server;
 * - check-in answers are local only (complete.ts): no outbox op, and each row's clientId is noted
 *   in the seed record so "Remove sample weeks" deletes it.
 */
import Storage from 'expo-sqlite/kv-store';

import { DEV_SAMPLE_KEY } from './flags';

export function sampleWeeksHere(): boolean {
  if (!__DEV__) return false;
  try {
    return Storage.getItemSync(DEV_SAMPLE_KEY) !== null;
  } catch {
    return false;
  }
}

/** Notes a check_ins row written while the sample is here (devSeed's record, `rows.checkIns`). */
export function noteSampleCheckIn(clientId: string): void {
  if (!sampleWeeksHere()) return;
  try {
    const rec = JSON.parse(Storage.getItemSync(DEV_SAMPLE_KEY) ?? '{}') as { rows?: { checkIns?: string[] } };
    rec.rows ??= {};
    const ids = (rec.rows.checkIns ??= []);
    if (!ids.includes(clientId)) ids.push(clientId);
    Storage.setItemSync(DEV_SAMPLE_KEY, JSON.stringify(rec));
  } catch (e) {
    console.warn('checkin: could not note a sample check-in', e);
  }
}
