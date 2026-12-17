/**
 * Edit sets' precondition (gym.md workout-sessions `setsRev`; the PM after QA 2 on #842): a save made
 * on sets that changed since Edit sets opened (Claude's past-set tools, another phone) is refused
 * (409 `stale_sets`) instead of silently writing over them. The phone then keeps the user's sets
 * for the review to offer and takes the newer ones. The phone's own heart-rate patch, and its own
 * earlier save, never make a later save stale. Without the server's flag nothing changes.
 */
import { eq } from 'drizzle-orm';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { workoutSessions, type WorkoutSet } from '@/features/gym/schema';
import { saveSessionEdit, startEdit, type SessionEdit } from '@/features/gym/sessionEdit';
import { clearStaleEdits, staleEditOf } from '@/features/gym/staleEdits';
import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { enqueue, failedCount } from '../outbox';
import { outbox } from '../schema';
import { flush, pull, resetSyncRuntime } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const T0 = Date.parse('2026-12-01T18:00:00.000Z');
const SID = 'b2000000-0000-4000-8000-000000000002';
const set = (setIndex: number, weight: number, reps = 10): WorkoutSet => ({
  exerciseId: 'leg-press',
  swapId: null,
  setIndex,
  warmup: false,
  weight,
  unit: 'lb',
  reps,
  done: true,
  doneAt: new Date(T0 - (40 - setIndex * 5) * 60_000).toISOString(),
  hr: null,
});
const session = {
  localDate: '2026-12-01',
  startedAt: new Date(T0 - 3_600_000).toISOString(),
  endedAt: new Date(T0 - 1_800_000).toISOString(),
  sequenceNo: 3,
  planWeek: 1,
  sets: [set(1, 100), set(2, 100)],
  cardio: [],
  notes: null,
};

let db: Db;
let server: FakeServer;
beforeEach(() => {
  setClock(() => T0);
  resetSyncRuntime();
  clearStaleEdits();
  useSession.setState({ role: 'Member', expired: false });
  useAppConfig.setState({ setsPrecondition: true });
  db = createDb('memory');
  server = createFakeServer();
  server.setsPrecondition = true;
});
afterEach(() => {
  setClock(null);
  useAppConfig.setState({ setsPrecondition: false });
  expect(server.violations).toEqual([]);
});
const local = () => db.select().from(workoutSessions).where(eq(workoutSessions.clientId, SID)).get()!;
const srvRow = () => server.rows('workout-sessions').find((r) => r.clientId === SID)!;
const puts = () => server.requests.filter((r) => r.method === 'PUT').map((r) => r.body?.data as Record<string, unknown>);
/** Edit sets as the screen does: open on the row, change set 2's weight, save. */
const editSet2 = async (weight: number, from: SessionEdit = startEdit(local())) => {
  const edit = { ...from, sets: from.sets.map((s) => (s.setIndex === 2 ? { ...s, weight } : s)) };
  await saveSessionEdit(db, SID, edit);
};

async function seeded() {
  server.seed('workout-sessions', { clientId: SID, ...session });
  await pull(db, server.api, 'workout_sessions');
}

it('reads setsRev, sends the one Edit sets opened on as ifSetsRev, and never sends setsRev', async () => {
  await seeded();
  expect(local().setsRev).toBe(0);
  await editSet2(110);
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  expect(puts()).toEqual([{ sets: expect.any(Array), ifSetsRev: 0 }]);
  expect((srvRow().sets as WorkoutSet[]).map((x) => x.weight)).toEqual([100, 110]);
  // The answer's revision is the phone's now
  expect(local().setsRev).toBe(1);
});

it('a save on sets that changed since (Claude) is refused: the newer sets stay, the edit is kept for the review', async () => {
  await seeded();
  const opened = startEdit(local());
  // Claude's update_past_set lands after Edit sets opened (setsRev 0 → 1)
  server.edit('workout-sessions', srvRow().documentId as string, { sets: [set(1, 100, 12), set(2, 100)] });
  await editSet2(110, opened);
  await flush(db, server.api);
  // Never written over, never left as a failed op
  expect((srvRow().sets as WorkoutSet[]).map((x) => [x.weight, x.reps])).toEqual([
    [100, 12],
    [100, 10],
  ]);
  expect(failedCount(db)).toBe(0);
  expect(db.select().from(outbox).all()).toEqual([]);
  // The phone has the newer sets and revision; the user's own sets are kept for Review or Keep mine
  expect(local().sets.map((x) => x.reps)).toEqual([12, 10]);
  expect(local().setsRev).toBe(1);
  expect(staleEditOf(SID)?.sets.map((x) => x.weight)).toEqual([100, 110]);
});

