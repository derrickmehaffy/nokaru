/**
 * A session's gymId resolves to the gym's documentId at flush (task C4, PM ruling Q2).
 * Offline, a session names its gym by clientId; the outbox waits behind the gym's
 * create, then sends the documentId. A failed or vanished gym sends null. The server
 * never receives a clientId as a gymId.
 */
import * as fc from 'fast-check';
import { eq } from 'drizzle-orm';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { isUuidV4, setIdSource } from '@/data/ids';
import { listFailedOps, listOps, retryFailedOp } from '@/data/outbox';
import { OUTBOX_REFS, resolveRefs } from '@/data/refs';
import { outbox } from '@/data/schema';
import { flush, MAX_FLUSH_STEPS, resetSyncRuntime, setLoopLimitsForTests, syncAll } from '@/data/sync';
import { saveSession, type SessionDraftInput } from '@/features/gym/data';
import { workoutSessions } from '@/features/gym/schema';
import { createGym, deleteGym, listGyms } from '@/features/gyms/data';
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
/** A documentId the server doesn't have (another device's gym, since removed). */
const DANGLING = 'zzzzzzzzzzzzzzzzzzzzzzzz';

let db: Db;
let server: FakeServer;
let clockMs: number;
let gymIds: number;
let sessions: number;

function reset() {
  clockMs = T0;
  setClock(() => clockMs);
  gymIds = 0;
  sessions = 0;
  setIdSource(() => GYM_ID(++gymIds));
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
}

beforeEach(reset);
afterEach(() => {
  setClock(null);
  setIdSource(null);
  setLoopLimitsForTests(null);
  expect(server.violations).toEqual([]);
});

const advance = (ms: number) => (clockMs += ms);
const newGym = (name = 'Northside Fitness') => createGym(db, { name, preset: 'big-box' });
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
const sessionPosts = () =>
  server.requests.filter((r) => r.method === 'POST' && r.path === '/api/workout-sessions');
const sessionWrites = (s: FakeServer) =>
  s.requests.filter((r) => r.method !== 'GET' && r.path.startsWith('/api/workout-sessions'));
const serverGymDoc = (clientId: string) => server.rows('gyms').find((r) => r.clientId === clientId)?.documentId;
const opFor = (clientId: string) => listOps(db).find((o) => o.clientId === clientId);
const localSession = (clientId: string) =>
  db.select().from(workoutSessions).where(eq(workoutSessions.clientId, clientId)).get()!;

