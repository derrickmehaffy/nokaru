/**
 * The food profile on the device (docs/contracts/food-profile.md §4, §8.3). Like the profile patch
 * (state/profilePatch.ts) it isn't an outbox entity: one row per user on the server, one copy here
 * and ONE coalesced pending patch in the kv-store, shown at once (the copy with the patch on top).
 *
 * Unlike the profile, the server takes a real partial PATCH (§4): only the changed fields are
 * sent, and an array field is replaced whole. So a pending patch never needs the fresh copy merged
 * in. It reads `GET` first for one reason only (§8.3, "After Clear my answers"): if the server has
 * no profile while this device holds one it once synced, the profile was cleared on another
 * device, and the pending patch and the copy are dropped instead of bringing a partial profile
 * back. A device that never synced one sends its patch as usual.
 *
 * Outcomes ('sent' | 'none' | 'offline' | 'invalid' | 'cleared'):
 * - 'offline': kept (offline, a 5xx, 401, 403, or a server without the type: 404).
 * - 'invalid': a 400. What was sent is dropped (a change queued meanwhile survives), the issues are
 *   kept in `rejected` for the form.
 * - 'cleared': cleared elsewhere (above): the patch and the copy are gone.
 *
 * Private user text (§8.5): nothing here logs a value; console calls pass string literals only.
 * Cleared with every account wipe (auth/accountDeviceState.ts), as when a different account signs in.
 * A plain sign-out keeps them on this phone for the same account's return,
 * like the outbox; the next account's sign-in clears them before anything is shown or sent.
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { ApiError, type ApiErrorKind } from '@/api/client';
import type { Api } from '@/data/sync';
import { serverHasFoodProfile } from '@/features/appConfig/appConfig';
import { useSession } from '@/state/session';
import { EMPTY_PROFILE, readFoodProfile, type FoodProfile, type FoodProfilePatch } from './schema';

export const FOOD_PROFILE_PATH = '/api/me/food-profile';
/** The last copy the server answered, and whether this device ever synced one. */
export const FOOD_PROFILE_COPY_KEY = 'foodProfile.copy';
/** The pending patch. */
export const FOOD_PROFILE_PATCH_KEY = 'foodProfile.pendingPatch';

interface Copy {
  profile: FoodProfile | null;
  /** This device has synced a profile from the server since its last clear (§8.3). */
  synced: boolean;
}

export interface FoodPatchRecord {
  v: 1;
  seq: number;
  patch: FoodProfilePatch;
  /** The user reached the end of the form: sent as `finished: true` (§4). */
  finished?: true;
}

interface FoodProfileStore {
  copy: Copy;
  record: FoodPatchRecord | null;
  /** The last refused patch's issues, until the next queue or clear. */
  rejected: unknown[] | null;
}

function readJson<T>(key: string, check: (v: unknown) => v is T): T | null {
  try {
    const raw = Storage.getItemSync(key);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    return check(v) ? v : null;
  } catch {
    console.warn('foodProfile: could not read stored state');
    return null;
  }
}

const isRecord = (v: unknown): v is FoodPatchRecord =>
  !!v && typeof v === 'object' && typeof (v as FoodPatchRecord).seq === 'number' && !!(v as FoodPatchRecord).patch && typeof (v as FoodPatchRecord).patch === 'object';

function readCopy(): Copy {
  const c = readJson<{ profile?: unknown; synced?: unknown }>(FOOD_PROFILE_COPY_KEY, (v): v is { profile?: unknown; synced?: unknown } => !!v && typeof v === 'object');
  return { profile: c ? readFoodProfile(c.profile) : null, synced: c?.synced === true };
}

export const useFoodProfile = create<FoodProfileStore>()(() => ({
  copy: readCopy(),
  record: readJson(FOOD_PROFILE_PATCH_KEY, isRecord),
  rejected: null,
}));

/** The profile as the user sees it: the copy with the pending patch on top, or null for none. */
export function shownProfile(s: Pick<FoodProfileStore, 'copy' | 'record'>): FoodProfile | null {
  if (!s.record) return s.copy.profile;
  return { ...(s.copy.profile ?? EMPTY_PROFILE), ...s.record.patch };
}

