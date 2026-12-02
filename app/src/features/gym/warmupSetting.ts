/**
 * "Warm-up sets" (PM, warm-up ramp): Auto (the default) or Off. Auto gives the lifts that use a
 * warm-up, and the session's first lift, one or two warm-up sets worked out from the working
 * weight (warmup.ts); Off shows no warm-up rows at all.
 *
 * A device preference, like "One exercise at a time" (onePage.ts): one kv-store value, never
 * synced, never an outbox op, and not account data, so an account clear keeps it.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const WARMUP_SETS_KEY = 'gym.warmupSets';

export type WarmupMode = 'auto' | 'off';

function read(): WarmupMode {
  try {
    return Storage.getItemSync(WARMUP_SETS_KEY) === 'off' ? 'off' : 'auto';
  } catch {
    return 'auto';
  }
}

// Read once at start-up; the switch then updates the store and storage together.
const useStore = create<{ mode: WarmupMode }>()(() => ({ mode: read() }));

export function warmupMode(): WarmupMode {
  return useStore.getState().mode;
}

export function setWarmupMode(mode: WarmupMode): void {
  try {
    Storage.setItemSync(WARMUP_SETS_KEY, mode);
  } catch {
    // A storage failure only loses the preference; the gym day still follows the switch this run.
  }
  useStore.setState({ mode });
}

/** Tests: re-read the value from storage. */
export function resetWarmupModeCache(): void {
  useStore.setState({ mode: read() });
}

export function useWarmupMode(): WarmupMode {
  return useStore((s) => s.mode);
}
