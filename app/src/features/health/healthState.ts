/**
 * Health Connect's connection state, on this device only (kv-store, never synced, never sent):
 * the permission belongs to this install, not to the account. `lastSyncAt` is the last time
 * readSteps read Health Connect; `priorityHintSeen` stops the "Samsung Health first" ask after
 * it was shown once.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const HC_STATE_KEY = 'health.state';

export interface HcState {
  connectedAt: string | null;
  lastSyncAt: string | null;
  priorityHintSeen: boolean;
}

const EMPTY: HcState = { connectedAt: null, lastSyncAt: null, priorityHintSeen: false };

function load(): HcState {
  try {
    const raw = Storage.getItemSync(HC_STATE_KEY);
    if (!raw) return { ...EMPTY };
    const v = JSON.parse(raw) as Partial<HcState>;
    return {
      connectedAt: typeof v.connectedAt === 'string' ? v.connectedAt : null,
      lastSyncAt: typeof v.lastSyncAt === 'string' ? v.lastSyncAt : null,
      priorityHintSeen: v.priorityHintSeen === true,
    };
  } catch {
    return { ...EMPTY };
  }
}

export const useHealthState = create<HcState>()(() => load());

export function readHealthState(): HcState {
  const { connectedAt, lastSyncAt, priorityHintSeen } = useHealthState.getState();
  return { connectedAt, lastSyncAt, priorityHintSeen };
}

export function setHealthState(patch: Partial<HcState>): void {
  const next = { ...readHealthState(), ...patch };
  try {
    Storage.setItemSync(HC_STATE_KEY, JSON.stringify(next));
  } catch (e) {
    console.warn('health: could not save the connection state', e);
  }
  useHealthState.setState(next);
}

/** Tests: re-read the stored state (after clearing the kv key). */
export function resetHealthStateForTests(): void {
  useHealthState.setState(load());
}
