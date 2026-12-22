/**
 * Health Connect's connection state, on this device only (kv-store, never synced, never sent):
 * the permission belongs to this install, not to the account. `lastSyncAt` is the last time
 * readSteps read Health Connect; `priorityHintSeen` stops the "Samsung Health first" ask after
 * it was shown once; `written` is the total this phone last wrote for each recent day, so a
 * re-total from this phone may lower its own day (readSteps). The weight fields (P3) are the
 * import's: on/off, Health Connect's changes token, the chosen app and the apps seen. The sleep
 * fields (P7) are the sleep read's: on/off, the pinned app, the apps seen and the last read.
 *
 * The connection belongs to the account that connected (`userId`, the account's documentId, as
 * the account guard records it): another account on the same phone is never connected through it
 * (connect.ts activeConnectedAt), and it is cleared on sign-out and every account wipe
 * (clearHealthConnection; QA privacy blocker on #89). The OS permission itself stays granted.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { clearGymWrite } from './gymWrite/store';
import { waterWrite, weightWrite } from './recordWrite/store';
import { clearRecovery } from './recovery/store';
import { clearOwnMaxHr } from '@/features/activity/hrZones';

export const HC_STATE_KEY = 'health.state';

export interface HcState {
  connectedAt: string | null;
  lastSyncAt: string | null;
  priorityHintSeen: boolean;
  /** The account that connected (auth.userId at connect time). */
  userId: string | null;
  /** localDate → the Health Connect total this phone last wrote for it (recent days only). */
  written: Record<string, number>;
  /** Weight from your scale is on (P3): the user turned it on and READ_WEIGHT was granted. */
  weightOn: boolean;
  /** Health Connect's changes token for Weight, after the first read. */
  weightToken: string | null;
  /** The one app weigh-ins are taken from (a package name); null until the first read picks it. */
  weightOrigin: string | null;
  /** The apps seen writing weight (package names), for the Weight-from picker. */
  weightOrigins: string[];
  /** The last completed weight read (ISO). */
  lastWeightReadAt: string | null;
  /**
   * Imports far from the trend, held for "Is this you?" (P3 PR 2): on this device only, never synced,
   * never logged, newest WEIGHT_PENDING_CAP, cleared with the rest on account wipe (Security).
   */
  weightPending: PendingWeighIn[];
  /** Record ids the user said weren't them: never held or imported again (newest 200). */
  weightRejected: string[];
  /** Sleep from your watch is on (P7): the user turned it on and READ_SLEEP was granted. */
  sleepOn: boolean;
  /** The app nights are taken from when it has one ("Sleep from"); null: Health Connect's choice. */
  sleepOrigin: string | null;
  /** The apps seen writing sleep (package names), for the Sleep-from picker. */
  sleepOrigins: string[];
  /** The last completed sleep read (ISO): the first read takes 30 nights, later ones the last 14. */
  lastSleepReadAt: string | null;
}

/** A held import: what's needed to save it on Yes. */
export interface PendingWeighIn {
  id: string;
  time: string;
  offsetSeconds: number | null;
  kg: number;
  /** The day it's saved on, worked out by the read that held it (QA 2 on #446); older entries lack it. */
  localDate?: string;
}

export const WEIGHT_PENDING_CAP = 10;
export const WEIGHT_REJECTED_CAP = 200;

function readPending(v: unknown): PendingWeighIn[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter(
      (p): p is PendingWeighIn =>
        !!p &&
        typeof p.id === 'string' &&
        typeof p.time === 'string' &&
        Number.isFinite(Date.parse(p.time)) &&
        typeof p.kg === 'number' &&
        Number.isFinite(p.kg) &&
        (p.offsetSeconds === null || (typeof p.offsetSeconds === 'number' && Number.isFinite(p.offsetSeconds))) &&
        (p.localDate === undefined || (typeof p.localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.localDate))),
    )
    .slice(-WEIGHT_PENDING_CAP);
}

const EMPTY: HcState = { connectedAt: null, lastSyncAt: null, priorityHintSeen: false, userId: null, written: {}, weightOn: false, weightToken: null, weightOrigin: null, weightOrigins: [], lastWeightReadAt: null, weightPending: [], weightRejected: [], sleepOn: false, sleepOrigin: null, sleepOrigins: [], lastSleepReadAt: null };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function readWritten(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object') return {};
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).filter((e): e is [string, number] => DATE.test(e[0]) && typeof e[1] === 'number' && Number.isFinite(e[1])),
  );
}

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
      written: readWritten(v.written),
      weightOn: v.weightOn === true,
      weightToken: typeof v.weightToken === 'string' && v.weightToken !== '' ? v.weightToken : null,
      weightOrigin: typeof v.weightOrigin === 'string' && v.weightOrigin !== '' ? v.weightOrigin : null,
      weightOrigins: Array.isArray(v.weightOrigins) ? v.weightOrigins.filter((o): o is string => typeof o === 'string' && o !== '').slice(0, 20) : [],
      lastWeightReadAt: typeof v.lastWeightReadAt === 'string' ? v.lastWeightReadAt : null,
      weightPending: readPending(v.weightPending),
      weightRejected: Array.isArray(v.weightRejected) ? v.weightRejected.filter((x): x is string => typeof x === 'string').slice(-WEIGHT_REJECTED_CAP) : [],
      sleepOn: v.sleepOn === true,
      sleepOrigin: typeof v.sleepOrigin === 'string' && v.sleepOrigin !== '' ? v.sleepOrigin : null,
      sleepOrigins: Array.isArray(v.sleepOrigins) ? v.sleepOrigins.filter((o): o is string => typeof o === 'string' && o !== '').slice(0, 20) : [],
      lastSleepReadAt: typeof v.lastSleepReadAt === 'string' ? v.lastSleepReadAt : null,
    };
  } catch {
    return { ...EMPTY };
  }
}

export const useHealthState = create<HcState>()(() => load());

export function readHealthState(): HcState {
  const { connectedAt, lastSyncAt, priorityHintSeen, userId, written, weightOn, weightToken, weightOrigin, weightOrigins, lastWeightReadAt, weightPending, weightRejected, sleepOn, sleepOrigin, sleepOrigins, lastSleepReadAt } = useHealthState.getState();
  return { connectedAt, lastSyncAt, priorityHintSeen, userId, written, weightOn, weightToken, weightOrigin, weightOrigins, lastWeightReadAt, weightPending, weightRejected, sleepOn, sleepOrigin, sleepOrigins, lastSleepReadAt };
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
  // The recovery hint's nights and switch (P11) go with the connection: sign-out and every wipe
  clearRecovery();
  // "Save gym sessions to Health Connect" and its "mine to write" ids (gym.md): sign-out and every
  // wipe, so the next account never upserts or deletes this account's records
  clearGymWrite();
  weightWrite.clear();
  waterWrite.clear();
  // The user's own maximum heart rate (heart-rate-zones.md Z1): health data kept on this phone
  clearOwnMaxHr();
}

/** Tests: re-read the stored state (after clearing the kv key). */
export function resetHealthStateForTests(): void {
  useHealthState.setState(load());
}
