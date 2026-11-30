/**
 * Health Connect's connection state, on this device only (kv-store, never synced, never sent):
 * the permission belongs to this install, not to the account. `lastSyncAt` is the last time
 * readSteps read Health Connect; `priorityHintSeen` stops the "Samsung Health first" ask after
 * it was shown once.
 *
 * The connection belongs to the account that connected (`userId`, the account's documentId, as
 * the account guard records it): another account on the same phone is never connected through it
 * (connect.ts activeConnectedAt), and it is cleared on sign-out and every account wipe
 * (clearHealthConnection; QA privacy blocker on #89). The OS permission itself stays granted.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const HC_STATE_KEY = 'health.state';

export interface HcState {
  connectedAt: string | null;
  lastSyncAt: string | null;
  priorityHintSeen: boolean;
  /** The account that connected (auth.userId at connect time). */
  userId: string | null;
}

const EMPTY: HcState = { connectedAt: null, lastSyncAt: null, priorityHintSeen: false, userId: null };

function load(): HcState {
  try {
    const raw = Storage.getItemSync(HC_STATE_KEY);
    if (!raw) return { ...EMPTY };
    const v = JSON.parse(raw) as Partial<HcState>;
    return {
      connectedAt: typeof v.connectedAt === 'string' ? v.connectedAt : null,
      lastSyncAt: typeof v.lastSyncAt === 'string' ? v.lastSyncAt : null,
      priorityHintSeen: v.priorityHintSeen === true,
      userId: typeof v.userId === 'string' ? v.userId : null,
    };
  } catch {
    return { ...EMPTY };
  }
}

export const useHealthState = create<HcState>()(() => load());

export function readHealthState(): HcState {
  const { connectedAt, lastSyncAt, priorityHintSeen, userId } = useHealthState.getState();
  return { connectedAt, lastSyncAt, priorityHintSeen, userId };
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

/**
 * Forgets the connection and its sync state (sign-out, account wipe, server switch, account
 * delete): the next account starts "not connected" and goes through Connect before any read.
 */
export function clearHealthConnection(): void {
  try {
    Storage.removeItemSync(HC_STATE_KEY);
  } catch (e) {
    console.warn('health: could not clear the connection state', e);
  }
  useHealthState.setState({ ...EMPTY });
}

/** Tests: re-read the stored state (after clearing the kv key). */
export function resetHealthStateForTests(): void {
  useHealthState.setState(load());
}
