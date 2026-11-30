/**
 * workout_sessions sync (docs/contracts/gym.md): saveSession enqueues a create in the
 * same transaction as the local row, flush POSTs it, pull upserts other devices'
 * sessions, and the sequence carries across devices. Also the cross-account wipe.
 */
import { eq, getTableColumns } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';

import { createAccountGuard, START_SEEDED_KEY, USER_ID_KEY } from '@/auth/accountGuard';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { hasLocalData, userTables } from '@/data/localTables';
import { listOps } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { ENTITY_FIELDS, ENTITY_PATHS, flush, onPulled, pull, PULL_ENTITIES, resetSyncRuntime } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { useSession } from '@/state/session';
import { listSessions, nextSequenceNo, onSessionsChanged, saveSession, type SessionDraftInput } from '../data';
import { DRAFT_KEY } from '../draft';
import { getReadiness, READINESS_KEY, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { workoutSessions, type WorkoutSet } from '../schema';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const T0 = Date.parse('2026-11-28T12:00:00.000Z');
const T0_ISO = new Date(T0).toISOString();
const UUID = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const set = (exerciseId: string, setIndex: number, weight: number, reps: number | null, warmup = false): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup,
  weight,
  unit: 'lb',
  reps,
  done: reps != null,
});

function session(seq: number, sets: WorkoutSet[] = [set('leg-press', 1, 90, 10)], clientN = seq): SessionDraftInput {
  return {
    clientId: UUID(clientN),
    localDate: '2026-11-28',
    startedAt: '2026-11-28T18:00:00.000Z',
    endedAt: '2026-11-28T18:50:00.000Z',
    sequenceNo: seq,
    sets,
    cardio: [{ kind: 'warmup', minutes: 5 }],
  };
}

/** A session's data as another device would have POSTed it. */
const serverSession = (seq: number, clientN: number, sets?: WorkoutSet[]) => ({
  ...session(seq, sets, clientN),
  planWeek: Math.min(12, Math.ceil(seq / 3)),
  notes: null,
});

let db: Db;
let server: FakeServer;

beforeEach(() => {
  setClock(() => T0);
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});

afterEach(() => {
  setClock(null);
  expect(server.violations).toEqual([]);
});

describe('workout_sessions sync wiring', () => {
  it('is a synced entity at workout-sessions, pushed and pulled', () => {
    expect(ENTITY_PATHS.workout_sessions).toBe('workout-sessions');
    expect(PULL_ENTITIES).toContain('workout_sessions');
  });

  it('fields[] equals the local table columns, minus the local-only gymClientId', () => {
    const columns = Object.values(getTableColumns(workoutSessions))
      .map((c) => c.name)
      .filter((c) => c !== 'gymClientId');
    expect([...ENTITY_FIELDS.workout_sessions].sort()).toEqual(columns.sort());
  });

  it('saveSession writes the row and a create op together', () => {
    const row = saveSession(db, session(1));
    expect(listSessions(db, 5).map((r) => r.clientId)).toEqual([UUID(1)]);
    const ops = listOps(db);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ entity: 'workout_sessions', clientId: UUID(1), op: 'create' });
    expect(ops[0].payload).toMatchObject({ clientId: UUID(1), sequenceNo: 1, planWeek: 1, sets: row.sets });
  });

  it('an invalid session writes neither the row nor an op', () => {
    expect(() => saveSession(db, session(1, [set('leg-press', 1, 90, 51)]))).toThrow();
    expect(listSessions(db, 5)).toHaveLength(0);
    expect(db.select().from(outbox).all()).toHaveLength(0);
  });

  it('saving the same draft twice is idempotent: one row, one op', () => {
    saveSession(db, session(1));
    saveSession(db, session(1));
    expect(listSessions(db, 5)).toHaveLength(1);
    expect(listOps(db)).toHaveLength(1);
  });

  it('flush POSTs the session in the contract shape and records the documentId', async () => {
    saveSession(db, session(1));
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    const [post] = server.requests.filter((r) => r.method === 'POST');
    expect(post.path).toBe('/api/workout-sessions');
    expect(post.body?.data).toMatchObject({ clientId: UUID(1), sequenceNo: 1, planWeek: 1 });
    expect(Object.keys(post.body!.data).sort()).toEqual(
      ['cardio', 'clientId', 'endedAt', 'localDate', 'notes', 'planWeek', 'sequenceNo', 'sets', 'startedAt'].sort(),
    );
    const [srv] = server.liveRows('workout-sessions');
    const local = db.select().from(workoutSessions).where(eq(workoutSessions.clientId, UUID(1))).get();
    expect(local?.documentId).toBe(srv.documentId);
  });

  it('pull upserts sessions from another device, JSON arrays intact, and notifies', async () => {
    server.seed('workout-sessions', serverSession(1, 11));
    server.seed('workout-sessions', serverSession(2, 12));
    const seen: string[] = [];
    const off = onPulled((e) => seen.push(e));
    await pull(db, server.api, 'workout_sessions');
    off();
    const rows = listSessions(db, 5);
    expect(rows.map((r) => r.sequenceNo)).toEqual([2, 1]);
    expect(rows[0].sets).toEqual([set('leg-press', 1, 90, 10)]);
    expect(rows[0].cardio).toEqual([{ kind: 'warmup', minutes: 5 }]);
    expect(seen).toEqual(['workout_sessions']);
  });
});

