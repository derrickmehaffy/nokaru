/**
 * "Rate each set" (#950): the synced preference (preferences.md, `rateSets`) that offers the
 * Easy · OK · Hard chips and the set tags on the gym day. Off by default; '1' on. The device value
 * the preference sync reads and writes (preferences/prefs.ts), like the tick vibration setting.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const RATE_SETS_KEY = 'gym.rateSets';

function read(): boolean {
  try {
    return Storage.getItemSync(RATE_SETS_KEY) === '1';
  } catch {
    return false;
  }
}

const useStore = create<{ on: boolean }>()(() => ({ on: read() }));

export function rateSetsOn(): boolean {
  return useStore.getState().on;
}

export function setRateSets(on: boolean): void {
  try {
    if (on) Storage.setItemSync(RATE_SETS_KEY, '1');
    else Storage.removeItemSync(RATE_SETS_KEY);
  } catch {
    // A storage failure only loses the preference; the gym day still follows the switch this run.
  }
  useStore.setState({ on });
}

/** Tests: re-read the value from storage. */
export function resetRateSetsCache(): void {
  useStore.setState({ on: read() });
}

export function useRateSets(): boolean {
  return useStore((s) => s.on);
}
