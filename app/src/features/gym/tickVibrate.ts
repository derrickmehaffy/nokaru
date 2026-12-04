/**
 * "Vibrate when you tick a set": a light confirm haptic when a working set is ticked by tap on the
 * gym day (haptics.ts plays it). On by default; turning it off stores '0'.
 *
 * A device preference, like "One exercise at a time" (onePage.ts) and the music buttons
 * (musicButtons.ts): one kv-store flag, never synced, never an outbox op, not on the profile or the
 * connector, and not account data, so an account clear keeps it.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const TICK_VIBRATE_KEY = 'gym.tickVibrate';

function read(): boolean {
  try {
    return Storage.getItemSync(TICK_VIBRATE_KEY) !== '0';
  } catch {
    return true;
  }
}

// Read once at start-up; the switch then updates the store and storage together.
const useStore = create<{ on: boolean }>()(() => ({ on: read() }));

export function tickVibrateOn(): boolean {
  return useStore.getState().on;
}

export function setTickVibrate(on: boolean): void {
  try {
    Storage.setItemSync(TICK_VIBRATE_KEY, on ? '1' : '0');
  } catch {
    // A storage failure only loses the preference; the gym day still follows the switch this run.
  }
  useStore.setState({ on });
}

/** Tests: re-read the value from storage. */
export function resetTickVibrateCache(): void {
  useStore.setState({ on: read() });
}

export function useTickVibrate(): boolean {
  return useStore((s) => s.on);
}
