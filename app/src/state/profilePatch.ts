/**
 * The offline profile patch (plan K6; follow-up 3). The profile isn't an outbox entity: it is one
 * row per account, written whole with `PUT /api/me/profile`. A change is kept here as ONE
 * coalesced pending patch in the kv-store (`profile.pendingPatch`) and shows in the local profile
 * at once (state/profile.ts puts the patch on top of the server's copy).
 *
 * Sending (`flushProfilePatch`): fetch the profile fresh (`GET /api/me`), merge the patch over it
 * and PUT the FULL ProfileInput. The server parses the whole ProfileInput and sets a field that is
 * left out to null (favoriteRecipes to []), so a body of only the changed fields would be refused
 * or would wipe data. medicationMode and its start date are not ProfileInput fields: the server
 * keeps them. With no server profile yet (setup), the patch must be a full ProfileInput itself.
 *
 * A patch can carry check-in answers that wait for it (`PendingCheckIn`, features/checkin): the
 * check-in rule is "nothing recorded until saved", so an accepted offer is recorded only once the
 * server has acknowledged the PUT. The patch and its answers are one kv write, so a kill between
 * queue and flush loses neither. After the acknowledgement the answers are recorded FIRST and the
 * patch cleared after: a kill in between re-sends the same PUT and re-records the same answer
 * (both idempotent), never a recorded answer without its saved profile.
 *
 * Outcomes:
 * - 'sent': acknowledged; the answers are recorded and the patch cleared (a change queued while it
 *   was on the wire is kept for the next flush).
 * - 'none': nothing pending.
 * - 'offline': not sent and KEPT (offline, a 5xx, a 403, a 401, an unexpected /api/me answer).
 *   A 401 also marks the session expired, like the outbox: sync pauses until the next sign-in.
 * - 'invalid': refused (a 400, or the merged body fails the shared ProfileInput). The patch and
 *   its answers are DISCARDED (an invalid patch would block every later change) and the local
 *   profile goes back to the server's. The issues are kept in `useProfilePatch.rejected` for the
 *   screen that queued it; the screen keeps the user's input.
 *   A change queued while the refused PUT was on the wire is kept (what it changed, and its
 *   answers); only the sent answers count as rejected.
 *
 * Kept across sign-out and a 401, like the outbox (PM ruling, deviating from plan L5), and counted
 * as one unsynced entry; cleared with every account wipe (auth/accountGuard.ts discard,
 * features/settings/serverSwitch.ts).
 */
import { Profile, ProfileInput, type ProfileInput as ProfileInputT } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

import { ApiError, type ApiErrorKind } from '../api/client';
import { MeResponseSchema } from '../auth/schemas';
import type { Api } from '../data/sync';
import { PROFILE_PATCH_KEY, setProfile, useProfile } from './profile';
import { useSession } from './session';

export { PROFILE_PATCH_KEY };
/** kv key of the last seq handed out: seq never restarts, not even after a send or a clear. */
export const PROFILE_PATCH_SEQ_KEY = 'profile.pendingPatchSeq';

export type ProfilePatch = Partial<ProfileInputT>;

/**
 * A check-in answer that waits for the patch (features/checkin/profileSync.ts records it).
 * `answer` is written over the week's row; `base` is the rest of the row, used only when the week
 * has no row yet at that point.
 */
export interface PendingCheckIn {
  weekOf: string;
  /** Which card asked: the sheet shows that card as pending ('steps': the steps target, K6). */
  card: 'fast' | 'offer' | 'steps';
  base: Record<string, unknown>;
  answer: Record<string, unknown>;
  /** Failed attempts to record it after the change was saved (dropped after the 5th). */
  attempts?: number;
}

/** What `onSent` did with the answers: kept for a retry, or refused for good (with the issues). */
export interface RecordOutcome {
  keep: PendingCheckIn[];
  rejected: PendingCheckIn[];
  issues: unknown[];
}

