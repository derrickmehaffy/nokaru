/**
 * A session's gym is never lost (PM ruling, backfill). A session flushed while its
 * gym's create had failed goes to the server with gymId null; the device keeps the
 * gym's clientId in the local-only `gymClientId`, and when that gym's create later
 * succeeds the session is patched with the gym's documentId.
 * Also: a 400 `gym_not_found` on a session push is retried once with gymId null.
 */
import { eq } from 'drizzle-orm';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { enqueue, listFailedOps, listOps, retryFailedOp } from '@/data/outbox';
import { backfillRefs } from '@/data/refs';
import { ENTITY_FIELDS, flush, LOCAL_ONLY_FIELDS, pull, resetSyncRuntime } from '@/data/sync';
import { saveSession, type SessionDraftInput } from '@/features/gym/data';
import { workoutSessions } from '@/features/gym/schema';
import { createGym, deleteGym, updateGym } from '@/features/gyms/data';
import { gyms } from '@/features/gyms/schema';
import { useSession } from '@/state/session';
import { createFakeServer, CrashError, type FakeServer } from './fakeServer';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const T0 = Date.parse('2026-11-29T12:00:00.000Z');
const GYM_ID = (n: number) => `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SESSION_ID = (n: number) => `a2000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REJECT = [{ path: ['name'], message: 'Rejected' }];

let db: Db;
let server: FakeServer;
let clockMs: number;
let gymIds: number;
let sessions: number;
let warn: jest.SpyInstance;

beforeEach(() => {
  clockMs = T0;
  setClock(() => clockMs);
  gymIds = 0;
  sessions = 0;
  setIdSource(() => GYM_ID(++gymIds));
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  setClock(null);
  setIdSource(null);
  warn.mockRestore();
  expect(server.violations).toEqual([]);
  // The local-only column never goes on the wire: not in bodies, not in fields[].
  for (const r of server.requests) {
    expect(JSON.stringify(r.body ?? {})).not.toContain('gymClientId');
    expect(Object.values(r.query)).not.toContain('gymClientId');
  }
});

const advance = (ms: number) => (clockMs += ms);
/** The default, so the first-pull promotion (PM ruling) never adds an op of its own here. */
const newGym = (name = 'Northside Fitness') => createGym(db, { name, preset: 'big-box', isDefault: true });
function session(gymId: string | null): SessionDraftInput & { clientId: string } {
  const n = ++sessions;
  return {
    clientId: SESSION_ID(n),
    localDate: '2026-11-29',
    startedAt: new Date(T0 + n * 60_000).toISOString(),
    endedAt: new Date(T0 + n * 60_000 + 50_000).toISOString(),
    sequenceNo: n,
    sets: [],
    cardio: [{ kind: 'warmup', minutes: 5 }],
    gymId,
  };
}
const train = (gymId: string | null) => saveSession(db, session(gymId));
const serverGymDoc = (clientId: string) => server.rows('gyms').find((r) => r.clientId === clientId)?.documentId;
const serverSession = (clientId: string) => server.rows('workout-sessions').find((r) => r.clientId === clientId);
const sessionPuts = () => server.requests.filter((r) => r.method === 'PUT' && r.path.startsWith('/api/workout-sessions/'));
const sessionPosts = () => server.requests.filter((r) => r.method === 'POST' && r.path === '/api/workout-sessions');
const localSession = (clientId: string) =>
  db.select().from(workoutSessions).where(eq(workoutSessions.clientId, clientId)).get()!;
const sessionOps = () => listOps(db).filter((o) => o.entity === 'workout_sessions');

/** The gym's create fails (400); the session at it then goes with gymId null. */
async function sessionSentWithoutItsGym() {
  const g = newGym();
  const s = train(g.clientId);
  server.failNextWrite('invalid', 400, REJECT);
  await flush(db, server.api);
  const failed = listFailedOps(db);
  expect(failed.map((o) => o.clientId)).toEqual([g.clientId]);
  expect(serverSession(s.clientId)).toMatchObject({ gymId: null });
  return { g, s, gymOp: failed[0] };
}

