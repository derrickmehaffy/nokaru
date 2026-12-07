/**
 * "Save gym sessions to Health Connect" (docs/contracts/gym.md, "Health Connect: Nokaru writes its
 * gym sessions"): the switch and the bookkeeping, on this device only. kv-store `health.gymWrite`,
 * never synced, sent or logged.
 * - `on`: the user turned it on and WRITE_EXERCISE was granted then. Off by default.
 * - `mine`: the sessions this device created while it was on ("mine to write"), each with the
 *   last clientRecordVersion written (0: not yet) and the session's `updatedAt` that write was for.
 *   Only these are ever written, upserted or deleted, so a session another device created is never
 *   written here, and one created with the setting off is never written (no history).
 *
 * Cleared with the Health Connect connection (healthState.ts clearHealthConnection), which runs on
 * sign-out (auth/client.ts signOut) and in clearAccountDeviceState() on every account wipe, so a
 * second account on this phone never upserts or deletes the first account's records. Records
 * already in Health Connect stay: they're the user's Health Connect data.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

export const GYM_WRITE_KEY = 'health.gymWrite';
/** The newest ids kept; an older session past it is simply no longer kept up to date. */
export const MINE_CAP = 2000;

export interface MineEntry {
  /** The last clientRecordVersion written (0: never written). */
  v: number;
  /** The session's updatedAt the last write or delete was for; null until the first pass. */
  src: string | null;
}

export interface GymWriteState {
  on: boolean;
  mine: Record<string, MineEntry>;
}

const EMPTY: GymWriteState = { on: false, mine: {} };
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

function load(): GymWriteState {
  try {
    const raw = Storage.getItemSync(GYM_WRITE_KEY);
    if (!raw) return { ...EMPTY, mine: {} };
    const v = JSON.parse(raw) as Record<string, unknown>;
    return { on: v.on === true, mine: readMine(v.mine) };
  } catch {
    return { ...EMPTY, mine: {} };
  }
}

export const useGymWriteState = create<GymWriteState>()(() => load());

export function readGymWriteState(): GymWriteState {
  const { on, mine } = useGymWriteState.getState();
  return { on, mine };
}

function save(next: GymWriteState): void {
  try {
    Storage.setItemSync(GYM_WRITE_KEY, JSON.stringify(next));
  } catch {
    // Kept in memory for this run. Never logged: the ids are the user's sessions.
  }
  useGymWriteState.setState(next);
}

export function setGymWriteOn(on: boolean): void {
  save({ ...readGymWriteState(), on });
}

/**
 * Marks a session this device just created as "mine to write", only while the setting is on
 * (a session created with it off is never written). Called by saveSession, the one place a
 * session is created.
 */
export function markMineToWrite(clientId: string): void {
  const s = readGymWriteState();
  if (!s.on || !ID.test(clientId) || s.mine[clientId]) return;
  const entries = Object.entries(s.mine);
  entries.push([clientId, { v: 0, src: null }]);
  save({ ...s, mine: Object.fromEntries(entries.slice(-MINE_CAP)) });
}

/** Records a write (or a delete of an invalid session's record) for one id. */
export function setMineEntry(clientId: string, entry: MineEntry): void {
  const s = readGymWriteState();
  if (!s.mine[clientId]) return; // cleared meanwhile (sign-out): never re-add
  save({ ...s, mine: { ...s.mine, [clientId]: entry } });
}

/** Forgets one id after its record was deleted for a tombstone. */
export function dropMine(clientId: string): void {
  const s = readGymWriteState();
  if (!s.mine[clientId]) return;
  const { [clientId]: _gone, ...rest } = s.mine;
  save({ ...s, mine: rest });
}

/** Sign-out and every account wipe (healthState.ts clearHealthConnection): the switch and every id go. */
export function clearGymWrite(): void {
  try {
    Storage.removeItemSync(GYM_WRITE_KEY);
  } catch {
    // The memory state is cleared below either way
  }
  useGymWriteState.setState({ on: false, mine: {} });
}

/** Tests: re-read the stored state. */
export function resetGymWriteForTests(): void {
  useGymWriteState.setState(load());
}
