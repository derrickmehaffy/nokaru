/**
 * #994: a gym session's "Did anything hurt?" (gym.md "Slot outcomes and something hurt"), written
 * through the normal offline path: the local row plus one `workout_sessions` update carrying
 * `somethingHurt` alone. Health data: a refused answer throws without the value, and nothing in the
 * module logs. Synthetic data.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { eq } from 'drizzle-orm';
import { SLOTS } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb } from '@/data/db.memory';
import { listOps } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { requestFields, resetSyncRuntime } from '@/data/sync';
import { saveSession } from '../data';
import { workoutSessions, type WorkoutSet } from '../schema';
import { cleanNote, setSomethingHurt } from '../sessionHurt';

const CID = 'b2000000-0000-4000-8000-000000000001';
const SET: WorkoutSet = { exerciseId: SLOTS[0], setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };

let db: Db;
const local = () => db.select().from(workoutSessions).where(eq(workoutSessions.clientId, CID)).get()!;

beforeEach(() => {
  setClock(() => Date.parse('2026-12-02T20:00:00.000Z'));
  resetSyncRuntime();
  db = createMemoryDb();
  saveSession(db, { clientId: CID, localDate: '2026-12-02', startedAt: '2026-12-02T18:00:00.000Z', endedAt: '2026-12-02T18:50:00.000Z', sequenceNo: 3, sets: [SET], cardio: [] });
  db.delete(outbox).run();
});
afterEach(() => setClock(null));

it('the local row and one outbox update carrying only somethingHurt; nothing else on the row changes', async () => {
  const before = local();
  expect(before.somethingHurt).toBeNull();
  await setSomethingHurt(db, CID, { answer: 'yes', area: 'back', note: 'stiff' });
  const after = local();
  expect(after.somethingHurt).toEqual({ answer: 'yes', area: 'back', note: 'stiff' });
  expect({ ...after, somethingHurt: null, updatedAt: before.updatedAt }).toEqual(before);
  const ops = listOps(db);
  expect(ops).toHaveLength(1);
  expect(ops[0]).toMatchObject({ entity: 'workout_sessions', clientId: CID, op: 'update', payload: { somethingHurt: { answer: 'yes', area: 'back', note: 'stiff' } } });
  await setSomethingHurt(db, CID, null);
  expect(local().somethingHurt).toBeNull();
});

it("refused as the contract refuses it, writing nothing, and the error never carries what was typed", async () => {
  const bad = [
    { answer: 'none', area: 'knee' },
    { answer: 'none', note: 'a private note' },
    { answer: 'yes', note: 'x'.repeat(101) },
    { answer: 'yes', area: 'elbow' },
    { answer: 'maybe' },
  ];
  for (const h of bad) {
    const e = await setSomethingHurt(db, CID, h as never).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(RangeError);
    expect(String((e as Error).message)).not.toMatch(/private|xxxx|elbow|maybe/);
  }
  expect(local().somethingHurt).toBeNull();
  expect(listOps(db)).toEqual([]);
});

it('cleanNote: trimmed, at most 100 characters, blank is none', () => {
  expect(cleanNote('  ok  ')).toBe('ok');
  expect(cleanNote('   ')).toBeNull();
  expect(cleanNote('y'.repeat(140))).toHaveLength(100);
});

it('pull asks for it (a local column, no flag)', () => {
  expect(requestFields('workout_sessions')).toContain('somethingHurt');
});

it('the module and the review card never log', () => {
  for (const f of ['../sessionHurt.ts', '../HurtCard.tsx', '../SessionReview.tsx']) {
    expect(readFileSync(join(__dirname, f), 'utf8')).not.toMatch(/console\.|logger\.|Sentry|captureException/);
  }
});