it('a session whose revision the phone never read (null) is checked as 0: Claude’s first edit isn’t overwritten (QA 2 on #845)', async () => {
  await seeded();
  // As a row the server answered with setsRev null (never written since it kept revisions)
  db.update(workoutSessions).set({ setsRev: null }).where(eq(workoutSessions.clientId, SID)).run();
  const opened = startEdit(local());
  expect(opened.baseSetsRev).toBeNull();
  server.edit('workout-sessions', srvRow().documentId as string, { sets: [set(1, 100, 12), set(2, 100)] });
  await editSet2(110, opened);
  await flush(db, server.api);
  expect(puts()).toEqual([{ sets: expect.any(Array), ifSetsRev: 0 }]);
  expect((srvRow().sets as WorkoutSet[]).map((x) => [x.weight, x.reps])).toEqual([
    [100, 12],
    [100, 10],
  ]);
  expect(staleEditOf(SID)?.sets.map((x) => x.weight)).toEqual([100, 110]);
});

it('a refused save that also carried a note: the note still goes, the sets don’t', async () => {
  await seeded();
  const opened = startEdit(local());
  server.edit('workout-sessions', srvRow().documentId as string, { sets: [set(1, 100, 12), set(2, 100)] });
  server.offline = true;
  await editSet2(110, opened);
  await enqueue(db, { entity: 'workout_sessions', clientId: SID, op: 'update', payload: { notes: 'felt good' } });
  server.offline = false;
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  expect(srvRow().notes).toBe('felt good');
  expect((srvRow().sets as WorkoutSet[]).map((x) => x.reps)).toEqual([12, 10]);
  expect(staleEditOf(SID)).not.toBeNull();
});

it("the phone's own heart-rate patch never makes a later save stale", async () => {
  await seeded();
  const opened = startEdit(local());
  await enqueue(db, { entity: 'workout_sessions', clientId: SID, op: 'update', payload: { setHeartRates: [{ exerciseId: 'leg-press', setIndex: 1, hr: { avg: 120, max: 140, recoveryDrop: 20 } }] } });
  await flush(db, server.api);
  await editSet2(110, opened);
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  expect(staleEditOf(SID)).toBeNull();
  expect((srvRow().sets as WorkoutSet[]).map((x) => x.weight)).toEqual([100, 110]);
});

it('two saves in a row offline coalesce on the first base; one made while the first is in flight goes on its revision', async () => {
  await seeded();
  server.offline = true;
  await editSet2(110);
  await editSet2(120);
  // One op, still on the base the first edit opened on
  expect(db.select().from(outbox).all().map((o) => o.payload.ifSetsRev)).toEqual([0]);
  server.offline = false;
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  expect((srvRow().sets as WorkoutSet[]).map((x) => x.weight)).toEqual([100, 120]);

  // In flight: the next edit merges into the op being sent; the leftover goes on the new revision
  const before = srvRow().setsRev as number;
  await editSet2(130);
  const api = server.api;
  let merged = false;
  const racing = (async (path: string, init?: RequestInit) => {
    const res = await api(path, init);
    if (!merged && init?.method === 'PUT') {
      merged = true;
      await editSet2(140);
      // The connection drops right after: the leftover stays queued, to look at
      server.offline = true;
    }
    return res;
  }) as typeof api;
  await flush(db, racing);
  // The leftover waits on the revision our first save made, not the one it opened on
  expect(db.select().from(outbox).all().map((o) => o.payload.ifSetsRev)).toEqual([before + 1]);
  // Another edit while it waits: the phone's row still says the old revision (a pending op keeps the
  // server's answer off it), and merging must not drag the leftover's base back to it
  await editSet2(150);
  expect(db.select().from(outbox).all().map((o) => o.payload.ifSetsRev)).toEqual([before + 1]);
  server.offline = false;
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  expect(staleEditOf(SID)).toBeNull();
  expect((srvRow().sets as WorkoutSet[]).map((x) => x.weight)).toEqual([100, 150]);
  expect(puts().at(-1)).toMatchObject({ ifSetsRev: before + 1 });
  expect(srvRow().setsRev).toBe(before + 2);
});

it('without the server flag: no ifSetsRev, no setsRev asked for, and the last save wins as before', async () => {
  useAppConfig.setState({ setsPrecondition: false });
  server.setsPrecondition = false;
  await seeded();
  expect(local().setsRev).toBeNull();
  const opened = startEdit(local());
  server.edit('workout-sessions', srvRow().documentId as string, { sets: [set(1, 100, 12), set(2, 100)] });
  await editSet2(110, opened);
  await flush(db, server.api);
  expect(puts()).toEqual([{ sets: expect.any(Array) }]);
  expect(server.requests.some((r) => Object.values(r.query).includes('setsRev'))).toBe(false);
  expect((srvRow().sets as WorkoutSet[]).map((x) => x.weight)).toEqual([100, 110]);
  expect(staleEditOf(SID)).toBeNull();
});
