/**
 * "Save weigh-ins to Health Connect" and "Save water to Health Connect" (#957): the switch and the
 * bookkeeping for each, on this device only, as "Save gym sessions" keeps its own (gymWrite/store.ts,
 * whose rules these copy). kv-store `health.weightWrite` and `health.waterWrite`, never synced, sent
 * or logged.
 * - `on`: the user turned it on and the write permission was granted then. Off by default.
 * - `onSince`: when it was last turned on (ISO). Only an entry logged at or after it is marked.
 * - `mine`: the entries this device logged while it was on ("mine to write"), each with the last
 *   clientRecordVersion written (0: not yet) and the row's `updatedAt` that write was for. Only
 *   these are ever written, upserted or deleted: never another device's, never history, and for
 *   weight never a Health Connect import (the caller never marks one).
 *
 * Cleared with the Health Connect connection (healthState.ts clearHealthConnection), on sign-out and
 * every account wipe, so a second account never upserts or deletes the first account's records.
 * Records already in Health Connect stay: they're the user's Health Connect data.
 */
import Storage from 'expo-sqlite/kv-store';
import { create, type StoreApi, type UseBoundStore } from 'zustand';

import { now } from '@/data/clock';

/** The newest ids kept; an older entry past it is simply no longer kept up to date. */
export const MINE_CAP = 5000;

export interface MineEntry {
  /** The last clientRecordVersion written (0: never written). */
  v: number;
  /** The row's updatedAt the last write was for; null until the first pass. */
  src: string | null;
}

export interface RecordWriteState {
  on: boolean;
  onSince: string | null;
  mine: Record<string, MineEntry>;
}

const ID = /^[A-Za-z0-9-]{1,64}$/;

function readMine(v: unknown): Record<string, MineEntry> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: [string, MineEntry][] = [];
  for (const [id, e] of Object.entries(v as Record<string, unknown>)) {
    if (!ID.test(id) || !e || typeof e !== 'object') continue;
    const { v: ver, src } = e as { v?: unknown; src?: unknown };
    if (typeof ver !== 'number' || !Number.isSafeInteger(ver) || ver < 0) continue;
    out.push([id, { v: ver, src: typeof src === 'string' ? src : null }]);
  }
  return Object.fromEntries(out.slice(-MINE_CAP));
}

export interface RecordWriteStore {
  key: string;
  use: UseBoundStore<StoreApi<RecordWriteState>>;
  read(): RecordWriteState;
  setOn(on: boolean, nowIso?: string): void;
  /** Marks an entry this device just logged, only while on and only when logged at or after `onSince`. */
  markMine(clientId: string, at: string): void;
  setEntry(clientId: string, entry: MineEntry): void;
  drop(clientId: string): void;
  clear(): void;
  resetForTests(): void;
}

export function createRecordWriteStore(key: string): RecordWriteStore {
  const load = (): RecordWriteState => {
    try {
      const raw = Storage.getItemSync(key);
      if (!raw) return { on: false, onSince: null, mine: {} };
      const v = JSON.parse(raw) as Record<string, unknown>;
      const since = typeof v.onSince === 'string' && Number.isFinite(Date.parse(v.onSince)) ? v.onSince : null;
      // Both or neither, as gym's: a damaged value never leaves a usable onSince while off
      const on = v.on === true && since !== null;
      return { on, onSince: on ? since : null, mine: readMine(v.mine) };
    } catch {
      return { on: false, onSince: null, mine: {} };
    }
  };
  const use = create<RecordWriteState>()(() => load());
  const read = (): RecordWriteState => {
    const { on, onSince, mine } = use.getState();
    return { on, onSince, mine };
  };
  const save = (next: RecordWriteState) => {
    try {
      Storage.setItemSync(key, JSON.stringify(next));
    } catch {
      // Kept in memory for this run. Never logged: the ids are the user's entries.
    }
    use.setState(next);
  };
  return {
    key,
    use,
    read,
    setOn(on, nowIso = new Date(now()).toISOString()) {
      save({ ...read(), on, onSince: on ? nowIso : null });
    },
    markMine(clientId, at) {
      const s = read();
      if (!s.on || !s.onSince || !ID.test(clientId) || s.mine[clientId]) return;
      const t = Date.parse(at);
      if (!Number.isFinite(t) || t < Date.parse(s.onSince)) return;
      const entries = Object.entries(s.mine);
      entries.push([clientId, { v: 0, src: null }]);
      save({ ...s, mine: Object.fromEntries(entries.slice(-MINE_CAP)) });
    },
    setEntry(clientId, entry) {
      const s = read();
      if (!s.mine[clientId]) return; // cleared meanwhile (sign-out): never re-add
      save({ ...s, mine: { ...s.mine, [clientId]: entry } });
    },
    drop(clientId) {
      const s = read();
      if (!s.mine[clientId]) return;
      const { [clientId]: _gone, ...rest } = s.mine;
      save({ ...s, mine: rest });
    },
    clear() {
      try {
        Storage.removeItemSync(key);
      } catch {
        // The memory state is cleared below either way
      }
      use.setState({ on: false, onSince: null, mine: {} });
    },
    resetForTests() {
      use.setState(load());
    },
  };
}

export const weightWrite = createRecordWriteStore('health.weightWrite');
export const waterWrite = createRecordWriteStore('health.waterWrite');
