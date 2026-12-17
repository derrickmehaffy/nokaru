/**
 * Live sessions outside the screen (mcp-live-gym.md §2, §4): the coalesced outbox (the newest
 * snapshot only, results before closes), the 409 answers, sign-out, and another account's wipe.
 */
import Storage from 'expo-sqlite/kv-store';
import { ApiError } from '@/api/client';
import { useAppConfig } from '@/features/appConfig/appConfig';

import { clearGymAccountState } from '../../accountState';
import { DRAFT_KEY, loadDraft, saveDraft } from '../../draft';
import { enqueueDelete, enqueuePut, enqueueResults, flushLive, LIVE_OUTBOX_KEY, liveOutboxPending, onPutAnswer, type PutAnswer } from '../outbox';
import { buildSnapshot } from '../snapshot';
import { endLiveForSignOut, publishDraft, resetLiveState, voiceOn } from '../session';
import { createFakeLiveServer, liveDraft, OTHER_SESSION, SESSION, setDone, T0, uuid, type FakeLiveServer } from '../testing';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

let server: FakeLiveServer;
const snap = (version: number, session = SESSION) => buildSnapshot(liveDraft({ clientId: session }), { version, units: 'lb', now: T0 })!;

beforeEach(() => {
  server = createFakeLiveServer();
  resetLiveState();
  useAppConfig.setState({ liveCommands: true });
});
afterEach(() => {
  useAppConfig.setState({ liveCommands: false });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(LIVE_OUTBOX_KEY);
});

describe('the outbox', () => {
  it('offline, only the newest snapshot is kept and sent', async () => {
    server.state.offline = true;
    enqueuePut(snap(0));
    await flushLive(server.api);
    enqueuePut(snap(1));
    enqueuePut(snap(2));
    await flushLive(server.api);
    expect(liveOutboxPending()).toBe(true);
    server.state.offline = false;
    server.state.calls = [];
    await flushLive(server.api);
    expect(server.state.calls.map((c) => [c.method, (c.body as { version?: number })?.version])).toEqual([['PUT', 2]]);
    expect(liveOutboxPending()).toBe(false);
  });

  it('results go before the snapshot, and a close after both; a close drops its own queued snapshot', async () => {
    server.add(setDone(1, { exerciseId: 'leg-press', setIndex: 10 }));
    enqueuePut(snap(0));
    enqueueResults([{ clientId: uuid(1), result: { status: 'applied' } }]);
    enqueueDelete(SESSION);
    await flushLive(server.api);
    expect(server.state.calls.map((c) => c.method)).toEqual(['POST', 'DELETE']);
    expect(server.statusOf(uuid(1))?.status).toBe('applied');
  });

  it('a result posted twice keeps the first (the server: first write wins); a 404 is dropped, not retried', async () => {
    server.add(setDone(1, { exerciseId: 'leg-press', setIndex: 10 }));
    enqueueResults([{ clientId: uuid(1), result: { status: 'applied' } }, { clientId: uuid(9), result: { status: 'refused', refusal: 'invalid' } }]);
    await flushLive(server.api);
    expect(liveOutboxPending()).toBe(false);
  });

  it('409 stale_snapshot: dropped, and said (session.ts sends a published one again past it); 409 held_by_other_session: said once to listeners', async () => {
    const heard: PutAnswer[] = [];
    const off = onPutAnswer((a) => heard.push(a));
    await (async () => {
      enqueuePut(snap(5));
      await flushLive(server.api);
      enqueuePut(snap(3));
      await flushLive(server.api);
      // Queued here, not published this run: nothing to send again
      expect(heard).toEqual([{ session: SESSION, voice: true }, { session: SESSION, stale: true, version: 3 }]);
      expect(liveOutboxPending()).toBe(false);
      // A session opened later holds it: an older one is refused
      server.state.snapshot = { ...snap(0, OTHER_SESSION), openedAt: new Date(T0 + 60_000).toISOString() };
      enqueuePut(snap(6));
      await flushLive(server.api);
      expect(heard[2]).toEqual({ session: SESSION, held: true });
      expect(voiceOn(SESSION)).toBe(false);
    })().finally(off);
  });

  it('held while the gym day is closed: the stored draft says so, and never publishes again', async () => {
    const d = liveDraft();
    saveDraft({ ...d, live: { version: 0 } });
    server.state.snapshot = { ...snap(0, OTHER_SESSION), openedAt: new Date(T0 + 60_000).toISOString() };
    enqueuePut(snap(1));
    await flushLive(server.api);
    const stored = loadDraft()!;
    expect(stored.live?.held).toBe(true);
    expect(publishDraft(stored, { units: 'lb', now: T0 })).toBe(stored);
  });

  it('a 500 keeps everything for later', async () => {
    server.state.failNext = new ApiError('server', { status: 503 });
    enqueuePut(snap(0));
    await flushLive(server.api);
    expect(liveOutboxPending()).toBe(true);
  });
});

