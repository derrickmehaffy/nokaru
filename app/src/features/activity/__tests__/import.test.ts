/**
 * The import pass (docs/contracts/activity.md §3): off until turned on, throttled, and what it
 * queues passes the outbox's strict validation (the server's ActivitySessionInput).
 */
import Storage from 'expo-sqlite/kv-store';

import { createMemoryDb } from '@/data/db.memory';
import { outbox } from '@/data/schema';
import { setHcForTests, type HcExercise, type ImportGrants, type WorkoutRead } from '@/features/health/hc';
import { workoutSessions } from '@/features/gym/schema';
import { IMPORT_AT_KEY, IMPORT_EVERY_MS, IMPORT_HISTORY_KEY, IMPORT_ON_KEY, runImport, setImportHistory, setImportOn } from '../import';
import { activitySessions } from '../schema';

const M = 60_000;
const H = 60 * M;
const NOW = Date.parse('2026-12-01T18:00:00.000Z');
const ZEPP = 'com.huami.watch.hmwatchmanager';
const TZ = 'America/Los_Angeles';
const iso = (ms: number) => new Date(ms).toISOString();
const rec = (id: string, start: number, end: number, extra: Partial<HcExercise> = {}): HcExercise => ({
  id,
  origin: ZEPP,
  exerciseType: 56,
  startTime: iso(start),
  endTime: iso(end),
  paused: [],
  ...extra,
});

let sessions: jest.Mock;
const hc = (records: HcExercise[], grants: ImportGrants = { exercise: true, history: false }, reads = new Set<WorkoutRead>(['HeartRate', 'Distance'])) => {
  sessions = jest.fn(async () => records);
  setHcForTests({
    grantedImportReads: async () => grants,
    exerciseSessions: sessions,
    grantedWorkoutReads: async () => reads,
    workoutWindowTotals: async () => ({ avgHr: 141, maxHr: 166, activeKcal: null, totalKcal: null, distanceM: 5012.3, origins: [ZEPP] }),
  });
};
const ops = (db: ReturnType<typeof createMemoryDb>) => db.select().from(outbox).all();

beforeEach(() => setImportOn(true));
afterEach(() => {
  setHcForTests(null);
  for (const k of [IMPORT_ON_KEY, IMPORT_HISTORY_KEY, IMPORT_AT_KEY]) Storage.removeItemSync(k);
});

it('off: nothing is read', async () => {
  setImportOn(false);
  hc([rec('r1', NOW - 2 * H, NOW - H)]);
  await expect(runImport(createMemoryDb(), NOW, TZ)).resolves.toEqual({ created: 0, merged: 0 });
  expect(sessions).not.toHaveBeenCalled();
});

it('a run from another app becomes an import row the server would accept', async () => {
  const db = createMemoryDb();
  hc([rec('r1', NOW - 2 * H, NOW - H, { paused: [{ startTime: iso(NOW - 90 * M), endTime: iso(NOW - 85 * M) }] })]);
  await expect(runImport(db, NOW, TZ)).resolves.toEqual({ created: 1, merged: 0 });
  const [op] = ops(db);
  expect(op).toMatchObject({ entity: 'activity_sessions', op: 'create' });
  expect(op.payload).toMatchObject({
    localDate: '2026-12-01',
    type: 'run',
    movingSeconds: 55 * 60,
    pauses: [{ from: iso(NOW - 90 * M), to: iso(NOW - 85 * M) }],
    distanceM: 5012.3,
    distanceSource: 'health_connect', // SEC-067: always labelled
    feel: null,
    notes: null,
    source: 'health_connect',
    hcRecordId: 'r1',
    hcOrigin: ZEPP,
    enrichment: expect.objectContaining({ avgHr: 141, maxHr: 166, from: [ZEPP] }),
    timeZone: TZ,
  });
  expect(db.select().from(activitySessions).all()).toHaveLength(1);
  // Reads the last 30 days
  expect(sessions).toHaveBeenCalledWith(iso(NOW - 30 * 24 * H), iso(NOW));
});

