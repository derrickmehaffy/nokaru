/**
 * The bedtime the user aims for (docs/reference/review-share-sleep-media.md §3, option B; owner
 * decision 2026-12-03): optional, set by the user, never worked out by the app. Kept on this phone
 * only (kv, like the reminder prefs): never on the profile, never sent, and no notification. It's
 * the account's: cleared with its data (auth/accountDeviceState.ts) and on every sign-out
 * (auth/state.ts).
 */
import Storage from 'expo-sqlite/kv-store';

import { timesBetween } from '@/features/reminders/prefs';

export const SLEEP_BEDTIME_KEY = 'checkin.sleepBedtime';
/** "Within 30 min" of the bedtime aimed for (fixed: the doc's simplest form). */
export const AIM_WINDOW_MIN = 30;
/** The picker's bedtimes, evening first: 19:00 to 03:00 in 15-minute steps. */
export const BEDTIME_CHOICES: string[] = [...timesBetween('19:00', '23:45'), ...timesBetween('00:00', '03:00')];

const valid = (v: unknown): v is string => typeof v === 'string' && BEDTIME_CHOICES.includes(v);

/** The bedtime aimed for ("23:00"), or null. */
export function readBedtime(): string | null {
  try {
    const v = Storage.getItemSync(SLEEP_BEDTIME_KEY);
    return valid(v) ? v : null;
  } catch {
    return null;
  }
}

export function saveBedtime(time: string | null): void {
  if (time === null) {
    clearBedtime();
    return;
  }
  if (!valid(time)) return;
  try {
    Storage.setItemSync(SLEEP_BEDTIME_KEY, time);
  } catch {
    // keep the card's value for this run, like the reminder prefs
  }
}

export function clearBedtime(): void {
  try {
    Storage.removeItemSync(SLEEP_BEDTIME_KEY);
  } catch {
    // ignore
  }
}
