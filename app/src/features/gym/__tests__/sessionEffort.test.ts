/**
 * A gym session's effort rating (P13, session-effort.md): written through the normal offline path,
 * the local row plus one `workout_sessions` update in the outbox, and only while the server
 * announces `sessionEffort`. Nothing else on the row changes.
 */
import { eq } from 'drizzle-orm';
import { SLOTS } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb } from '@/data/db.memory';
import { listOps } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { saveSession } from '../data';
import { workoutSessions, type WorkoutSet } from '../schema';
import { setSessionEffort } from '../sessionEffort';

const CID = 'b2000000-0000-4000-8000-000000000001';
const SET: WorkoutSet = { exerciseId: SLOTS[0], setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };

let db: Db;
const local = () => db.select().from(workoutSessions).where(eq(workoutSessions.clientId, CID)).get()!;

beforeEach(() => {
  setClock(() => Date.parse('2026-12-02T20:00:00.000Z'));
  resetSyncRuntime();
  resetAppConfig();
  db = createMemoryDb();
  saveSession(db, {
    clientId: CID,
    localDate: '2026-12-02',
    startedAt: '2026-12-02T18:00:00.000Z',
    endedAt: '2026-12-02T18:50:00.000Z',
    sequenceNo: 3,
    sets: [SET],
    cardio: [{ kind: 'warmup', minutes: 5 }],
  });
  // The create has gone out: what's left to check is the edit alone
  db.delete(outbox).run();
});
afterEach(() => {
  setClock(null);
  resetAppConfig();
});

it('without the server’s sessionEffort it writes nothing at all', async () => {
  const before = local();
  await setSessionEffort(db, CID, 7);
  expect(local()).toEqual(before);
  expect(listOps(db)).toEqual([]);
});

it('with the flag: the local row and one outbox update carrying only effort; nothing else on the row changes', async () => {
  useAppConfig.setState({ sessionEffort: true });
  const before = local();
  await setSessionEffort(db, CID, 7);
  const after = local();
  expect(after.effort).toBe(7);
  const { effort: _a, updatedAt: _b, ...rest } = after;
  const { effort: _c, updatedAt: _d, ...restBefore } = before;
  expect(rest).toEqual(restBefore);
  const ops = listOps(db);
  expect(ops).toHaveLength(1);
  expect(ops[0]).toMatchObject({ entity: 'workout_sessions', clientId: CID, op: 'update', payload: { effort: 7 } });
  expect(Object.keys(ops[0].payload ?? {})).toEqual(['effort']);
});

it('a change and a clear coalesce into the one pending update; clearing sends null', async () => {
  useAppConfig.setState({ sessionEffort: true });
  await setSessionEffort(db, CID, 7);
  await setSessionEffort(db, CID, 9);
  expect(local().effort).toBe(9);
  await setSessionEffort(db, CID, null);
  expect(local().effort).toBeNull();
  const ops = listOps(db);
  expect(ops).toHaveLength(1);
  expect(ops[0].payload).toEqual({ effort: null });
});

it('refuses anything but a whole 0–10, writing nothing', async () => {
  useAppConfig.setState({ sessionEffort: true });
  for (const bad of [-1, 11, 6.5, Number.NaN]) await expect(setSessionEffort(db, CID, bad)).rejects.toThrow();
  expect(local().effort).toBeNull();
  expect(listOps(db)).toEqual([]);
});
