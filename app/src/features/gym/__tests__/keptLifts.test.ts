/**
 * Kept lifts (gym.md "Kept lifts"): the local store the gym day's "Keep it" and Settings › Gym ›
 * Added lifts share. One live row per lift, at most 20, catalogue ids only; "Stop adding this" is a
 * tombstone, and Undo keeps the lift again in its old place.
 */
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { outbox } from '@/data/schema';

import { validateInput } from '@/data/inputValidators';
import { sql } from 'drizzle-orm';

import { isKept, keepLift, keptRowsAll, liveKeptLifts, MAX_KEPT_LIFTS, restoreKept, stopKeeping, TooManyKeptLifts } from '../keptLifts';
import { keptLifts } from '../keptLiftsSchema';

/** Real catalogue lifts beyond the three named ones, for the 20-row cap. */
const EXTRA = ['box-squat-bw', 'db-bench', 'incline-pushup', 'db-row', 'cable-row', 'band-row', 'assisted-pullup', 'cable-pulldown-1arm', 'db-pullover', 'band-pulldown', 'lying-leg-curl', 'db-rdl', 'high-incline-db-press', 'standing-db-press', 'band-overhead-press', 'dead-bug', 'bird-dog', 'barbell-back-squat', 'barbell-deadlift', 'barbell-bench-press', 'barbell-overhead-press', 'barbell-row', 'barbell-rdl'];
const AT = '2026-12-13T15:00:00.000Z';
let db: Db;
beforeEach(() => {
  setClock(() => Date.parse(AT));
  db = createDb('memory');
});
afterEach(() => setClock(null));

const ops = () => db.select().from(outbox).all().filter((o) => o.entity === 'kept_lifts');

it('keeping a lift writes one row and one create op; keeping it again writes nothing', () => {
  const row = keepLift(db, 'glute-bridge');
  expect(row).toMatchObject({ exerciseId: 'glute-bridge', addedAt: AT, deletedAt: null });
  expect(ops().map((o) => [o.op, o.payload])).toEqual([['create', { clientId: row.clientId, exerciseId: 'glute-bridge', addedAt: AT }]]);
  expect(keepLift(db, 'glute-bridge').clientId).toBe(row.clientId);
  expect(ops()).toHaveLength(1);
  expect(isKept(db, 'glute-bridge')).toBe(true);
});

it('lists live lifts oldest kept first', () => {
  keepLift(db, 'db-shoulder-press', '2026-12-10T10:00:00.000Z');
  keepLift(db, 'glute-bridge', '2026-12-01T10:00:00.000Z');
  keepLift(db, 'goblet-squat', '2026-12-12T10:00:00.000Z');
  expect(liveKeptLifts(db).map((r) => r.exerciseId)).toEqual(['glute-bridge', 'db-shoulder-press', 'goblet-squat']);
});

it("a lift outside the catalogue, or one of the plan's own, is refused and writes nothing", () => {
  expect(() => keepLift(db, 'squat-not-in-catalogue')).toThrow();
  // The plan has its own lifts already (server #772)
  expect(() => keepLift(db, 'leg-press')).toThrow();
  expect(db.select().from(keptLifts).all()).toEqual([]);
  expect(ops()).toEqual([]);
});

it(`at ${MAX_KEPT_LIFTS} live lifts the next keep is refused (too_many_kept_lifts); removing one makes room`, () => {
  for (let i = 0; i < MAX_KEPT_LIFTS; i++) keepLift(db, EXTRA[i]);
  expect(() => keepLift(db, 'glute-bridge')).toThrow(TooManyKeptLifts);
  expect(keptRowsAll(db)).toHaveLength(MAX_KEPT_LIFTS);
  // Already kept is still fine at the cap
  expect(keepLift(db, EXTRA[3]).exerciseId).toBe(EXTRA[3]);
  stopKeeping(db, liveKeptLifts(db)[0].clientId);
  expect(keepLift(db, 'glute-bridge').exerciseId).toBe('glute-bridge');
});

it('"Stop adding this" tombstones the row; Undo keeps it again in its old place', async () => {
  keepLift(db, 'glute-bridge', '2026-12-01T10:00:00.000Z');
  const face = keepLift(db, 'db-shoulder-press', '2026-12-05T10:00:00.000Z');
  keepLift(db, 'goblet-squat', '2026-12-09T10:00:00.000Z');
  const removed = stopKeeping(db, face.clientId)!;
  expect(removed.exerciseId).toBe('db-shoulder-press');
  expect(isKept(db, 'db-shoulder-press')).toBe(false);
  expect(db.select().from(keptLifts).all().find((r) => r.clientId === face.clientId)?.deletedAt).not.toBeNull();
  expect(stopKeeping(db, face.clientId)).toBeNull();
  restoreKept(db, removed);
  expect(liveKeptLifts(db).map((r) => r.exerciseId)).toEqual(['glute-bridge', 'db-shoulder-press', 'goblet-squat']);
});

it('a keep never sent, then removed, leaves no op behind', () => {
  const row = keepLift(db, 'glute-bridge');
  stopKeeping(db, row.clientId);
  expect(ops()).toEqual([]);
});

it('the outbox validator takes catalogue ids only, at most 24 hours ahead', () => {
  const ok = { clientId: 'c0000000-0000-4000-8000-00000000000c', exerciseId: 'glute-bridge', addedAt: AT };
  expect(validateInput('kept_lifts', ok, 'create')).toBeNull();
  expect(validateInput('kept_lifts', { ...ok, exerciseId: 'not-in-catalogue' }, 'create')).not.toBeNull();
  expect(validateInput('kept_lifts', { ...ok, addedAt: '2026-12-14T16:00:00.000Z' }, 'create')).not.toBeNull();
  expect(validateInput('kept_lifts', { ...ok, sets: 3 }, 'create')).not.toBeNull();
});

it('an id the catalogue no longer has: skipped for sessions, still listed for Settings, still counted', () => {
  keepLift(db, 'glute-bridge', '2026-12-01T10:00:00.000Z');
  keepLift(db, 'db-shoulder-press', '2026-12-02T10:00:00.000Z');
  db.run(sql`update kept_lifts set exerciseId = 'retired-lift' where exerciseId = 'db-shoulder-press'`);
  expect(liveKeptLifts(db).map((r) => r.exerciseId)).toEqual(['glute-bridge']);
  expect(keptRowsAll(db).map((r) => r.exerciseId)).toEqual(['glute-bridge', 'retired-lift']);
  for (let i = 0; i < 18; i++) keepLift(db, EXTRA[i]);
  expect(() => keepLift(db, 'goblet-squat')).toThrow(TooManyKeptLifts);
});