describe('publishDraft', () => {
  it('versions from 0, +1 only when the snapshot changes; nothing with the flag off', () => {
    const d = liveDraft();
    const a = publishDraft(d, { units: 'lb', now: T0 });
    expect(a.live?.version).toBe(0);
    expect(publishDraft(a, { units: 'lb', now: T0 })).toBe(a);
    useAppConfig.setState({ liveCommands: false });
    const off = liveDraft({ clientId: OTHER_SESSION });
    expect(publishDraft(off, { units: 'lb', now: T0 })).toBe(off);
  });
});

describe('sign-out', () => {
  it("refuses the session's pending commands and closes its snapshot while the token works", async () => {
    const d = liveDraft();
    saveDraft({ ...d, live: { version: 3, results: { [uuid(2)]: { status: 'applied' } } } });
    server.state.snapshot = snap(3);
    server.add(setDone(1, { exerciseId: 'leg-press', setIndex: 10 }));
    server.add(setDone(2, { exerciseId: 'leg-press', setIndex: 11 }));
    await endLiveForSignOut(server.api);
    expect(server.statusOf(uuid(1))).toEqual({ status: 'refused', refusal: 'session_closed' });
    // One the phone had applied (its POST lost) is answered as applied, not closed
    expect(server.statusOf(uuid(2))).toEqual({ status: 'applied', refusal: null });
    expect(server.state.snapshot).toBeNull();
    expect(liveOutboxPending()).toBe(false);
    // The draft itself stays: it's this account's
    expect(loadDraft()?.clientId).toBe(SESSION);
  });

  it('offline: nothing is left queued for the next account', async () => {
    saveDraft({ ...liveDraft(), live: { version: 0 } });
    server.state.offline = true;
    await endLiveForSignOut(server.api);
    expect(liveOutboxPending()).toBe(false);
  });

  it('nothing to do for a session that never published', async () => {
    saveDraft(liveDraft());
    await endLiveForSignOut(server.api);
    expect(server.state.calls).toEqual([]);
  });

  it("another account's wipe clears the live outbox", () => {
    enqueuePut(snap(0));
    clearGymAccountState();
    expect(liveOutboxPending()).toBe(false);
  });
});

describe('the snapshot version only goes up (QA 1 on #803)', () => {
  const input = { units: 'lb' as const, now: T0 };
  /** The draft with a set ticked on its leg press (a change that publishes). */
  const ticked = (d = liveDraft(), row = 1) => {
    const x = d.exercises['leg-press'];
    return { ...d, exercises: { ...d.exercises, 'leg-press': { ...x, sets: x.sets.map((s, i) => (i === row ? { ...s, done: true, doneAt: T0 + 60_000 } : s)) } } };
  };

  it('a draft whose version went back still publishes past the highest given this run', async () => {
    const first = publishDraft(liveDraft(), input);
    expect(first.live?.version).toBe(0);
    const second = publishDraft(ticked(first), input);
    expect(second.live?.version).toBe(1);
    // A draft write that lost the bump (the poll's draft from before its await): version 0 again
    const lost = { ...ticked(first, 2), live: { ...second.live, version: 0 } };
    const third = publishDraft(lost, input);
    expect(third.live?.version).toBe(2);
    await flushLive(server.api);
    expect(server.state.snapshot?.version).toBe(2);
    expect(server.state.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('nothing new to send: a draft whose version went back gets the highest again', () => {
    const first = publishDraft(liveDraft(), input);
    const second = publishDraft(ticked(first), input);
    const lost = { ...second, live: { ...second.live, version: 0 } };
    expect(publishDraft(lost, input).live?.version).toBe(1);
  });

  it('a 409 stale_snapshot (the server holds a newer version): sent again past it, so the server never keeps the old snapshot', async () => {
    saveDraft(liveDraft());
    // The server holds version 40 of this session (a version lost before a restart)
    server.state.snapshot = { ...snap(40), queue: [] };
    const d = publishDraft(ticked(liveDraft()), input);
    expect(d.live?.version).toBe(0);
    await flushLive(server.api);
    await flushLive(server.api);
    // Sent again past the stale version, with the phone's content
    expect(server.state.snapshot?.version).toBeGreaterThan(40);
    expect(server.state.snapshot?.queue.length).toBeGreaterThan(0);
    // The stored draft starts past it after a restart
    expect(loadDraft()!.live!.version!).toBe(server.state.snapshot!.version);
    // And the next change goes past it too
    const next = publishDraft({ ...ticked(d, 2), live: { ...d.live, version: 0 } }, input);
    expect(next.live!.version!).toBeGreaterThan(server.state.snapshot!.version);
  });
});