it('a record over a Nokaru workout merges into it; an import row holding it is tombstoned first', async () => {
  const db = createMemoryDb();
  const base = { updatedAt: iso(NOW), localDate: '2026-12-01', movingSeconds: 3000, pauses: [], type: 'walk' as const };
  db.insert(activitySessions)
    .values([
      { ...base, clientId: 'mine', documentId: 'd-mine', startedAt: iso(NOW - 2 * H), endedAt: iso(NOW - H), source: 'nokaru' },
      { ...base, clientId: 'imp', documentId: 'd-imp', startedAt: iso(NOW - 2 * H), endedAt: iso(NOW - H), source: 'health_connect', hcRecordId: 'r1', hcOrigin: ZEPP },
    ])
    .run();
  hc([rec('r1', NOW - 2 * H + M, NOW - H)]);
  await expect(runImport(db, NOW, TZ)).resolves.toEqual({ created: 0, merged: 1 });
  expect(ops(db).map((o) => [o.clientId, o.op])).toEqual([
    ['imp', 'delete'],
    ['mine', 'update'],
  ]);
  expect(ops(db)[1].payload).toMatchObject({ hcRecordId: 'r1', hcOrigin: ZEPP, enrichment: expect.objectContaining({ avgHr: 141 }) });
  // A merge never fills the workout's own distance, so it has no source to label (SEC-067)
  expect(ops(db)[1].payload).not.toHaveProperty('distanceM');
  expect(ops(db)[1].payload).not.toHaveProperty('distanceSource');
});

it('without workout reads a merge still sets the record, keeping the workout’s own numbers', async () => {
  const db = createMemoryDb();
  db.insert(activitySessions)
    .values({ clientId: 'mine', documentId: 'd', updatedAt: iso(NOW), localDate: '2026-12-01', type: 'walk', startedAt: iso(NOW - 2 * H), endedAt: iso(NOW - H), movingSeconds: 3600, pauses: [], source: 'nokaru' })
    .run();
  hc([rec('r1', NOW - 2 * H, NOW - H)], { exercise: true, history: false }, new Set());
  await runImport(db, NOW, TZ);
  expect(ops(db)[0].payload).toEqual({ hcRecordId: 'r1', hcOrigin: ZEPP });
});

it('a gym day’s band session gets no row', async () => {
  const db = createMemoryDb();
  db.insert(workoutSessions)
    .values({ clientId: 'g', updatedAt: iso(NOW), localDate: '2026-12-01', startedAt: iso(NOW - 3 * H), endedAt: iso(NOW - H), sequenceNo: 1, planWeek: 1, sets: [], cardio: [] } as never)
    .run();
  hc([rec('lift', NOW - 3 * H, NOW - H, { exerciseType: 70 })]);
  await expect(runImport(db, NOW, TZ)).resolves.toEqual({ created: 0, merged: 0 });
});

it('runs at most every 15 minutes, unless forced (just turned on)', async () => {
  const db = createMemoryDb();
  hc([]);
  await runImport(db, NOW, TZ);
  await runImport(db, NOW + M, TZ);
  expect(sessions).toHaveBeenCalledTimes(1);
  await runImport(db, NOW + 2 * M, TZ, { force: true });
  await runImport(db, NOW + IMPORT_EVERY_MS + 2 * M, TZ);
  expect(sessions).toHaveBeenCalledTimes(3);
});

it('history reaches a year back only with the permission and the setting', async () => {
  const db = createMemoryDb();
  setImportHistory(true);
  hc([], { exercise: true, history: false });
  await runImport(db, NOW, TZ, { force: true });
  expect(sessions).toHaveBeenLastCalledWith(iso(NOW - 30 * 24 * H), iso(NOW));
  hc([], { exercise: true, history: true });
  await runImport(db, NOW, TZ, { force: true });
  expect(sessions).toHaveBeenLastCalledWith(iso(NOW - 365 * 24 * H), iso(NOW));
});

it('no Exercise permission, a failing read, or a bad origin: nothing queued, never throws', async () => {
  const db = createMemoryDb();
  hc([rec('r1', NOW - 2 * H, NOW - H)], { exercise: false, history: false });
  await runImport(db, NOW, TZ, { force: true });
  expect(sessions).not.toHaveBeenCalled();
  setHcForTests({
    grantedImportReads: async () => ({ exercise: true, history: false }),
    exerciseSessions: async () => {
      throw new Error('SecurityException');
    },
  });
  await expect(runImport(db, NOW, TZ, { force: true })).resolves.toEqual({ created: 0, merged: 0 });
  hc([rec('r1', NOW - 2 * H, NOW - H, { origin: 'not a package' })]);
  await expect(runImport(db, NOW, TZ, { force: true })).resolves.toEqual({ created: 0, merged: 0 });
  expect(ops(db)).toHaveLength(0);
});