export interface PatchRecord {
  v: 1;
  /** Bumped by every queue: a flush clears only what it sent. */
  seq: number;
  patch: ProfilePatch;
  checkIns: PendingCheckIn[];
  /**
   * Sent only when the server has no profile yet (setup's `targetsVersion: 2`, targets-v2.md §2):
   * dropped when the patch goes over an existing profile.
   */
  ifNew?: ProfilePatch;
}

export interface Rejected {
  issues: unknown[];
  /** The answers that were waiting for the refused patch (not recorded). */
  checkIns: PendingCheckIn[];
}

interface ProfilePatchStore {
  /** The pending patch, or null. */
  record: PatchRecord | null;
  /** The last refused patch, until the next queue or clear. */
  rejected: Rejected | null;
}

function readRecord(): PatchRecord | null {
  try {
    const raw = Storage.getItemSync(PROFILE_PATCH_KEY);
    if (!raw) return null;
    const r = JSON.parse(raw) as Partial<PatchRecord>;
    if (!r || typeof r !== 'object' || typeof r.seq !== 'number' || !r.patch || typeof r.patch !== 'object') return null;
    const ifNew = r.ifNew && typeof r.ifNew === 'object' && Object.keys(r.ifNew).length > 0 ? r.ifNew : undefined;
    return { v: 1, seq: r.seq, patch: r.patch, checkIns: Array.isArray(r.checkIns) ? r.checkIns : [], ...(ifNew ? { ifNew } : {}) };
  } catch (e) {
    console.warn('profilePatch: could not read the pending patch', e);
    return null;
  }
}

export const useProfilePatch = create<ProfilePatchStore>()(() => ({ record: readRecord(), rejected: null }));

/** Persists `rec` (null removes it). Throws when the kv write fails. */
function write(rec: PatchRecord | null): void {
  if (rec) Storage.setItemSync(PROFILE_PATCH_KEY, JSON.stringify(rec));
  else Storage.removeItemSync(PROFILE_PATCH_KEY);
  useProfilePatch.setState({ record: rec });
}

let lastSeq = 0;

/** The next seq: higher than any handed out before (kv, memory, the pending record). */
function nextSeq(prev: PatchRecord | null): number {
  let stored = 0;
  try {
    stored = Number(Storage.getItemSync(PROFILE_PATCH_SEQ_KEY)) || 0;
  } catch {
    // unreadable: the other sources still count
  }
  lastSeq = Math.max(lastSeq, stored, prev?.seq ?? 0) + 1;
  return lastSeq;
}

/**
 * Queues `patch` (coalesced over any pending one: newer fields win) with an optional check-in
 * answer that waits for it, and applies it to the local profile at once. One kv write holds both.
 * Returns the record's seq (a flush answers the seq it sent: compare to know whether it carried
 * this change). Throws when the patch can't be persisted; then nothing has changed.
 */
export function queueProfilePatch(patch: ProfilePatch, opts: { checkIn?: PendingCheckIn; ifNew?: ProfilePatch } = {}): number {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as ProfilePatch;
  const prev = readRecord();
  const seq = nextSeq(prev);
  Storage.setItemSync(PROFILE_PATCH_SEQ_KEY, String(seq));
  write({
    v: 1,
    seq,
    patch: { ...prev?.patch, ...defined },
    checkIns: [...(prev?.checkIns ?? []), ...(opts.checkIn ? [opts.checkIn] : [])],
    ...(prev?.ifNew || opts.ifNew ? { ifNew: { ...prev?.ifNew, ...opts.ifNew } } : {}),
  });
  useProfilePatch.setState({ rejected: null });
  // The patch is persisted first: a kill before this line still shows it (state/profile.ts read())
  const current = useProfile.getState().profile;
  if (current) setProfile(current);
  return seq;
}

/**
 * 1 while a patch (or an answer kept for it) waits to be sent, else 0: it counts as one unsynced
 * entry wherever the outbox is counted (sign-out, the account guard, the server switch).
 */
export function pendingPatchCount(): 0 | 1 {
  return readRecord() ? 1 : 0;
}

/** Forgets the pending patch and its answers (sign-out, account wipe, dev sample removal). */
export function clearProfilePatch(): void {
  try {
    Storage.removeItemSync(PROFILE_PATCH_KEY);
  } catch {
    // nothing stored
  }
  useProfilePatch.setState({ record: null, rejected: null });
}

