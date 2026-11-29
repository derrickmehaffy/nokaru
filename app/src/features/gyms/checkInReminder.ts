/**
 * The check-in reminder (brief §1.8, plan J2, D12): off by default, under Settings › Gym.
 * On, the Move card says how you check in at the session's gym: "Check in: key fob". It is a
 * line on the card, not a notification, so it asks for no permission.
 *
 * A device preference (brief §7): one kv-store flag, never a gym field, never an outbox op,
 * and not account data, so an account clear keeps it.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { checkInLabel } from './editors/CheckInEditor';
import { gfmt } from './copy';
import type { GymRow } from './schema';

export const CHECK_IN_REMINDER_KEY = 'gym.checkInReminder';

function read(): boolean {
  try {
    return Storage.getItemSync(CHECK_IN_REMINDER_KEY) === '1';
  } catch {
    return false;
  }
}

// Read once at start-up; the switch then updates the store and storage together.
const useStore = create<{ on: boolean }>()(() => ({ on: read() }));

export function checkInReminderOn(): boolean {
  return useStore.getState().on;
}

export function setCheckInReminder(on: boolean): void {
  try {
    if (on) Storage.setItemSync(CHECK_IN_REMINDER_KEY, '1');
    else Storage.removeItemSync(CHECK_IN_REMINDER_KEY);
  } catch {
    // A storage failure only loses the preference; the line still follows the switch this run.
  }
  useStore.setState({ on });
}

/** Tests: re-read the value from storage. */
export function resetCheckInReminderCache(): void {
  useStore.setState({ on: read() });
}

export function useCheckInReminder(): boolean {
  return useStore((s) => s.on);
}

/**
 * "Check in: key fob" for a gym with a method; null with none, no gym, or "Other" (which says
 * nothing useful: never "Check in: other").
 */
export function checkInReminderLine(gym: Pick<GymRow, 'checkIn'> | null): string | null {
  if (!gym?.checkIn || gym.checkIn === 'other') return null;
  const method = checkInLabel(gym.checkIn);
  return gfmt('gyms.checkIn.reminder', { method: method.charAt(0).toLowerCase() + method.slice(1) });
}