describe('the local-only gymClientId', () => {
  it('is never requested in fields[] and is local-only', () => {
    expect(LOCAL_ONLY_FIELDS.workout_sessions).toEqual(['gymClientId']);
    expect(ENTITY_FIELDS.workout_sessions).not.toContain('gymClientId');
  });

  it('a session sent with gymId null because its gym failed keeps the gym clientId locally', async () => {
    const { g, s } = await sessionSentWithoutItsGym();
    expect(localSession(s.clientId)).toMatchObject({ gymId: null, gymClientId: g.clientId });
    expect(sessionOps()).toEqual([]);
  });

  it('a session at a synced gym, or with no gym, keeps gymClientId null', async () => {
    const g = newGym();
    await flush(db, server.api);
    const a = train(g.clientId);
    const b = train(null);
    await flush(db, server.api);
    expect(localSession(a.clientId)).toMatchObject({ gymId: serverGymDoc(g.clientId), gymClientId: null });
    expect(localSession(b.clientId).gymClientId).toBeNull();
  });

  it('a pull never wipes it', async () => {
    const { g, s } = await sessionSentWithoutItsGym();
    // Another device edits the session's notes: the pull rewrites the row.
    const srv = serverSession(s.clientId)!;
    server.edit('workout-sessions', srv.documentId, { notes: 'from the web' });
    await pull(db, server.api, 'workout_sessions');
    expect(localSession(s.clientId)).toMatchObject({ notes: 'from the web', gymClientId: g.clientId });
  });
});