/**
 * The full ProfileInput: the profile's writable fields with `patch` on top (unvalidated).
 * `targetsVersion` is never copied from `p` (targets-v2.md §2): a device that fetched null before
 * another device's update landed would send null and put the user back on version 1. It's sent only
 * when the patch carries it; a PUT that leaves it out keeps the stored value.
 */
export function profileInputOf(p: Profile, patch: ProfilePatch): Record<string, unknown> {
  return {
    heightCm: p.heightCm,
    birthDate: p.birthDate,
    activityLevel: p.activityLevel,
    goalWeightKg: p.goalWeightKg,
    startWeightKg: p.startWeightKg,
    startDate: p.startDate,
    calorieTarget: p.calorieTarget,
    proteinTargetG: p.proteinTargetG,
    stepsTarget: p.stepsTarget,
    units: p.units,
    timezone: p.timezone,
    theme: p.theme,
    favoriteRecipes: p.favoriteRecipes ?? [],
    formulaBasis: p.formulaBasis ?? p.sex,
    ...patch,
  };
}

export type ProfileFlushResult = 'sent' | 'none' | 'offline' | 'invalid';

export interface ProfileFlushDetail {
  result: ProfileFlushResult;
  /** Why it wasn't sent ('offline'). */
  kind?: ApiErrorKind;
  /** What was refused ('invalid'): zod issues, the server's or the client-side check's. */
  issues?: unknown[];
  /** The seq of the record this flush sent ('sent', 'invalid'): older than a queue's, it didn't carry it. */
  seq?: number;
  /** The saved profile ('sent'), when the answer (or the fresh copy) gave one. */
  profile?: Profile | null;
}

export interface ProfileFlushOptions {
  /**
   * Called once the PUT is acknowledged and before the patch is cleared, with what was sent:
   * records its check-in answers and says which to keep (a transient failure: retried by the
   * next flush, with no request, since the change itself was saved) and which were refused for
   * good (moved to `rejected`). Without it the answers stay queued for a flush that has one.
   */
  onSent?: (sent: PatchRecord) => RecordOutcome | void;
  /** A 403 with a token: re-fetch /api/me (handleForbidden), as the outbox does. */
  onForbidden?: () => void;
}

/** Keep the patch and say why (a non-ApiError is a bug or an abort: it propagates). */
function notSent(e: unknown, opts: ProfileFlushOptions): ProfileFlushDetail {
  if (!(e instanceof ApiError)) throw e;
  // A 401 pauses sync like the outbox does (the gate signs in again; the patch waits)
  if (e.kind === 'unauthorized') useSession.getState().setExpired(true);
  // A 403: the role may have changed; the outbox's caller re-fetches /api/me, so does this one
  if (e.kind === 'forbidden') opts.onForbidden?.();
  return { result: 'offline', kind: e.kind };
}

const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

/**
 * Refused: discard what was sent and its answers, put the server's profile back, keep the issues.
 * A change queued while the PUT was on the wire survives (FU3 review 3): a field it set to a new
 * value, a field the refused patch didn't have, and its answers. Only the sent answers are
 * rejected.
 */
function refuse(sent: PatchRecord, fresh: Profile | null, issues: unknown[]): ProfileFlushDetail {
  const now = readRecord();
  let keep: PatchRecord | null = null;
  if (now && now.seq !== sent.seq) {
    const sentPatch = sent.patch as Record<string, unknown>;
    const patch = Object.fromEntries(
      Object.entries(now.patch).filter(([k, v]) => !(k in sentPatch) || !same(v, sentPatch[k])),
    ) as ProfilePatch;
    const checkIns = now.checkIns.slice(sent.checkIns.length);
    if (Object.keys(patch).length > 0 || checkIns.length > 0) keep = { ...now, patch, checkIns };
  }
  try {
    write(keep);
  } catch (e) {
    console.warn('profilePatch: could not discard the refused patch', e);
  }
  useProfilePatch.setState({ rejected: { issues, checkIns: sent.checkIns } });
  // The server's copy, with what survived on top (state/profile.ts)
  if (fresh) setProfile(fresh, { fromServer: true });
  return { result: 'invalid', issues, seq: sent.seq };
}

