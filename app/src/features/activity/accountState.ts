/**
 * The ad-hoc workout's account state on the device (auth/accountDeviceState.ts), cleared with every
 * account wipe (sign-out, server switch, deletion) so nothing carries over to another account:
 *  - the workout in progress (kv `activity.draft`) and its ongoing notification;
 *  - GPS: the location service stops and its saved total is deleted (Security §10); the per-type GPS
 *    switches go too (the disclosure flag is the device's, like the other once-only asks);
 *  - the import setting, its history choice and its throttle: the next account opts in itself.
 * Imported and deleted workouts are rows of activity_sessions, which the wipe empties too, so no
 * record id outlives the account. The once-only Health Connect asks are the device's, not the
 * account's, like the gym notification ask.
 */
import Storage from 'expo-sqlite/kv-store';

import { GPS_PREFS_KEY, stopTracking } from './gps/tracking';
import { IMPORT_AT_KEY, IMPORT_HISTORY_KEY, IMPORT_ON_KEY } from './import';
import { clearWorkoutNotification } from './notification';
import { REREAD_AT_KEY } from './rereads';
import { clearActivityDraft } from './timer';

export function clearActivityAccountState(): void {
  stopTracking(false);
  clearActivityDraft();
  clearWorkoutNotification();
  for (const key of [IMPORT_ON_KEY, IMPORT_HISTORY_KEY, IMPORT_AT_KEY, REREAD_AT_KEY, GPS_PREFS_KEY]) Storage.removeItemSync(key);
}