/** The hook form of `shownProfile`. */
export function useShownFoodProfile(): FoodProfile | null {
  const copy = useFoodProfile((s) => s.copy);
  const record = useFoodProfile((s) => s.record);
  return shownProfile({ copy, record });
}

function writeCopy(copy: Copy): void {
  Storage.setItemSync(FOOD_PROFILE_COPY_KEY, JSON.stringify(copy));
  useFoodProfile.setState({ copy });
}

function writeRecord(rec: FoodPatchRecord | null): void {
  if (rec) Storage.setItemSync(FOOD_PROFILE_PATCH_KEY, JSON.stringify(rec));
  else Storage.removeItemSync(FOOD_PROFILE_PATCH_KEY);
  useFoodProfile.setState({ record: rec });
}

/**
 * Queues `patch` over any pending one (newer fields win) and shows it at once. `finished` marks
 * the end of the form. Throws when it can't be stored; then nothing changed.
 */
export function queueFoodProfilePatch(patch: FoodProfilePatch, opts: { finished?: boolean } = {}): number {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as FoodProfilePatch;
  const prev = useFoodProfile.getState().record;
  const seq = (prev?.seq ?? 0) + 1;
  const finished = opts.finished || prev?.finished ? { finished: true as const } : {};
  writeRecord({ v: 1, seq, patch: { ...prev?.patch, ...defined }, ...finished });
  useFoodProfile.setState({ rejected: null });
  return seq;
}

/** Forgets the copy and the pending patch (account wipe; a clear). */
export function clearFoodProfileLocal(): void {
  try {
    Storage.removeItemSync(FOOD_PROFILE_COPY_KEY);
    Storage.removeItemSync(FOOD_PROFILE_PATCH_KEY);
  } catch {
    // nothing stored
  }
  useFoodProfile.setState({ copy: { profile: null, synced: false }, record: null, rejected: null });
}

export type FoodFlushResult = 'sent' | 'none' | 'offline' | 'invalid' | 'cleared';
export interface FoodFlushDetail {
  result: FoodFlushResult;
  kind?: ApiErrorKind | 'missing';
  issues?: unknown[];
  seq?: number;
}

function notSent(e: unknown, onForbidden?: () => void): FoodFlushDetail {
  if (!(e instanceof ApiError)) throw e;
  if (e.kind === 'unauthorized') useSession.getState().setExpired(true);
  if (e.kind === 'forbidden') onForbidden?.();
  // A 404 is a server without the type (§6): keep the answers for one that has it
  return { result: 'offline', kind: e.status === 404 ? 'missing' : e.kind };
}

/** Saves the server's answer as the copy (synced when there is one). */
function keepServer(profile: FoodProfile | null): void {
  try {
    writeCopy({ profile, synced: profile !== null });
  } catch {
    console.warn('foodProfile: could not store the saved profile');
  }
}

/** Drops what `sent` carried; a change queued meanwhile (a newer seq) keeps what it changed. */
function dropSent(sent: FoodPatchRecord, refused: boolean): void {
  const now = useFoodProfile.getState().record;
  if (!now) return;
  try {
    if (now.seq === sent.seq) writeRecord(null);
    else if (refused) {
      const sentPatch = sent.patch as Record<string, unknown>;
      const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      const patch = Object.fromEntries(Object.entries(now.patch).filter(([k, v]) => !(k in sentPatch) || !same(v, sentPatch[k]))) as FoodProfilePatch;
      writeRecord(Object.keys(patch).length || (now.finished && !sent.finished) ? { ...now, patch } : null);
    } else {
      // Sent and saved: a newer record already holds the newer values; it no longer needs `finished`
      // when the sent one carried it
      writeRecord(sent.finished ? { v: 1, seq: now.seq, patch: now.patch } : now);
    }
  } catch {
    console.warn('foodProfile: could not clear the sent patch (it is sent again, harmlessly)');
  }
}