describe('backfill once the gym create succeeds', () => {
  it("PM: gym fails → session syncs with null → gym retried → session patched with the gym's documentId → again is a no-op", async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    server.clearRequests();

    expect(retryFailedOp(db, gymOp.id)).toBe(true);
    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    const doc = serverGymDoc(g.clientId)!;
    expect(doc).toBeTruthy();
    // Exactly one PUT, carrying the documentId, after the gym's POST.
    expect(sessionPuts().map((r) => r.body!.data)).toEqual([{ gymId: doc }]);
    expect(server.requests.map((r) => `${r.method} ${r.path.split('/')[2]}`)).toEqual([
      'POST gyms',
      'PUT workout-sessions',
    ]);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: doc });
    // The session's local row has the documentId after its update ack.
    expect(localSession(s.clientId).gymId).toBe(doc);

    // Handling it again is a no-op: a direct re-run, a gym pull, and another flush.
    db.transaction((tx) => expect(backfillRefs(tx as unknown as Db, 'gyms', g.clientId, doc)).toBe(0));
    server.edit('gyms', doc, { notes: 'touched' });
    await pull(db, server.api, 'gyms');
    expect(listOps(db)).toEqual([]);
    await flush(db, server.api);
    expect(sessionPuts()).toHaveLength(1);
  });

  it('a crash after the gym POST lands: its 409 resolution backfills once', async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    server.clearRequests();
    retryFailedOp(db, gymOp.id);
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    await flush(db, server.api);
    await flush(db, server.api);
    const doc = serverGymDoc(g.clientId)!;
    expect(sessionPuts().map((r) => r.body!.data)).toEqual([{ gymId: doc }]);
    expect(localSession(s.clientId).gymId).toBe(doc);
    expect(listOps(db)).toEqual([]);
  });

  it('a session still queued (backing off) when the gym lands is coalesced, not doubled', async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    // A second session at the failed gym: resolved to null, then its POST hits a 5xx and backs off.
    const s2 = train(g.clientId);
    server.failNextWrite('server', 503);
    await flush(db, server.api);
    expect(localSession(s2.clientId).gymClientId).toBe(g.clientId);
    server.clearRequests();
    retryFailedOp(db, gymOp.id);
    advance(60_000);
    await flush(db, server.api);
    const doc = serverGymDoc(g.clientId)!;
    // s (acked with null) gets one PUT; s2 (never acked) gets its POST with the documentId, no PUT.
    expect(sessionPosts().map((r) => [r.body!.data.clientId, r.body!.data.gymId])).toEqual([[s2.clientId, doc]]);
    expect(sessionPuts().map((r) => r.body!.data)).toEqual([{ gymId: doc }]);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: doc });
    expect(serverSession(s2.clientId)).toMatchObject({ gymId: doc });
    expect(listOps(db)).toEqual([]);
  });

  it('a re-key after a foreign 409 moves gymClientId with the gym', async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    server.seedForeign('gyms', { clientId: g.clientId, name: 'Theirs', equipment: {}, isDefault: false });
    retryFailedOp(db, gymOp.id);
    await flush(db, server.api);
    const mine = server.rows('gyms');
    expect(mine).toHaveLength(1);
    expect(mine[0].clientId).not.toBe(g.clientId);
    expect(sessionPuts().map((r) => r.body!.data)).toEqual([{ gymId: mine[0].documentId }]);
    // The re-key moved gymClientId to the new clientId, so the backfill found the session;
    // the backfill's own write of gymId then clears it (its job is done).
    expect(localSession(s.clientId)).toMatchObject({ gymId: mine[0].documentId, gymClientId: null });
  });

  it('a gym pull gives the landed gym its documentId before the 409 is resolved: backfill runs once', async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    retryFailedOp(db, gymOp.id);
    // The gym's POST lands, but the response is lost.
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    server.clearRequests();
    // A pull brings the gym's documentId first.
    await pull(db, server.api, 'gyms');
    const doc = serverGymDoc(g.clientId)!;
    expect(doc).toBeTruthy();
    // Then the flush resolves the create's 409 and sends the session.
    await flush(db, server.api);
    await flush(db, server.api);
    expect(sessionPuts().map((r) => r.body!.data)).toEqual([{ gymId: doc }]);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: doc });
    expect(localSession(s.clientId).gymId).toBe(doc);
    expect(listOps(db)).toEqual([]);
  });

  it('a gym deleted before its create succeeded is not backfilled', async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    // The retried create lands on the server but its response is lost; then the gym is deleted.
    retryFailedOp(db, gymOp.id);
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    deleteGym(db, g.clientId);
    server.clearRequests();
    await flush(db, server.api);
    expect(sessionPuts()).toEqual([]);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: null });
    expect(server.allRows('gyms')[0].deletedAt).toBeTruthy();
    expect(listOps(db)).toEqual([]);
  });

  it('a session that already holds a documentId is never touched', async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    // Another device moves the session to a synced gym; this device pulls it.
    const other = server.seed('gyms', { clientId: GYM_ID(90), name: 'Elsewhere', equipment: {}, isDefault: false });
    server.edit('workout-sessions', serverSession(s.clientId)!.documentId, { gymId: other.documentId });
    await pull(db, server.api, 'gyms');
    await pull(db, server.api, 'workout_sessions');
    expect(localSession(s.clientId).gymId).toBe(other.documentId);
    server.clearRequests();
    // The failed create is still there to retry (nothing re-armed it on the way).
    expect(retryFailedOp(db, gymOp.id)).toBe(true);
    await flush(db, server.api);
    expect(serverGymDoc(g.clientId)).toBeTruthy();
    expect(sessionPuts()).toEqual([]);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: other.documentId });
  });
});

