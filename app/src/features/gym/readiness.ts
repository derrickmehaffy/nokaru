/**
 * PAR-Q+ readiness result, stored on the device only (kv key `gym.readiness`).
 *  - clear:   all no → go.
 *  - caution: bone or joint issue → go, starting light.
 *  - refer / hold: talk to a doctor first; the gym plan stays closed until the
 *    user explicitly confirms they've been cleared.
 */
import { useSyncExternalStore } from 'react';
import Storage from 'expo-sqlite/kv-store';

export const READINESS_KEY = 'gym.readiness';

export type ReadinessTier = 'clear' | 'caution' | 'refer' | 'hold';

export interface Readiness {
  tier: ReadinessTier;
  /** For refer/hold: the user confirmed a doctor or exercise professional cleared them. */
  cleared: boolean;
  at: string;
}

const listeners = new Set<() => void>();
let cache: Readiness | null | undefined;

function read(): Readiness | null {
  if (cache !== undefined) return cache;
  try {
    const raw = Storage.getItemSync(READINESS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Readiness) : null;
    cache = parsed && typeof parsed.tier === 'string' ? parsed : null;
  } catch {
    cache = null;
  }
  return cache;
}

export function getReadiness(): Readiness | null {
  return read();
}

export function setReadiness(value: Readiness | null): void {
  cache = value;
  try {
    if (value) Storage.setItemSync(READINESS_KEY, JSON.stringify(value));
    else Storage.removeItemSync(READINESS_KEY);
  } catch {
    // keep the in-memory value
  }
  listeners.forEach((l) => l());
}

/** Test hook: forget the in-memory copy so the next read hits storage. */
export function resetReadinessCache(): void {
  cache = undefined;
}

/** May the user start the gym plan? */
export function isCleared(r: Readiness | null): boolean {
  if (!r) return false;
  return r.tier === 'clear' || r.tier === 'caution' || r.cleared;
}

export function useReadiness(): Readiness | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    read,
  );
}
