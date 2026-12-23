/**
 * Live gym logging's session steps (mcp-live-gym.md §2, §4), outside React: publishing a draft,
 * polling and applying, and closing a session at Finish, discard and sign-out. The gym day wires
 * them in useLiveVoice.ts. All of it runs only with app-config `liveCommands: true`.
 */
import { ClientId, type LiveSnapshot } from '@nokaru/shared';

import { serverHasLiveCommands, serverHasLiveLiftUnit, serverHasLiveRateSet, serverHasLiveVariant, serverHasSupersets, serverHasVoiceControl } from '@/features/appConfig/appConfig';
import { loadDraft, saveDraft, type GymDraft, type LiveResult } from '../draft';
import { liveApi, type LiveApi } from './api';
import { applyLiveCommands, type ApplyContext, type ApplyOutcome } from './apply';
import { clearLiveOutbox, enqueueDelete, enqueuePut, enqueueResults, flushLive, onPutAnswer } from './outbox';
import { buildSnapshot, snapshotKey, stampLiveKeys, type SnapshotInput } from './snapshot';

/** How long Finish, discard and sign-out wait on the server before going ahead without it. */
export const LIVE_WAIT_MS = 4_000;

/** Resolves with `p`, or with `fallback` after `ms` (the step never hangs on a slow server). */
export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(fallback);
      },
    );
  });
}

/** Whether the session published a snapshot (only then is there anything to close). */
export const published = (d: Pick<GymDraft, 'live'>): boolean => d.live?.version !== undefined;

// --- voice, per session, from the last PUT's answer --------------------------------------------

const voiceBySession = new Map<string, boolean>();
const voiceListeners = new Set<() => void>();
onPutAnswer((a) => {
  // Stale: the snapshot goes again past the server's version; voice is as it was
  if ('stale' in a) {
    resendPastStale(a.session, a.version);
    return;
  }
  if ('voice' in a) voiceBySession.set(a.session, a.voice);
  else voiceBySession.delete(a.session);
  for (const l of [...voiceListeners]) l();
  // A later session took over while the gym day isn't open: the stored draft says so, so it never
  // publishes again (the open screen also hears it through onPutAnswer).
  if ('held' in a) {
    const stored = loadDraft();
    if (stored?.clientId === a.session && !stored.live?.held) saveDraft({ ...stored, live: { ...stored.live, held: true } });
  }
});

/** The last PUT for this session said `voice: true`. */
export const voiceOn = (session: string): boolean => voiceBySession.get(session) === true;
export function onVoiceChange(l: () => void): () => void {
  voiceListeners.add(l);
  return () => void voiceListeners.delete(l);
}

// --- publishing --------------------------------------------------------------------------------

const lastKey = new Map<string, string>();
/** The last snapshot queued per session this run (sent again past a stale version). */
const lastSnapshot = new Map<string, LiveSnapshot>();
/**
 * The highest version given per session this run. Versions only go up, whatever the draft's copy
 * says: a draft write that lost a bump (a poll's draft from before its await, or a publish dropped
 * when the draft changed meanwhile) once made the next PUT older than the server's, a 409 the outbox
 * dropped, and voice then logged against the old snapshot (QA 1 on #803).
 */
const versions = new Map<string, number>();

/**
 * How far past a stale version the snapshot goes again. The server doesn't say what it holds; a
 * version lost before a restart is at most a few behind, and each 409 jumps again.
 */
export const STALE_VERSION_JUMP = 100;

function resendPastStale(session: string, sentVersion: number): void {
  const snapshot = lastSnapshot.get(session);
  const version = Math.max(versions.get(session) ?? -1, sentVersion) + STALE_VERSION_JUMP;
  versions.set(session, version);
  if (!snapshot || snapshot.version > sentVersion) return;
  const again = { ...snapshot, version };
  lastSnapshot.set(session, again);
  // The stored draft keeps the version too, so a restart starts past it
  const stored = loadDraft();
  if (stored?.clientId === session && (stored.live?.version ?? -1) < version) saveDraft({ ...stored, live: { ...stored.live, version } });
  enqueuePut(again);
}

/** The version for the next snapshot of `d`: one past both the draft's and this run's highest. */
function nextVersion(d: GymDraft): number {
  return Math.max(d.live?.version ?? -1, versions.get(d.clientId) ?? -1) + 1;
}

/**
 * Queue the draft's snapshot when it differs from the last one published this run (the version
 * alone never counts: bumping it is itself a draft change). Returns the draft with its new version,
 * or `d` itself when nothing is to be sent: the flag off, another session holds voice, or no change.
 * The caller keeps the returned draft (the version survives a restart) and flushes.
 */
