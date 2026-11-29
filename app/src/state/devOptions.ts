import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

/** kv key: '1' once the version row was tapped 7 times (spec §8.8). */
export const DEV_OPTIONS_KEY = 'dev.options';
export const TAPS_TO_UNLOCK = 7;
/** The countdown toast starts at this tap. */
export const FIRST_HINT_TAP = 4;

function read(): boolean {
  try {
    return Storage.getItemSync(DEV_OPTIONS_KEY) === '1';
  } catch {
    return false;
  }
}

interface DevOptionsState {
  unlocked: boolean;
  setUnlocked: (on: boolean) => void;
}

export const useDevOptions = create<DevOptionsState>()((set) => ({
  unlocked: read(),
  setUnlocked: (on) => {
    if (on) Storage.setItemSync(DEV_OPTIONS_KEY, '1');
    else Storage.removeItemSync(DEV_OPTIONS_KEY);
    set({ unlocked: on });
  },
}));

/**
 * The toast for the n-th tap on the version row (1-based), or null for none.
 * Taps 4–6: "3 more taps…", "2 more taps…", "1 more tap…"; tap 7: on.
 */
export function tapToast(n: number, alreadyUnlocked: boolean): string | null {
  if (alreadyUnlocked) return n >= FIRST_HINT_TAP ? 'Developer options are already on.' : null;
  if (n >= TAPS_TO_UNLOCK) return 'Developer options are on.';
  if (n < FIRST_HINT_TAP) return null;
  const left = TAPS_TO_UNLOCK - n;
  return left === 1 ? '1 more tap…' : `${left} more taps…`;
}
