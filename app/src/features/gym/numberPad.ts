/**
 * "Big number pad" (#964): on the folded (single-column) screen, a tap on a lift's weight or a set's
 * reps opens a large in-app number pad instead of the system keyboard. On by default; turning it off
 * stores '0'.
 *
 * A device preference, like "One exercise at a time": one kv-store flag, never synced, never an
 * outbox op, and not account data, so an account clear keeps it.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const NUMBER_PAD_KEY = 'gym.numberPad';

function read(): boolean {
  try {
    return Storage.getItemSync(NUMBER_PAD_KEY) !== '0';
  } catch {
    return true;
  }
}

// Read once at start-up; the switch then updates the store and storage together.
const useStore = create<{ on: boolean }>()(() => ({ on: read() }));

export function setNumberPad(on: boolean): void {
  try {
    Storage.setItemSync(NUMBER_PAD_KEY, on ? '1' : '0');
  } catch {
    // A storage failure only loses the preference; the gym day still follows the switch this run.
  }
  useStore.setState({ on });
}

/** Tests: re-read the value from storage. */
export function resetNumberPadCache(): void {
  useStore.setState({ on: read() });
}

export function useNumberPad(): boolean {
  return useStore((s) => s.on);
}