export function publishDraft(d: GymDraft, input: Omit<SnapshotInput, 'version'>): GymDraft {
  if (!serverHasLiveCommands() || d.live?.held) return d;
  // Each row's key is given once and kept in the draft (snapshot.ts stampLiveKeys)
  const stamped = stampLiveKeys(d);
  const version = nextVersion(stamped);
  // With voice control part 2 on the server, the snapshot says what this build applies and lists the
  // added lifts (mcp-voice-control.md §2, §9); an older server's strict schema would refuse that.
  // A mixed slot's `variant` only to a server that says it takes it (app-config `liveVariant`); an older one refuses it
  const snapshot = buildSnapshot(stamped, { ...input, version, voiceControl: serverHasVoiceControl(), variants: serverHasLiveVariant(), liftUnit: serverHasLiveLiftUnit(), rateSet: serverHasLiveRateSet(), supersets: serverHasSupersets() });
  if (!snapshot) return d;
  const key = snapshotKey(snapshot);
  if (lastKey.get(d.clientId) === key) {
    // Nothing new to send; a draft whose version went back is set right again
    const highest = versions.get(d.clientId);
    return highest !== undefined && (stamped.live?.version ?? -1) < highest ? { ...stamped, live: { ...stamped.live, version: highest } } : stamped;
  }
  lastKey.set(d.clientId, key);
  versions.set(d.clientId, version);
  lastSnapshot.set(d.clientId, snapshot);
  enqueuePut(snapshot);
  return { ...stamped, live: { ...stamped.live, version } };
}

// --- polling -----------------------------------------------------------------------------------

/**
 * One poll: the session's pending commands, applied to the draft as it is when they arrive
 * (`current()`), their results queued and sent. Null when nothing could be read (offline, an
 * error): nothing changes. The caller keeps the new draft and republishes.
 */
export async function pollLive(session: string, current: () => GymDraft, ctx: () => ApplyContext, api: LiveApi = liveApi): Promise<ApplyOutcome | null> {
  let raw: unknown[];
  try {
    raw = await api.pending(session);
  } catch {
    return null;
  }
  const d = current();
  if (d.clientId !== session || raw.length === 0) return null;
  // Sets are logged as the snapshot named them: as their variant only when the server takes `variant`
  const out = applyLiveCommands(d, raw, { ...ctx(), variants: serverHasLiveVariant() });
  enqueueResults(out.posts);
  return out;
}

// --- closing -----------------------------------------------------------------------------------

/** Finish saved the session: its snapshot goes (the server refuses what's still pending: session_closed). */
export function closeLiveSession(d: GymDraft, api: LiveApi = liveApi): Promise<void> {
  if (!published(d)) return Promise.resolve();
  lastKey.delete(d.clientId);
  lastSnapshot.delete(d.clientId);
  versions.delete(d.clientId);
  voiceBySession.delete(d.clientId);
  enqueueDelete(d.clientId);
  return flushLive(api);
}

/** Every pending command's id, best effort (empty when it can't be read). */
async function pendingIds(session: string, api: LiveApi): Promise<string[]> {
  try {
    const raw = await api.pending(session);
    return raw.flatMap((c) => {
      const id = ClientId.safeParse((c as { clientId?: unknown } | null)?.clientId);
      return id.success ? [id.data] : [];
    });
  } catch {
    return [];
  }
}

const closed: LiveResult = { status: 'refused', refusal: 'session_closed' };

/** Discard: every pending command is refused (session_closed), then the snapshot goes. */
export async function discardLiveSession(d: GymDraft, api: LiveApi = liveApi): Promise<void> {
  if (!published(d)) return;
  const ids = await within(pendingIds(d.clientId, api), LIVE_WAIT_MS, []);
  // Refused here only if the phone hadn't answered it already (a lost POST is re-sent as it was)
  enqueueResults(ids.map((clientId) => ({ clientId, result: d.live?.results?.[clientId] ?? closed })));
  await closeLiveSession(d, api);
}

/**
 * Sign-out (contract §4): the open session's pending commands are refused and its snapshot goes,
 * while the token still works. Call it before the server sign-out. Waits at most LIVE_WAIT_MS; the
 * draft itself stays (it's this account's, and resumes when it signs in again).
 */
export async function endLiveForSignOut(api: LiveApi = liveApi): Promise<void> {
  const d = loadDraft();
  if (!d || !published(d) || !serverHasLiveCommands()) return;
  await within(discardLiveSession(d, api), LIVE_WAIT_MS, undefined);
  // Whatever couldn't go now never goes with another account's token.
  clearLiveOutbox();
}

/** Another account's data was wiped (gym/accountState.ts): nothing of this account's live state stays. */
export function resetLiveState(): void {
  clearLiveOutbox();
  lastKey.clear();
  lastSnapshot.clear();
  versions.clear();
  voiceBySession.clear();
}
