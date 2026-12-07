/**
 * A gym session's heart rate goes up as a patch (activity.md §2: `setHeartRates`,
 * `cardioEnrichment`), applied by the server onto its own stored sets and blocks, so an edit made
 * on another phone meanwhile is never overwritten by this phone's copy (QA 2's nit on #352).
 */
import { eq } from 'drizzle-orm';

import { workoutSessions, type WorkoutSet } from '@/features/gym/schema';
import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { enqueue, failedCount } from '../outbox';
import { validateInput } from '../inputValidators';
import { outbox } from '../schema';
import { flush, pull, resetSyncRuntime } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const T0 = Date.parse('2026-12-01T18:00:00.000Z');
const SID = 'b2000000-0000-4000-8000-000000000001';
const HR = { avg: 128, max: 151, recoveryDrop: 24 };
const set = (setIndex: number, weight: number): WorkoutSet => ({
  exerciseId: 'goblet-squat',
  swapId: null,
  setIndex,
  warmup: false,
  weight,
  unit: 'lb',
  reps: 10,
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
  sets: [set(0, 35), set(1, 35)],
  cardio: [{ kind: 'finisher' as const, minutes: 10, inclinePct: null, speed: null, startedAt: null, enrichment: null }],
  notes: null,
};
const patch = { setHeartRates: [{ exerciseId: 'goblet-squat', setIndex: 1, hr: HR }] };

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
const ops = () => db.select().from(outbox).all();

it("another phone's edit to a set survives this phone's heart-rate read", async () => {
  server.seed('workout-sessions', { clientId: SID, ...session });
  await pull(db, server.api, 'workout_sessions');
  // The other phone corrects set 1's weight; this phone hasn't pulled that yet
  const srv = server.rows('workout-sessions').find((r) => r.clientId === SID)!;
  server.edit('workout-sessions', srv.documentId as string, { sets: [set(0, 35), set(1, 40)] });
  await enqueue(db, { entity: 'workout_sessions', clientId: SID, op: 'update', payload: patch });
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  const after = server.rows('workout-sessions').find((r) => r.clientId === SID)!.sets as WorkoutSet[];
  expect(after.map((x) => [x.setIndex, x.weight, x.hr ?? null])).toEqual([
    [0, 35, null],
    [1, 40, HR],
  ]);
  // The server's answer refreshes the local copy too
  const local = db.select().from(workoutSessions).where(eq(workoutSessions.clientId, SID)).get()!;
  expect(local.sets.map((x) => x.weight)).toEqual([35, 40]);
  const sent = server.requests.filter((r) => r.method === 'PUT').map((r) => Object.keys(r.body?.data ?? {}).sort());
  expect(sent).toEqual([['setHeartRates']]);
});

it('the patch never coalesces with a sets or cardio edit, either way round', async () => {
  server.seed('workout-sessions', { clientId: SID, ...session });
  await pull(db, server.api, 'workout_sessions');
  server.offline = true;
  await enqueue(db, { entity: 'workout_sessions', clientId: SID, op: 'update', payload: patch });
  await enqueue(db, { entity: 'workout_sessions', clientId: SID, op: 'update', payload: { sets: [set(0, 45), set(1, 35)] } });
  await enqueue(db, { entity: 'workout_sessions', clientId: SID, op: 'update', payload: patch });
  expect(ops().map((o) => Object.keys(o.payload).sort())).toEqual([['setHeartRates'], ['sets'], ['setHeartRates']]);
  server.offline = false;
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
});

it('a patch after a create still waiting stays its own op (a create never carries it)', async () => {
  server.offline = true;
  await enqueue(db, { entity: 'workout_sessions', clientId: SID, op: 'create', payload: session });
  await enqueue(db, { entity: 'workout_sessions', clientId: SID, op: 'update', payload: patch });
  expect(ops().map((o) => o.op)).toEqual(['create', 'update']);
  server.offline = false;
  await flush(db, server.api);
  expect(failedCount(db)).toBe(0);
  const sets = server.rows('workout-sessions').find((r) => r.clientId === SID)!.sets as WorkoutSet[];
  expect(sets[1].hr).toEqual(HR);
});

it('the validator refuses a patch sent with sets or cardio (the server would answer 400)', () => {
  expect(validateInput('workout_sessions', patch, 'update')).toBeNull();
  expect(validateInput('workout_sessions', { ...patch, sets: [] }, 'update')?.[0]).toMatchObject({ message: 'heart_rate_patch_with_arrays' });
  expect(validateInput('workout_sessions', { cardioEnrichment: [{ index: 0, kind: 'finisher', enrichment: null }], cardio: [] }, 'update')).not.toBeNull();
  expect(validateInput('workout_sessions', { setHeartRates: [{ exerciseId: 'goblet-squat', setIndex: 99, hr: HR }] }, 'update')).not.toBeNull();
});
