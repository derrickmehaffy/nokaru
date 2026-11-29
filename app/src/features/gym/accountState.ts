/**
 * Gym state kept in kv storage that belongs to the signed-in account: the readiness
 * result (health-related), the in-progress draft and the stop-signs flag. Cleared with
 * the local tables whenever another account's data is wiped (auth/accountGuard.ts,
 * features/settings/serverSwitch.ts), after the tables. Device-level keys (the notification permission
 * ask, the scheduled rest notification id) are not account data and stay.
 */
import Storage from 'expo-sqlite/kv-store';

import { notifySessionsChanged } from './data';
import { clearDraft } from './draft';
import { setReadiness, STOP_SIGNS_SEEN_KEY } from './readiness';

export function clearGymAccountState(): void {
  setReadiness(null);
  clearDraft();
  try {
    Storage.removeItemSync(STOP_SIGNS_SEEN_KEY);
  } catch {
    // ignore
  }
  // The tables were just wiped: the Move summary re-reads (it isn't a live query).
  notifySessionsChanged();
}
