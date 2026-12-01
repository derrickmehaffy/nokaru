/**
 * "One exercise at a time" (task ONEPAGE): on the folded (single-column) screen, the gym day shows
 * only the warm-up, the fold of done lifts, the open card and one "Up next" line. On by default (PM, 1.3.0); turning it off stores '0'.
 *
 * A device preference, like the check-in reminder: one kv-store flag, never synced, never an
 * outbox op, and not account data, so an account clear keeps it.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const ONE_PAGE_KEY = 'gym.onePage';

function read(): boolean {
  try {
    return Storage.getItemSync(ONE_PAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

// Read once at start-up; the switch then updates the store and storage together.
const useStore = create<{ on: boolean }>()(() => ({ on: read() }));

export function onePageOn(): boolean {
  return useStore.getState().on;
}

export function setOnePage(on: boolean): void {
  try {
    Storage.setItemSync(ONE_PAGE_KEY, on ? '1' : '0');
  } catch {
    // A storage failure only loses the preference; the gym day still follows the switch this run.
  }
  useStore.setState({ on });
}

/** Tests: re-read the value from storage. */
export function resetOnePageCache(): void {
  useStore.setState({ on: read() });
}

export function useOnePage(): boolean {
  return useStore((s) => s.on);
}