describe('a 400 that mentions gymId', () => {
  it('logs one clear warning, without the payload', async () => {
    const g = newGym();
    await flush(db, server.api);
    const s = train(g.clientId);
    server.failNextWrite('invalid', 400, [{ path: ['gymId'], message: 'Invalid key gymId', code: 'custom' }]);
    await flush(db, server.api);
    expect(warn).toHaveBeenCalledTimes(1);
    const text = warn.mock.calls[0].join(' ');
    expect(text).toContain('gymId');
    expect(text).not.toContain(s.clientId);
    expect(text).not.toContain(String(serverGymDoc(g.clientId)));
  });

  it('a pull 400 that mentions gymId warns too', async () => {
    server.failNext('invalid', 400, [{ path: ['fields', 'gymId'], message: 'Invalid key gymId' }]);
    await expect(pull(db, server.api, 'workout_sessions')).rejects.toBeTruthy();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0].join(' ')).toContain('gymId');
  });

  it('other 400s do not warn', async () => {
    newGym();
    server.failNextWrite('invalid', 400, REJECT);
    await flush(db, server.api);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('400 gym_not_found on a session push', () => {
  it('is resent once with gymId null and saved, never failed and with no attempt counted', async () => {
    const theirs = server.seedForeign('gyms', { clientId: GYM_ID(80), name: 'Theirs', equipment: {}, isDefault: false });
    const s = train(theirs.documentId); // a documentId this account doesn't own
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([theirs.documentId, null]);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: null });
    expect(listFailedOps(db)).toEqual([]);
    expect(localSession(s.clientId).gymId).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('a PUT that gets gym_not_found is resent with null too', async () => {
    const s = train(null);
    await flush(db, server.api);
    await enqueue(db, { entity: 'workout_sessions', clientId: s.clientId, op: 'update', payload: { gymId: 'zzzzzzzzzzzzzzzzzzzzzzzz' } });
    await flush(db, server.api);
    expect(sessionPuts().map((r) => r.body!.data.gymId)).toEqual(['zzzzzzzzzzzzzzzzzzzzzzzz', null]);
    expect(listOps(db)).toEqual([]);
  });

  it('a second gym_not_found on the retry does not loop: normal failure', async () => {
    const t = train('yyyyyyyyyyyyyyyyyyyyyyyy');
    // A server that answers gym_not_found (error.details.code) even for gymId null: one retry, then the usual failure.
    server.failNextWriteGymNotFound();
    server.failNextWriteGymNotFound();
    await flush(db, server.api);
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual(['yyyyyyyyyyyyyyyyyyyyyyyy', null]);
    const failed = listFailedOps(db);
    expect(failed.map((o) => o.clientId)).toEqual([t.clientId]);
    expect(failed[0].attempts).toBe(1);
    // Nothing more is sent for it until a retry.
    await flush(db, server.api);
    expect(sessionPosts()).toHaveLength(2);
  });

  it('only error.details.code matches: gym_not_found in an issue or message alone is a normal 400', async () => {
    const s = train('xxxxxxxxxxxxxxxxxxxxxxxx');
    server.failNextWrite('invalid', 400, [{ path: ['gymId'], message: 'gym_not_found', code: 'gym_not_found' }]);
    await flush(db, server.api);
    expect(listFailedOps(db).map((o) => o.clientId)).toEqual([s.clientId]);
    expect(sessionPosts()).toHaveLength(1);
  });

  /** An api that runs `during` (once) while the next session write is on the wire. */
  function apiWithEditDuringSend(during: () => Promise<void>): typeof server.api {
    let pending: (() => Promise<void>) | null = during;
    return (async (path: string, init?: RequestInit) => {
      if (pending && init?.method && init.method !== 'GET' && path.startsWith('/api/workout-sessions')) {
        const f = pending;
        pending = null;
        await f();
      }
      return server.api(path, init);
    }) as typeof server.api;
  }

  it('a notes edit merged while the refused POST was in flight is still sent', async () => {
    const s = train('zzzzzzzzzzzzzzzzzzzzzzzz');
    const api = apiWithEditDuringSend(() =>
      enqueue(db, { entity: 'workout_sessions', clientId: s.clientId, op: 'update', payload: { notes: 'late note' } }),
    );
    await flush(db, api);
    await flush(db, server.api);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: null, notes: 'late note' });
    expect(listOps(db)).toEqual([]);
    expect(listFailedOps(db)).toEqual([]);
  });

  it('a delete queued while the refused PUT was in flight is still sent', async () => {
    const s = train(null);
    await flush(db, server.api);
    await enqueue(db, { entity: 'workout_sessions', clientId: s.clientId, op: 'update', payload: { gymId: 'zzzzzzzzzzzzzzzzzzzzzzzz' } });
    const api = apiWithEditDuringSend(() => enqueue(db, { entity: 'workout_sessions', clientId: s.clientId, op: 'delete' }));
    await flush(db, api);
    await flush(db, server.api);
    expect(serverSession(s.clientId)!.deletedAt).toBeTruthy();
    expect(sessionPuts().at(-1)!.body!.data).toEqual({ deletedAt: expect.any(String) });
    expect(listOps(db)).toEqual([]);
    expect(listFailedOps(db)).toEqual([]);
  });

  it('other 400s still fail the op as before', async () => {
    const s = train(null);
    server.failNextWrite('invalid', 400, [{ path: ['sets'], message: 'Bad', code: 'custom' }]);
    await flush(db, server.api);
    expect(listFailedOps(db).map((o) => o.clientId)).toEqual([s.clientId]);
    expect(sessionPosts()).toHaveLength(1);
  });
});

