/**
 * Live publishing's own small outbox (mcp-live-gym.md §2: "one coalesced update, so an offline
 * phone sends only the newest snapshot"). Kept in kv, so a kill or a restart loses nothing:
 *  - `put`: the newest snapshot only (a newer one replaces it: the latest wins, and versions only
 *    grow, so coalescing never reorders);
 *  - `results`: each command's result, once per command (a re-poll's repeat replaces it);
 *  - `deletes`: the sessions to close (Finish, discard). Closing a session drops its queued snapshot.
 * Flushed results first, then the snapshot, then the closes, so a session is never closed before the
 * phone's answers for it are in. Why not the app's outbox (data/outbox.ts): that one is rows of
 * synced tables, each with a local row and a pull; a snapshot has neither, and is worth nothing once
 * a newer one exists.
 */
import Storage from 'expo-sqlite/kv-store';
import { LiveSnapshot } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import type { LiveResult } from '../draft';
import { liveApi, type LiveApi } from './api';

export const LIVE_OUTBOX_KEY = 'gym.live.outbox';

interface Outbox {
  put: LiveSnapshot | null;
  results: { clientId: string; result: LiveResult }[];
  deletes: string[];
}

const empty = (): Outbox => ({ put: null, results: [], deletes: [] });

function read(): Outbox {
  try {
    const raw = Storage.getItemSync(LIVE_OUTBOX_KEY);
    if (!raw) return empty();
    const v = JSON.parse(raw) as Partial<Outbox>;
    const put = v.put ? LiveSnapshot.safeParse(v.put) : null;
    return {
      put: put?.success ? put.data : null,
      results: Array.isArray(v.results) ? v.results.filter((r) => r && typeof r.clientId === 'string' && r.result && typeof r.result.status === 'string') : [],
      deletes: Array.isArray(v.deletes) ? v.deletes.filter((s): s is string => typeof s === 'string') : [],
    };
  } catch {
    return empty();
  }
}

function write(o: Outbox): void {
  try {
    if (!o.put && o.results.length === 0 && o.deletes.length === 0) Storage.removeItemSync(LIVE_OUTBOX_KEY);
    else Storage.setItemSync(LIVE_OUTBOX_KEY, JSON.stringify(o));
  } catch {
    // Only this run then: the next change queues again.
  }
}

/** Something is waiting to be sent. */
export function liveOutboxPending(): boolean {
  const o = read();
  return o.put !== null || o.results.length > 0 || o.deletes.length > 0;
}

/** The newest snapshot replaces any queued one. */
export function enqueuePut(snapshot: LiveSnapshot): void {
  const o = read();
  write({ ...o, put: snapshot });
}

export function enqueueResults(posts: readonly { clientId: string; result: LiveResult }[]): void {
  if (posts.length === 0) return;
  const o = read();
  const ids = new Set(posts.map((p) => p.clientId));
  write({ ...o, results: [...o.results.filter((r) => !ids.has(r.clientId)), ...posts] });
}

/** Close a session: its queued snapshot is dropped, and the close goes after the queued results. */
export function enqueueDelete(sessionClientId: string): void {
  const o = read();
  write({
    put: o.put?.sessionClientId === sessionClientId ? null : o.put,
    results: o.results,
    deletes: [...o.deletes.filter((s) => s !== sessionClientId), sessionClientId],
  });
}

/** Another account's: forget everything (gym/accountState.ts). */
export function clearLiveOutbox(): void {
  try {
    Storage.removeItemSync(LIVE_OUTBOX_KEY);
  } catch {
    // ignore
  }
}

/**
 * What a PUT came back with: voice on or off; another session holds voice (409 held_by_other_session);
 * or the server holds a newer version of this session (409 stale_snapshot: session.ts sends it again
 * past that version, so the server never keeps an old snapshot).
 */
export type PutAnswer = { session: string; voice: boolean } | { session: string; held: true } | { session: string; stale: true; version: number };
type Listener = (a: PutAnswer) => void;
const listeners = new Set<Listener>();

/** What each PUT answered (voice on or off, or another session holds voice logging). Returns unsubscribe. */
export function onPutAnswer(l: Listener): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
const emit = (a: PutAnswer) => {
  for (const l of [...listeners]) l(a);
};

/** Worth trying again later: no network, the server busy or down, signed out meanwhile. */
const retryable = (e: unknown) => !(e instanceof ApiError) || e.kind === 'offline' || e.kind === 'unauthorized' || e.kind === 'forbidden' || (e.kind === 'server' && e.status !== 404);

let inFlight: Promise<void> | null = null;

/**
 * Send what's queued, in order, until it's empty or a send must wait (offline, a 5xx): what's left
 * stays for the next flush. One at a time; a flush asked for meanwhile runs after it.
 */
export function flushLive(api: LiveApi = liveApi): Promise<void> {
  if (inFlight) return inFlight.then(() => flushLive(api));
  inFlight = (async () => {
    for (;;) {
      const o = read();
      if (o.results.length > 0) {
        const head = o.results[0];
        try {
          await api.result(head.clientId, head.result.status === 'applied' ? { status: 'applied' } : { status: 'refused', refusal: head.result.refusal ?? 'invalid' });
        } catch (e) {
          if (retryable(e)) return;
          // A 400 or a 404 (not this account's): nothing to retry.
        }
        const now = read();
        write({ ...now, results: now.results.filter((r) => !(r.clientId === head.clientId && r.result.status === head.result.status && r.result.refusal === head.result.refusal)) });
        continue;
      }
      if (o.put) {
        const sent = o.put;
        let answer: PutAnswer | null = null;
        try {
          const { voice } = await api.put(sent);
          answer = { session: sent.sessionClientId, voice };
        } catch (e) {
          if (retryable(e)) return;
          if (e instanceof ApiError && e.kind === 'conflict' && e.code === 'held_by_other_session') answer = { session: sent.sessionClientId, held: true };
          // stale_snapshot: the server holds a higher version of this session (QA 1 on #803: a version
          // lost before a restart). Dropped here; session.ts queues it again past that version.
          if (e instanceof ApiError && e.kind === 'conflict' && e.code === 'stale_snapshot') answer = { session: sent.sessionClientId, stale: true, version: sent.version };
          // A 400: never sendable. Dropped.
        }
        const now = read();
        // A newer snapshot queued meanwhile stays (unless another session now holds it).
        const newer = now.put !== null && JSON.stringify(now.put) !== JSON.stringify(sent);
        const heldHere = answer !== null && 'held' in answer && now.put?.sessionClientId === sent.sessionClientId;
        write({ ...now, put: newer && !heldHere ? now.put : null });
        if (answer) emit(answer);
        continue;
      }
      if (o.deletes.length > 0) {
        const session = o.deletes[0];
        try {
          await api.remove(session);
        } catch (e) {
          if (retryable(e)) return;
        }
        const now = read();
        write({ ...now, deletes: now.deletes.filter((s) => s !== session) });
        continue;
      }
      return;
    }
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Tests: wait for a flush in progress. */
export function liveFlushing(): Promise<void> {
  return inFlight ?? Promise.resolve();
}
