/**
 * The recovery hint's nights and switch (P11, design §1 and §4), on this device only: kv-store
 * `health.recovery`, never synced, never sent, never logged. Small (at most KEEP_NIGHTS nights of two
 * numbers), rebuilt from Health Connect after a reinstall. Cleared with the Health Connect connection
 * (clearHealthConnection), so sign-out and every account wipe forget it, and on every forced
 * sign-out but two-step, like progress photos (auth/state.ts clearLocalSession; PM on #493).
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { KEEP_NIGHTS, minusDays, type HrNight } from './rules';

export const RECOVERY_KEY = 'health.recovery';

export interface RecoveryState {
  /** The user turned the hint on (and at least one of the two reads was granted then). */
  on: boolean;
  /** Last known: Nokaru holds at least one of the two reads (checked on read and on foreground). */
  granted: boolean;
  /** The app each type is taken from (null until a read finds one). */
  restingOrigin: string | null;
  hrvOrigin: string | null;
  /** The last completed read (ISO): the first read takes 35 nights, later ones since the last − 1. */
  lastReadAt: string | null;
  /** When the hint was turned on (ISO): "no data yet" shows after 7 days without a value. */
  onSince: string | null;
  nights: HrNight[];
}

const EMPTY: RecoveryState = { on: false, granted: false, restingOrigin: null, hrvOrigin: null, lastReadAt: null, onSince: null, nights: [] };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function readNights(v: unknown): HrNight[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((n): n is Record<string, unknown> => !!n && typeof n === 'object' && typeof (n as { localDate?: unknown }).localDate === 'string' && DATE.test((n as { localDate: string }).localDate))
    .map((n) => ({ localDate: n.localDate as string, restingBpm: num(n.restingBpm), restingOrigin: str(n.restingOrigin), hrvLn: num(n.hrvLn), hrvOrigin: str(n.hrvOrigin) }))
    .sort((a, b) => a.localDate.localeCompare(b.localDate))
    .slice(-KEEP_NIGHTS);
}

function load(): RecoveryState {
  try {
    const raw = Storage.getItemSync(RECOVERY_KEY);
    if (!raw) return { ...EMPTY };
    const v = JSON.parse(raw) as Record<string, unknown>;
    return {
      on: v.on === true,
      granted: v.granted === true,
      restingOrigin: str(v.restingOrigin),
      hrvOrigin: str(v.hrvOrigin),
      lastReadAt: str(v.lastReadAt),
      onSince: str(v.onSince),
      nights: readNights(v.nights),
    };
  } catch {
    return { ...EMPTY };
  }
}

export const useRecoveryState = create<RecoveryState>()(() => load());

export function readRecoveryState(): RecoveryState {
  const { on, granted, restingOrigin, hrvOrigin, lastReadAt, onSince, nights } = useRecoveryState.getState();
  return { on, granted, restingOrigin, hrvOrigin, lastReadAt, onSince, nights };
}

export function setRecoveryState(patch: Partial<RecoveryState>): void {
  const next = { ...readRecoveryState(), ...patch };
  try {
    Storage.setItemSync(RECOVERY_KEY, JSON.stringify(next));
  } catch {
    // Kept in memory for this run; the next read writes it again. Never logged (health data).
  }
  useRecoveryState.setState(next);
}

/**
 * Saves a read's nights for the dates `from..to`: those dates take the new values (a type with no
 * reading that night is null), older nights stay, and only the newest KEEP_NIGHTS are kept.
 */
export function saveNights(computed: readonly HrNight[], from: string, to: string, today: string): void {
  const kept = readRecoveryState().nights.filter((n) => n.localDate < from || n.localDate > to);
  const oldest = minusDays(today, KEEP_NIGHTS - 1);
  const nights = [...kept, ...computed.filter((n) => n.restingBpm != null || n.hrvLn != null)]
    .filter((n) => n.localDate >= oldest)
    .sort((a, b) => a.localDate.localeCompare(b.localDate));
  setRecoveryState({ nights });
}

/** Sign-out and every account wipe (clearHealthConnection): the switch and every night go. */
export function clearRecovery(): void {
  try {
    Storage.removeItemSync(RECOVERY_KEY);
  } catch {
    // Cleared again with the next wipe.
  }
  useRecoveryState.setState({ ...EMPTY });
}

/** Tests: re-read the stored state. */
export function resetRecoveryStateForTests(): void {
  useRecoveryState.setState(load());
}