describe('a pull that brings a gym whose own create is still queued settles that create (generic, every per-user entity)', () => {
  const gymPosts = () => server.requests.filter((r) => r.method === 'POST' && r.path === '/api/gyms');
  const gymPuts = () => server.requests.filter((r) => r.method === 'PUT' && r.path.startsWith('/api/gyms/'));
  const localGym = (clientId: string) => db.select().from(gyms).where(eq(gyms.clientId, clientId)).get()!;

  it('(a) a failed gym create, then a pull that brings the gym: no failed op, the row has its documentId, the session is backfilled once', async () => {
    const { g, s } = await sessionSentWithoutItsGym();
    // The server has the gym after all (stored before its refusal reached us), under our clientId.
    const srv = server.seed('gyms', { clientId: g.clientId, name: g.name, preset: g.preset, equipment: g.equipment, isDefault: g.isDefault });
    server.clearRequests();

    await pull(db, server.api, 'gyms');
    expect(listFailedOps(db)).toEqual([]);
    expect(localGym(g.clientId).documentId).toBe(srv.documentId);
    // Nothing left to send for the gym: only the session's backfill is queued.
    expect(listOps(db).map((o) => [o.entity, o.op, o.payload])).toEqual([['workout_sessions', 'update', { gymId: srv.documentId }]]);

    await flush(db, server.api);
    expect(gymPosts()).toEqual([]);
    expect(sessionPuts().map((r) => r.body!.data)).toEqual([{ gymId: srv.documentId }]);
    expect(localSession(s.clientId).gymId).toBe(srv.documentId);

    // Idempotent: another pull and flush send nothing more.
    await pull(db, server.api, 'gyms');
    await flush(db, server.api);
    expect(sessionPuts()).toHaveLength(1);
    expect(listOps(db)).toEqual([]);
  });

  it('(b) a pending create (POST landed, response lost) with an edit queued after it: the edit still goes as an update, the backfill fires once', async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    retryFailedOp(db, gymOp.id);
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    // Renamed while the create is still queued: coalesced into the create's payload.
    updateGym(db, g.clientId, { name: 'Northside 24h' });
    server.clearRequests();

    await pull(db, server.api, 'gyms');
    const doc = serverGymDoc(g.clientId)!;
    expect(localGym(g.clientId)).toMatchObject({ documentId: doc, name: 'Northside 24h' });
    expect(listOps(db).map((o) => [o.entity, o.op, o.status, o.payload])).toEqual([
      ['gyms', 'update', 'pending', { name: 'Northside 24h' }],
      ['workout_sessions', 'update', 'pending', { gymId: doc }],
    ]);

    await flush(db, server.api);
    expect(gymPosts()).toEqual([]);
    expect(gymPuts().map((r) => r.body!.data)).toEqual([{ name: 'Northside 24h' }]);
    expect(server.rows('gyms').find((r) => r.clientId === g.clientId)).toMatchObject({ name: 'Northside 24h' });
    expect(sessionPuts().map((r) => r.body!.data)).toEqual([{ gymId: doc }]);
    expect(localSession(s.clientId).gymId).toBe(doc);
    await pull(db, server.api, 'gyms');
    await flush(db, server.api);
    expect(sessionPuts()).toHaveLength(1);
    expect(listOps(db)).toEqual([]);
  });

  it('a pulled tombstone does not settle a queued create (the existing pending-op path keeps it)', async () => {
    const g = newGym();
    const srv = server.seed('gyms', { clientId: g.clientId, name: g.name, preset: g.preset, equipment: g.equipment, deletedAt: '2026-11-29T12:30:00.000Z' });
    await pull(db, server.api, 'gyms');
    expect(listOps(db).map((o) => [o.clientId, o.op])).toEqual([[g.clientId, 'create']]);
    expect(srv.deletedAt).toBeTruthy();
  });
});