describe('resolveRefs', () => {
  it('only workout_sessions.gymId is a ref, to gyms', () => {
    expect(OUTBOX_REFS).toEqual({ workout_sessions: { gymId: 'gyms' } });
    const p = { note: 'x' };
    expect(resolveRefs(db, 'day_offs', p)).toEqual({ kind: 'send', payload: p });
  });

  it('a session at a synced gym sends the gym\'s documentId', async () => {
    const g = newGym();
    await flush(db, server.api);
    const doc = serverGymDoc(g.clientId)!;
    expect(doc).toBeTruthy();
    train(g.clientId);
    await flush(db, server.api);
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([doc]);
  });

  it("a session at an offline gym waits behind the gym's create and then sends its documentId", async () => {
    const g = newGym();
    const s = train(g.clientId);
    // The gym's create gets a 5xx and backs off.
    server.failNextWrite('server', 503);
    await flush(db, server.api);
    expect(sessionPosts()).toEqual([]);
    // Within the backoff: the gym is not retried, and the session waits.
    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 2 });
    expect(sessionPosts()).toEqual([]);
    advance(60_000);
    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([serverGymDoc(g.clientId)]);
    expect(server.liveRows('workout-sessions')[0]).toMatchObject({ clientId: s.clientId, gymId: serverGymDoc(g.clientId) });
  });

  it('the waiting session op is not counted as an attempt and keeps its order', async () => {
    const g = newGym();
    const waiting = train(g.clientId);
    const free = train(null);
    server.failNextWrite('server', 503);
    await flush(db, server.api);
    const before = opFor(waiting.clientId)!;

    const res = await flush(db, server.api);
    // The gymless session behind it still goes; the waiting one keeps its place.
    expect(res).toEqual({ sent: 1, remaining: 2 });
    expect(sessionPosts().map((r) => r.body!.data.clientId)).toEqual([free.clientId]);
    const after = opFor(waiting.clientId)!;
    expect(after).toEqual(before);
    expect(after).toMatchObject({ attempts: 0, sentAt: null, nextAttemptAt: null, status: 'pending' });
    expect(listOps(db).map((o) => o.clientId)).toEqual([g.clientId, waiting.clientId]);
  });

  it('a session whose gym create failed sends gymId null and saves', async () => {
    const g = newGym();
    const s = train(g.clientId);
    server.failNextWrite('invalid', 400, [{ path: ['name'], message: 'Rejected' }]);
    await flush(db, server.api);
    expect(listFailedOps(db).map((o) => o.clientId)).toEqual([g.clientId]);
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([null]);
    expect(server.liveRows('workout-sessions')[0]).toMatchObject({ clientId: s.clientId, gymId: null });
    expect(opFor(s.clientId)).toBeUndefined();
  });

  it('a session whose gym was created and deleted offline sends gymId null', async () => {
    newGym('Home');
    const g = newGym('Hotel');
    const s = train(g.clientId);
    deleteGym(db, g.clientId);
    await flush(db, server.api);
    expect(server.rows('gyms').map((r) => r.name)).toEqual(['Home']);
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([null]);
    expect(opFor(s.clientId)).toBeUndefined();
  });

  it('a session naming a gym clientId with no local row (discarded) sends gymId null', async () => {
    train(GYM_ID(77));
    await flush(db, server.api);
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([null]);
  });

  it('a dangling documentId is sent as is (then server #65 refuses it and the session is resent with null)', async () => {
    train(DANGLING);
    await flush(db, server.api);
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([DANGLING, null]);
  });

  it('after the ack the local session row holds the documentId', async () => {
    const g = newGym();
    const s = train(g.clientId);
    expect(localSession(s.clientId).gymId).toBe(g.clientId);
    await flush(db, server.api);
    expect(localSession(s.clientId).gymId).toBe(serverGymDoc(g.clientId));
    expect(listOps(db)).toEqual([]);
  });

  it('flush with a waiting op still terminates within MAX_FLUSH_STEPS', async () => {
    const g = newGym();
    for (let i = 0; i < 5; i++) train(g.clientId);
    server.failNextWrite('server', 503);
    await flush(db, server.api);
    server.clearRequests();
    const res = await flush(db, server.api);
    expect(res).toEqual({ sent: 0, remaining: 6 });
    expect(server.requests).toEqual([]); // each waiting op is looked at once, nothing is sent
    expect(MAX_FLUSH_STEPS).toBeLessThanOrEqual(1000);

    // With a tiny guard the run stops at the limit, and syncAll doesn't re-arm a run that made no progress.
    setLoopLimitsForTests({ flush: 2 });
    expect((await flush(db, server.api)).stoppedBy).toBe('limit');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      await syncAll(db, server.api);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('PM Q2: a gym create fails, then is retried, after the session row using that gym is already queued', async () => {
    const g = newGym();
    // 1. The gym's create fails (400) and moves to failed.
    server.failNextWrite('invalid', 400, [{ path: ['name'], message: 'Rejected' }]);
    await flush(db, server.api);
    const failed = listFailedOps(db);
    expect(failed.map((o) => o.clientId)).toEqual([g.clientId]);
    // 2. A session at that gym is saved (queued) while the gym's create is failed.
    const s = train(g.clientId);
    // 3. The gym's create is retried before the next flush; that send hits a 5xx and backs off.
    expect(retryFailedOp(db, failed[0].id)).toBe(true);
    server.failNextWrite('server', 503);
    await flush(db, server.api);
    // 4. Within the backoff the session waits behind the retried create: nothing sent for it.
    await flush(db, server.api);
    expect(sessionPosts()).toEqual([]);
    expect(opFor(s.clientId)).toMatchObject({ attempts: 0, sentAt: null });
    // 5. The retried create lands; the session then sends the gym's documentId.
    advance(60_000);
    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    const doc = serverGymDoc(g.clientId)!;
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([doc]);
    expect(localSession(s.clientId).gymId).toBe(doc);
    for (const r of sessionWrites(server)) expect(isUuidV4(String(r.body?.data.gymId ?? ''))).toBe(false);
  });

  it("a gym re-keyed after a foreign 409 carries its sessions' refs to the new clientId", async () => {
    setIdSource(() => GYM_ID(++gymIds));
    server.seedForeign('gyms', { clientId: GYM_ID(1), name: 'Theirs', equipment: {}, isDefault: false });
    const g = newGym();
    expect(g.clientId).toBe(GYM_ID(1));
    const s = train(g.clientId);
    await flush(db, server.api);
    const mine = server.rows('gyms');
    expect(mine).toHaveLength(1);
    expect(mine[0].clientId).not.toBe(GYM_ID(1));
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([mine[0].documentId]);
    expect(localSession(s.clientId).gymId).toBe(mine[0].documentId);
  });

  it('a gym create that landed before a crash is resolved by its 409, then the session sends its documentId', async () => {
    const g = newGym();
    train(g.clientId);
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    await flush(db, server.api);
    expect(sessionPosts().map((r) => r.body!.data.gymId)).toEqual([serverGymDoc(g.clientId)]);
    expect(listOps(db)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Property: whatever the interleaving, no gym clientId reaches the server as a gymId.

type Action =
  | { t: 'gym'; foreign: boolean }
  | { t: 'session'; pick: number; kind: 'gym' | 'none' | 'dangling' }
  | { t: 'deleteGym'; pick: number }
  | { t: 'flush' }
  | { t: 'crash' }
  | { t: 'reject' }
  | { t: 'serverError' }
  | { t: 'offline' }
  | { t: 'retry' }
  | { t: 'restart' }
  | { t: 'tick'; ms: number };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ t: fc.constant('gym' as const), foreign: fc.integer({ min: 0, max: 4 }).map((n) => n === 0) }) },
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constant('session' as const),
      pick: fc.nat(),
      kind: fc.constantFrom<'gym' | 'none' | 'dangling'>('gym', 'gym', 'gym', 'none', 'dangling'),
    }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('deleteGym' as const), pick: fc.nat() }) },
  { weight: 3, arbitrary: fc.constant({ t: 'flush' as const }) },
  { weight: 2, arbitrary: fc.constant({ t: 'crash' as const }) },
  { weight: 2, arbitrary: fc.constant({ t: 'reject' as const }) },
  { weight: 2, arbitrary: fc.constant({ t: 'serverError' as const }) },
  { weight: 1, arbitrary: fc.constant({ t: 'offline' as const }) },
  { weight: 1, arbitrary: fc.constant({ t: 'retry' as const }) },
  { weight: 1, arbitrary: fc.constant({ t: 'restart' as const }) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 400_000 }).map((ms) => ({ t: 'tick' as const, ms })) },
);