describe('sequence across devices', () => {
  it('continues after sessions pulled from another device', async () => {
    saveSession(db, session(1));
    await flush(db, server.api);
    // Another device logged sessions 2 and 3.
    server.seed('workout-sessions', serverSession(2, 22));
    server.seed('workout-sessions', serverSession(3, 23));
    await pull(db, server.api, 'workout_sessions');
    expect(nextSequenceNo(db)).toBe(4);
  });

  it('two devices that both logged session N offline continue from N + 1 (sequenceNo is not unique)', async () => {
    saveSession(db, session(1));
    server.seed('workout-sessions', serverSession(1, 31));
    await flush(db, server.api);
    await pull(db, server.api, 'workout_sessions');
    expect(listSessions(db, 5)).toHaveLength(2);
    expect(nextSequenceNo(db)).toBe(2);
  });

  it('only strength sessions advance it (A1): a session without working sets does not', async () => {
    saveSession(db, session(1));
    server.seed('workout-sessions', serverSession(2, 41, []));
    server.seed('workout-sessions', serverSession(3, 42, [set('leg-press', 0, 45, 10, true)]));
    await pull(db, server.api, 'workout_sessions');
    expect(listSessions(db, 5)).toHaveLength(3);
    expect(nextSequenceNo(db)).toBe(2);
  });

  it('finishing with no done working set does not advance the plan', () => {
    saveSession(db, session(1));
    saveSession(db, session(2, [set('leg-press', 1, 90, null), set('chest-press', 1, 40, null)]));
    expect(listSessions(db, 5)).toHaveLength(2);
    expect(nextSequenceNo(db)).toBe(2);
  });

  it('tombstoned sessions do not count', () => {
    saveSession(db, session(1));
    saveSession(db, session(2));
    db.update(workoutSessions).set({ deletedAt: T0_ISO }).where(eq(workoutSessions.clientId, UUID(2))).run();
    expect(nextSequenceNo(db)).toBe(2);
  });
});

describe('cross-account safety', () => {
  beforeEach(() => {
    for (const k of [USER_ID_KEY, READINESS_KEY, DRAFT_KEY, STOP_SIGNS_SEEN_KEY, START_SEEDED_KEY]) Storage.removeItemSync(k);
    resetReadinessCache();
  });

  it('account A’s workouts, readiness and draft are gone after discard and switch to B', async () => {
    Storage.setItemSync(USER_ID_KEY, 'user-a');
    saveSession(db, session(1));
    setReadiness({ tier: 'hold', date: '2026-11-28', cleared: false, notes: { disease: true, joint: false } });
    Storage.setItemSync(DRAFT_KEY, JSON.stringify({ v: 1, clientId: UUID(9) }));
    Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
    Storage.setItemSync(START_SEEDED_KEY, 'user-a');
    const guard = createAccountGuard(db);

    expect(await guard.check('user-b')).toEqual({ ok: false, reason: 'otherAccount', pending: 1 });
    await guard.discard('user-b');

    expect(db.select().from(workoutSessions).all()).toEqual([]);
    expect(db.select().from(outbox).all()).toEqual([]);
    expect(hasLocalData(db)).toBe(false);
    expect(getReadiness()).toBeNull();
    expect(Storage.getItemSync(READINESS_KEY)).toBeNull();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(Storage.getItemSync(STOP_SIGNS_SEEN_KEY)).toBeNull();
    expect(Storage.getItemSync(START_SEEDED_KEY)).toBeNull();
    expect(Storage.getItemSync(USER_ID_KEY)).toBe('user-b');
  });

  it('the wipe tells the Move summary to re-read', async () => {
    Storage.setItemSync(USER_ID_KEY, 'user-a');
    saveSession(db, session(1));
    const changed = jest.fn();
    const off = onSessionsChanged(changed);
    await createAccountGuard(db).discard('user-b');
    off();
    expect(changed).toHaveBeenCalled();
  });

  it('a synced workout (empty outbox) is wiped silently when another known account signs in', async () => {
    Storage.setItemSync(USER_ID_KEY, 'user-a');
    saveSession(db, session(1));
    await flush(db, server.api);
    expect(listOps(db)).toHaveLength(0);

    expect(await createAccountGuard(db).check('user-b')).toEqual({ ok: true });
    expect(db.select().from(workoutSessions).all()).toEqual([]);
  });

  it('"has data" counts workout_sessions when no owner is recorded', async () => {
    db.insert(workoutSessions)
      .values({ ...serverSession(1, 51), clientId: UUID(51), updatedAt: T0_ISO, deletedAt: null, documentId: 'doc-1' })
      .run();
    expect(await createAccountGuard(db).check('user-b')).toEqual({ ok: false, reason: 'otherAccount', pending: 0 });
  });

  it('the wipe list comes from the database, so it includes workout_sessions and skips drizzle’s journal', () => {
    expect(userTables(db)).toEqual(expect.arrayContaining(['workout_sessions', 'outbox', 'sync_state']));
    expect(userTables(db).some((t) => t.startsWith('__drizzle'))).toBe(false);
  });
});