describe("a user's later choice of gym is never undone by the backfill", () => {
  it("any local write of a session's gymId clears its gymClientId", async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    const hotel = createGym(db, { name: 'Hotel', preset: 'hotel', isDefault: false });
    // The user then puts the session at another gym.
    await enqueue(db, { entity: 'workout_sessions', clientId: s.clientId, op: 'update', payload: { gymId: hotel.clientId } });
    expect(localSession(s.clientId)).toMatchObject({ gymId: hotel.clientId, gymClientId: null });
    await flush(db, server.api);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: serverGymDoc(hotel.clientId) });

    // The first gym's create now lands: nothing patches the session back to it.
    server.clearRequests();
    expect(retryFailedOp(db, gymOp.id)).toBe(true);
    await flush(db, server.api);
    expect(serverGymDoc(g.clientId)).toBeDefined();
    expect(sessionPuts()).toEqual([]);
    expect(sessionOps()).toEqual([]);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: serverGymDoc(hotel.clientId) });
    expect(localSession(s.clientId)).toMatchObject({ gymId: serverGymDoc(hotel.clientId), gymClientId: null });
  });

  it('clearing the gym (gymId null) clears it too, and stays cleared', async () => {
    const { s, gymOp } = await sessionSentWithoutItsGym();
    await enqueue(db, { entity: 'workout_sessions', clientId: s.clientId, op: 'update', payload: { gymId: null, notes: 'no gym' } });
    expect(localSession(s.clientId)).toMatchObject({ gymId: null, gymClientId: null });
    retryFailedOp(db, gymOp.id);
    await flush(db, server.api);
    expect(sessionPuts().filter((r) => r.body && JSON.stringify(r.body).includes('gymId'))).toHaveLength(1);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: null, notes: 'no gym' });
    expect(sessionOps()).toEqual([]);
  });

  it('an update that leaves gymId alone keeps gymClientId (the backfill still lands)', async () => {
    const { g, s, gymOp } = await sessionSentWithoutItsGym();
    await enqueue(db, { entity: 'workout_sessions', clientId: s.clientId, op: 'update', payload: { notes: 'felt good' } });
    expect(localSession(s.clientId)).toMatchObject({ gymId: null, gymClientId: g.clientId });
    retryFailedOp(db, gymOp.id);
    await flush(db, server.api);
    expect(serverSession(s.clientId)).toMatchObject({ gymId: serverGymDoc(g.clientId), notes: 'felt good' });
  });
});