describe('gymId property', () => {
  it('the server never receives a gym clientId as a gymId (fast-check over create/session/flush/crash interleavings)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(actionArb, { maxLength: 25 }), async (actions) => {
        reset();
        const everGymClientIds = new Set<string>();
        /** session clientId → the name of the gym it was saved at (names survive re-keys). */
        const intended = new Map<string, string>();
        const tryFlush = async () => {
          try {
            await flush(db, server.api);
          } catch (e) {
            if (!(e instanceof CrashError)) throw e;
          }
        };
        const checkWire = () => {
          for (const r of sessionWrites(server)) {
            const v = r.body?.data.gymId;
            if (typeof v !== 'string') continue;
            expect(everGymClientIds.has(v)).toBe(false);
            expect(isUuidV4(v)).toBe(false);
          }
        };

        for (const a of actions) {
          advance(1);
          switch (a.t) {
            case 'gym': {
              if (listGyms(db).length >= 20) break;
              if (a.foreign) server.seedForeign('gyms', { clientId: GYM_ID(gymIds + 1), name: 'Theirs', equipment: {} });
              const g = newGym(`Gym ${gymIds + 1}`);
              everGymClientIds.add(g.clientId);
              break;
            }
            case 'session': {
              const all = db.select().from(gyms).all(); // tombstones too: a stale pick is realistic
              let ref: string | null = null;
              if (a.kind === 'dangling') ref = DANGLING;
              else if (a.kind === 'gym' && all.length > 0) ref = all[a.pick % all.length].clientId;
              const saved = train(ref);
              if (ref && ref !== DANGLING) intended.set(saved.clientId, all.find((g) => g.clientId === ref)!.name);
              break;
            }
            case 'deleteGym': {
              const live = listGyms(db);
              if (live.length > 0) deleteGym(db, live[a.pick % live.length].clientId);
              break;
            }
            case 'flush':
              await tryFlush();
              break;
            case 'crash':
              server.crashNextWrite();
              await tryFlush();
              break;
            case 'reject':
              server.failNextWrite('invalid', 400, [{ path: ['name'], message: 'Rejected' }]);
              await tryFlush();
              break;
            case 'serverError':
              server.failNextWrite('server', 503);
              await tryFlush();
              break;
            case 'offline':
              server.offline = true;
              await tryFlush();
              server.offline = false;
              break;
            case 'retry':
              for (const o of listFailedOps(db)) retryFailedOp(db, o.id);
              break;
            case 'restart':
              resetSyncRuntime();
              break;
            case 'tick':
              advance(a.ms);
              break;
          }
          server.disarmCrash();
          // Re-keys mint new gym clientIds: every local gym's id counts.
          for (const g of db.select({ c: gyms.clientId }).from(gyms).all()) everGymClientIds.add(g.c);
          checkWire();
        }

        // Heal, then drain (iteration guard: ≤ 20 passes).
        resetSyncRuntime();
        let before = -1;
        for (let i = 0; i < 20; i++) {
          advance(3_600_000);
          const { remaining } = await flush(db, server.api);
          if (remaining === before) break;
          before = remaining;
          if (i === 19) throw new Error('drain did not settle');
        }
        for (const g of db.select({ c: gyms.clientId }).from(gyms).all()) everGymClientIds.add(g.c);
        checkWire();

        // Every session the server has names nothing, the dangling id, or a gym the server has.
        const serverGymDocs = new Set(server.allRows('gyms').map((r) => r.documentId));
        for (const s of server.rows('workout-sessions')) {
          const v = s.gymId as string | null | undefined;
          if (v == null || v === DANGLING) continue;
          expect(serverGymDocs.has(v)).toBe(true);
        }
        // Nothing waits forever: every op left is failed, or sits behind a failed op on its row.
        const failedKeys = new Set(listFailedOps(db).map((o) => `${o.entity}:${o.clientId}`));
        for (const o of db.select().from(outbox).all()) expect(failedKeys.has(`${o.entity}:${o.clientId}`)).toBe(true);

        // Backfill (PM ruling): with the server healthy, retry every failed op and drain
        // the queue completely (iteration guard: ≤ 20 passes).
        for (let i = 0; ; i++) {
          if (i >= 20) throw new Error('heal did not empty the outbox');
          for (const o of listFailedOps(db)) retryFailedOp(db, o.id);
          advance(3_600_000);
          await flush(db, server.api);
          if (db.select().from(outbox).all().length === 0) break;
        }
        for (const g of db.select({ c: gyms.clientId }).from(gyms).all()) everGymClientIds.add(g.c);
        checkWire();
        // Every session saved at a gym that is live and on the server names that gym's documentId,
        // on the server and locally: a gym create that failed first is never lost.
        for (const [sessionId, gymName] of intended) {
          const g = db.select().from(gyms).where(eq(gyms.name, gymName)).get()!;
          if (g.deletedAt || !g.documentId) continue;
          const srv = server.rows('workout-sessions').find((r) => r.clientId === sessionId);
          expect([sessionId, srv?.gymId]).toEqual([sessionId, g.documentId]);
          expect(localSession(sessionId).gymId).toBe(g.documentId);
        }
        // The local-only column never reached the server.
        for (const r of server.requests) {
          expect(JSON.stringify(r.body ?? {})).not.toContain('gymClientId');
          expect(Object.values(r.query)).not.toContain('gymClientId');
        }
        expect(server.violations).toEqual([]);
      }),
      {
        numRuns: 100,
        examples: [
          [[{ t: 'gym', foreign: false }, { t: 'session', pick: 0, kind: 'gym' }, { t: 'crash' }, { t: 'flush' }]],
          [[{ t: 'gym', foreign: true }, { t: 'session', pick: 0, kind: 'gym' }, { t: 'flush' }]],
          [
            [
              { t: 'gym', foreign: false },
              { t: 'reject' },
              { t: 'session', pick: 0, kind: 'gym' },
              { t: 'retry' },
              { t: 'serverError' },
              { t: 'flush' },
            ],
          ],
          [[{ t: 'gym', foreign: false }, { t: 'session', pick: 0, kind: 'gym' }, { t: 'deleteGym', pick: 0 }, { t: 'flush' }]],
          // Backfill: the gym is refused, the session goes with null, the heal retries the gym.
          [[{ t: 'gym', foreign: false }, { t: 'session', pick: 0, kind: 'gym' }, { t: 'reject' }]],
          [[{ t: 'gym', foreign: false }, { t: 'reject' }, { t: 'session', pick: 0, kind: 'gym' }, { t: 'flush' }, { t: 'retry' }, { t: 'crash' }]],
        ],
      },
    );
  });
});