async function send(api: Api, onForbidden?: () => void): Promise<FoodFlushDetail> {
  const rec = useFoodProfile.getState().record;
  if (!rec) return { result: 'none' };

  // §8.3: read first; a profile cleared elsewhere drops this device's pending answers
  let server: FoodProfile | null;
  try {
    server = readFoodProfile(await api(FOOD_PROFILE_PATH));
  } catch (e) {
    return notSent(e, onForbidden);
  }
  if (server === null && useFoodProfile.getState().copy.synced) {
    clearFoodProfileLocal();
    return { result: 'cleared', seq: rec.seq };
  }

  const body = { ...rec.patch, ...(rec.finished ? { finished: true } : {}) };
  let raw: unknown;
  try {
    raw = await api(FOOD_PROFILE_PATH, { method: 'PATCH', body: JSON.stringify({ data: body }) });
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'invalid' && e.status === 400) {
      dropSent(rec, true);
      useFoodProfile.setState({ rejected: e.issues ?? [] });
      keepServer(server);
      return { result: 'invalid', issues: e.issues ?? [], seq: rec.seq };
    }
    return notSent(e, onForbidden);
  }
  // Acknowledged. An answer that doesn't parse is still a save: the server's copy with the patch on it
  const saved = readFoodProfile(raw) ?? { ...(server ?? EMPTY_PROFILE), ...rec.patch };
  dropSent(rec, false);
  keepServer(saved);
  return { result: 'sent', seq: rec.seq };
}

let flight: Promise<FoodFlushDetail> | null = null;
/** A Clear in progress: a flush waits for it, so no PATCH lands after its DELETE. */
let clearing: Promise<boolean> | null = null;

/**
 * Sends the pending patch (see the header). Single-flight. Call with a guarded api (a sync run).
 * While a Clear is running it waits for it first: after a Clear that worked there's nothing left to
 * send, and after one that failed the answers are sent as usual.
 */
export function flushFoodProfile(api: Api, onForbidden?: () => void): Promise<FoodFlushDetail> {
  if (!flight) {
    const before = clearing ? clearing.then(() => undefined, () => undefined) : Promise.resolve();
    const p = before.then(() => send(api, onForbidden)).finally(() => {
      if (flight === p) flight = null;
    });
    flight = p;
  }
  return flight;
}

/**
 * Reads the server's copy (opening the form or Settings). With no pending patch it replaces the
 * copy; a null answer while this device had synced one means it was cleared elsewhere. With a
 * pending patch the next flush decides (§8.3). Returns false when it couldn't read.
 */
export async function refreshFoodProfile(api: Api): Promise<boolean> {
  let server: FoodProfile | null;
  try {
    server = readFoodProfile(await api(FOOD_PROFILE_PATH));
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return false;
  }
  if (useFoodProfile.getState().record) {
    if (server) keepServer(server);
    return true;
  }
  if (server) keepServer(server);
  else clearFoodProfileLocal();
  return true;
}

/**
 * "Clear my answers" (§4): needs the network. `DELETE` hard-deletes the row; then the copy and
 * any pending patch go too, and this device counts as never synced (its next answers start a new
 * profile). Returns false when it couldn't reach the server; nothing changed then.
 */
export async function clearFoodProfile(api: Api): Promise<boolean> {
  // A flush already sending finishes first: its PATCH landing after the DELETE would bring back a
  // partial profile (Done, then a quick Clear)
  while (flight) await flight.then(() => undefined, () => undefined);
  const p = (async () => {
    try {
      await api(FOOD_PROFILE_PATH, { method: 'DELETE' });
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return false;
    }
    clearFoodProfileLocal();
    return true;
  })();
  clearing = p;
  try {
    return await p;
  } finally {
    if (clearing === p) clearing = null;
  }
}

/** The sync step (data/useSyncTriggers.ts): sends a pending patch only on a server with the type (§6). */
export async function flushFoodProfileIfOn(api: Api, onForbidden?: () => void): Promise<FoodFlushDetail> {
  if (!serverHasFoodProfile() || !useFoodProfile.getState().record) return { result: 'none' };
  return flushFoodProfile(api, onForbidden);
}