/**
 * After an acknowledged PUT: drop what was sent, keep a change queued meanwhile and the answers
 * that failed to record (`failed`).
 */
function clearSent(sent: PatchRecord, recorded: boolean, failed: readonly PendingCheckIn[]): void {
  const now = readRecord();
  if (!now) return;
  const left = recorded ? [...failed, ...now.checkIns.slice(sent.checkIns.length)] : now.checkIns;
  try {
    if (now.seq === sent.seq) write(left.length ? { ...now, patch: {}, checkIns: left, ifNew: undefined } : null);
    // A newer change arrived while this one was on the wire: it holds the newer values, keep it
    else write({ ...now, checkIns: left });
  } catch (e) {
    console.warn('profilePatch: could not clear the sent patch (it is sent again, harmlessly)', e);
  }
}

/** The change is saved: record its answers, then drop what was sent (keeping what must be retried). */
function acknowledge(rec: PatchRecord, opts: ProfileFlushOptions): void {
  const out = opts.onSent?.(rec);
  clearSent(rec, opts.onSent !== undefined, out ? out.keep : []);
  if (out && out.rejected.length > 0) useProfilePatch.setState({ rejected: { issues: out.issues, checkIns: out.rejected } });
}

async function send(api: Api, opts: ProfileFlushOptions): Promise<ProfileFlushDetail> {
  const rec = readRecord();
  if (!rec) return { result: 'none' };
  // Nothing left to change (only answers kept after an acknowledged PUT): no GET, no PUT (minor A)
  if (Object.keys(rec.patch).length === 0) {
    acknowledge(rec, opts);
    return { result: 'sent', profile: null, seq: rec.seq };
  }

  // A fresh copy first, so a field changed on another device isn't sent back stale
  let fresh: Profile | null;
  try {
    const me = MeResponseSchema.safeParse(await api('/api/me'));
    if (!me.success) return { result: 'offline', kind: 'server' };
    if (me.data.profile == null) fresh = null;
    else {
      const p = Profile.safeParse(me.data.profile);
      if (!p.success) return { result: 'offline', kind: 'server' };
      fresh = p.data;
    }
  } catch (e) {
    return notSent(e, opts);
  }

  const body = ProfileInput.safeParse(fresh ? profileInputOf(fresh, rec.patch) : { ...rec.ifNew, ...rec.patch });
  if (!body.success) return refuse(rec, fresh, body.error.issues);

  let raw: unknown;
  try {
    raw = await api('/api/me/profile', { method: 'PUT', body: JSON.stringify({ data: body.data }) });
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'invalid' && e.status === 400) return refuse(rec, fresh, e.issues ?? []);
    return notSent(e, opts);
  }

  // Acknowledged. An answer that doesn't parse is still a save: the fresh copy with the body on it.
  const answered = Profile.safeParse(raw);
  const guess = fresh ? Profile.safeParse({ ...fresh, ...body.data }) : null;
  const profile = answered.success ? answered.data : guess?.success ? guess.data : null;
  acknowledge(rec, opts);
  if (profile) setProfile(profile);
  return { result: 'sent', profile, seq: rec.seq };
}

let flight: Promise<ProfileFlushDetail> | null = null;

/** `flushProfilePatch` with the reason and the issues. Single-flight. */
export function flushProfilePatchDetailed(api: Api, opts: ProfileFlushOptions = {}): Promise<ProfileFlushDetail> {
  if (!flight) {
    const p = send(api, opts).finally(() => {
      if (flight === p) flight = null;
    });
    flight = p;
  }
  return flight;
}

/** Sends the pending patch (see the header). Never sends only the changed fields. */
export async function flushProfilePatch(api: Api, opts: ProfileFlushOptions = {}): Promise<ProfileFlushResult> {
  return (await flushProfilePatchDetailed(api, opts)).result;
}
