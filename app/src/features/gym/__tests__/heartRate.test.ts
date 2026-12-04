/**
 * Gym heart rate (design goal 6; activity.md §2): per-set summaries with recovery, cardio windows,
 * the session read, and the re-reads that send it once the band has synced.
 */
import Storage from 'expo-sqlite/kv-store';

import { SetHeartRate, WorkoutSessionInput } from '@nokaru/shared';
import { createMemoryDb } from '@/data/db.memory';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { outbox } from '@/data/schema';
import { setHcForTests, type HrSample, type WindowTotals, type WorkoutRead } from '@/features/health/hc';
import { cardioWindow, readGymNumbers, setHeartRate, setWindows } from '../heartRate';
import { GYM_HR_AT_KEY, GYM_HR_EVERY_MS, rereadGymNumbers } from '../hrRereads';
import { workoutSessions, type WorkoutCardio, type WorkoutSet } from '../schema';
import { reviewCopy, setHrText } from '../review';

const S = 1_000;
const M = 60 * S;
const T0 = Date.parse('2026-12-01T16:00:00.000Z');
const ZEPP = 'com.huami.watch.hmwatchmanager';
const iso = (ms: number) => new Date(ms).toISOString();
/** One sample a second from `from` to `to`, at `bpm(t)`. */
const series = (from: number, to: number, bpm: (at: number) => number): HrSample[] => {
  const out: HrSample[] = [];
  for (let at = from; at <= to; at += S) out.push({ at, bpm: bpm(at) });
  return out;
};
const set = (exerciseId: string, setIndex: number, doneAt: number | null, extra: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  swapId: null,
  setIndex,
  warmup: false,
  weight: 35,
  unit: 'lb',
  reps: doneAt == null ? null : 10,
  done: doneAt != null,
  doneAt: doneAt == null ? null : iso(doneAt),
  hr: null,
  ...extra,
});

afterEach(() => {
  setHcForTests(null);
  Storage.removeItemSync(GYM_HR_AT_KEY);
});

describe('a set’s heart rate', () => {
  it('average and max over the set, and the fall in the minute after', () => {
    const samples = [...series(T0, T0 + 40 * S, (at) => 110 + (at - T0) / 1000), ...series(T0 + 41 * S, T0 + 2 * M, () => 120)];
    // During: 110..150 (avg 130, max 150); its last 10 s 140..150 (145); a minute later 120
    expect(setHeartRate(samples, T0, T0 + 40 * S)).toEqual({ avg: 130, max: 150, recoveryDrop: 25 });
  });

  it('a rate that rose after the set is a 0 drop, never negative (the server refuses one)', () => {
    const samples = [...series(T0, T0 + 30 * S, () => 120), ...series(T0 + 31 * S, T0 + 2 * M, () => 160)];
    expect(setHeartRate(samples, T0, T0 + 30 * S)).toEqual({ avg: 120, max: 120, recoveryDrop: 0 });
  });

  it('no reading a minute after: the drop is null; no reading during the set: no summary', () => {
    expect(setHeartRate(series(T0, T0 + 30 * S, () => 125), T0, T0 + 30 * S)).toEqual({ avg: 125, max: 125, recoveryDrop: null });
    expect(setHeartRate(series(T0 + 2 * M, T0 + 3 * M, () => 125), T0, T0 + 30 * S)).toBeNull();
  });

  it('strap artifacts outside 20–250 are null; the result always parses as the server parses it', () => {
    const spike = [...series(T0, T0 + 10 * S, () => 240), { at: T0 + 5 * S, bpm: 400 }];
    const r = setHeartRate(spike, T0, T0 + 10 * S)!;
    expect(r.max).toBeNull();
    expect(SetHeartRate.safeParse(r).success).toBe(true);
    const low = setHeartRate(series(T0, T0 + 10 * S, () => 12), T0, T0 + 10 * S)!;
    expect(low).toMatchObject({ avg: null, max: null });
    expect(SetHeartRate.safeParse(low).success).toBe(true);
  });
});

describe('windows', () => {
  it('each done set runs from the previous one done (or the session start) to its own doneAt', () => {
    const sets = [set('squat', 1, T0 + 5 * M), set('squat', 0, T0 + 2 * M), set('row', 0, null), set('row', 1, T0 + 9 * M, { done: true, doneAt: null })];
    expect(setWindows(sets, T0).map((w) => [w.set.exerciseId, w.set.setIndex, w.window.start - T0, w.window.end - T0])).toEqual([
      ['squat', 0, 0, 2 * M],
      ['squat', 1, 2 * M, 5 * M],
    ]);
  });

  it('a cardio block: its startedAt plus its minutes; older rows from the session’s ends', () => {
    const block = (kind: WorkoutCardio['kind'], minutes: number, startedAt: number | null = null): WorkoutCardio => ({ kind, minutes, inclinePct: null, speed: null, startedAt: startedAt == null ? null : iso(startedAt) });
    const end = T0 + 60 * M;
    expect(cardioWindow(block('finisher', 10, T0 + 45 * M), T0, end)).toEqual({ start: T0 + 45 * M, end: T0 + 55 * M });
    expect(cardioWindow(block('warmup', 5), T0, end)).toEqual({ start: T0, end: T0 + 5 * M });
    expect(cardioWindow(block('finisher', 10), T0, end)).toEqual({ start: end - 10 * M, end });
    expect(cardioWindow(block('incline_walk', 0), T0, end)).toBeNull();
  });
});

describe('reading a session', () => {
  const totals = (t: Partial<WindowTotals>): WindowTotals => ({ avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [], ...t });
  const session = {
    startedAt: iso(T0),
    endedAt: iso(T0 + 30 * M),
    sets: [set('squat', 0, T0 + 3 * M), set('squat', 1, null)],
    cardio: [{ kind: 'finisher' as const, minutes: 10, inclinePct: null, speed: null, startedAt: iso(T0 + 20 * M) }],
  };
  const hc = (reads: WorkoutRead[], samples: HrSample[]) =>
    setHcForTests({
      grantedWorkoutReads: async () => new Set(reads),
      workoutWindowTotals: async () => totals({ avgHr: 131, maxHr: 162, activeKcal: 310, origins: [ZEPP] }),
      heartRateSamples: async () => samples,
    });

  it('the session, each done set and each block; undone sets untouched', async () => {
    hc(['HeartRate', 'ActiveCaloriesBurned'], series(T0, T0 + 5 * M, () => 128));
    const n = (await readGymNumbers(session, T0 + 40 * M))!;
    expect(n.enrichment).toMatchObject({ avgHr: 131, maxHr: 162, activeKcal: 310, from: [ZEPP] });
    expect(n.sets[0].hr).toEqual({ avg: 128, max: 128, recoveryDrop: 0 });
    expect(n.sets[1]).toEqual(session.sets[1]);
    expect(n.cardio[0].enrichment).toMatchObject({ avgHr: 131 });
    // What goes up passes the server's own session schema
    expect(WorkoutSessionInput.partial().safeParse({ enrichment: n.enrichment, sets: n.sets, cardio: n.cardio }).success).toBe(true);
  });

  it('without heart rate granted, sets get no samples read; with no read at all, nothing', async () => {
    const samples = jest.fn(async () => [] as HrSample[]);
    setHcForTests({ grantedWorkoutReads: async () => new Set<WorkoutRead>(['ActiveCaloriesBurned']), workoutWindowTotals: async () => totals({ activeKcal: 90 }), heartRateSamples: samples });
    expect((await readGymNumbers(session, T0 + 40 * M))?.enrichment.activeKcal).toBe(90);
    expect(samples).not.toHaveBeenCalled();
    setHcForTests({ grantedWorkoutReads: async () => new Set() });
    await expect(readGymNumbers(session, T0 + 40 * M)).resolves.toBeNull();
  });
});

describe('re-reads', () => {
  const row = (clientId: string, endedAt: number | null, extra: Record<string, unknown> = {}) => ({
    clientId,
    documentId: `d-${clientId}`,
    updatedAt: iso(T0),
    localDate: '2026-12-01',
    startedAt: iso((endedAt ?? T0 + 30 * M) - 30 * M),
    endedAt: endedAt == null ? null : iso(endedAt),
    sequenceNo: 1,
    planWeek: 1,
    sets: [set('squat', 0, (endedAt ?? T0) - 20 * M)],
    cardio: [],
    ...extra,
  });
  const NOW = T0 + 2 * 3_600_000;
  const found = () =>
    setHcForTests({
      grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate']),
      workoutWindowTotals: async () => ({ avgHr: 120, maxHr: 150, activeKcal: null, totalKcal: null, distanceM: null, origins: [ZEPP] }),
      heartRateSamples: async (from: string) => series(Date.parse(from), Date.parse(from) + 20 * M, () => 120),
    });

  it('recent finished sessions without numbers get one update; others are left alone', async () => {
    useAppConfig.setState({ gymHrPatch: true });
    const db = createMemoryDb();
    db.insert(workoutSessions)
      .values([
        row('recent', NOW - 3_600_000),
        row('open', null),
        row('old', NOW - 3 * 86_400_000),
        row('has', NOW - 3_600_000, { enrichment: { avgHr: 100, maxHr: 110, activeKcal: null, distanceM: null, from: [], readAt: iso(NOW) } }),
      ] as never)
      .run();
    found();
    await expect(rereadGymNumbers(db, NOW)).resolves.toBe(1);
    const ops = db.select().from(outbox).all();
    expect(ops.map((o) => [o.clientId, o.op])).toEqual([['recent', 'update']]);
    // Only the numbers go out, never sets or cardio (they'd overwrite another phone's edit)
    expect(Object.keys(ops[0].payload).sort()).toEqual(['enrichment', 'setHeartRates']);
    expect(ops[0].payload.setHeartRates).toEqual([{ exerciseId: 'squat', setIndex: 0, hr: expect.objectContaining({ avg: 120 }) }]);
    // The local copy shows it at once
    const local = db.select().from(workoutSessions).all().find((x) => x.clientId === 'recent')!;
    expect(local.sets[0].hr).toMatchObject({ avg: 120 });
    useAppConfig.setState({ gymHrPatch: false });
  });

  it('a server that does not announce the patch gets the whole sets and cardio, as before (QA 2 on #357)', async () => {
    useAppConfig.setState({ gymHrPatch: false });
    const db = createMemoryDb();
    db.insert(workoutSessions).values([row('recent', NOW - 3_600_000)] as never).run();
    found();
    await expect(rereadGymNumbers(db, NOW)).resolves.toBe(1);
    const [op] = db.select().from(outbox).all();
    expect(Object.keys(op.payload).sort()).toEqual(['cardio', 'enrichment', 'sets']);
    expect((op.payload.sets as WorkoutSet[])[0].hr).toMatchObject({ avg: 120 });
  });

  it('at most every 10 minutes; a review opening reads its own session at once, up to 30 days back', async () => {
    const db = createMemoryDb();
    db.insert(workoutSessions).values([row('old', NOW - 5 * 86_400_000)] as never).run();
    const read = jest.fn(async () => ({ avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [] }));
    setHcForTests({ grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate']), workoutWindowTotals: read, heartRateSamples: async () => [] });
    await rereadGymNumbers(db, NOW);
    expect(read).not.toHaveBeenCalled(); // 5 days: outside the foreground window
    found();
    await expect(rereadGymNumbers(db, NOW + M, { clientId: 'old' })).resolves.toBe(1);
    // The foreground pass waits its 10 minutes
    Storage.setItemSync(GYM_HR_AT_KEY, String(NOW));
    await expect(rereadGymNumbers(db, NOW + GYM_HR_EVERY_MS - 1)).resolves.toBe(0);
  });

  it('a session still waiting is read at most every 10 minutes on foreground (QA mutant on #352)', async () => {
    const db = createMemoryDb();
    db.insert(workoutSessions).values([row('recent', NOW - 3_600_000)] as never).run();
    const samples = jest.fn(async () => [] as HrSample[]);
    setHcForTests({
      grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate']),
      workoutWindowTotals: async () => ({ avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [] }),
      heartRateSamples: samples,
    });
    await rereadGymNumbers(db, NOW);
    expect(samples).toHaveBeenCalledTimes(1);
    // Foregrounds within 10 minutes read nothing
    await rereadGymNumbers(db, NOW + M);
    await rereadGymNumbers(db, NOW + GYM_HR_EVERY_MS - 1);
    expect(samples).toHaveBeenCalledTimes(1);
    // Then it reads again
    await rereadGymNumbers(db, NOW + GYM_HR_EVERY_MS);
    expect(samples).toHaveBeenCalledTimes(2);
  });

  it('nothing there yet writes nothing', async () => {
    const db = createMemoryDb();
    db.insert(workoutSessions).values([row('recent', NOW - 3_600_000)] as never).run();
    setHcForTests({
      grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate']),
      workoutWindowTotals: async () => ({ avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [] }),
      heartRateSamples: async () => [],
    });
    await expect(rereadGymNumbers(db, NOW)).resolves.toBe(0);
    expect(db.select().from(outbox).all()).toHaveLength(0);
  });
});

describe('the review line', () => {
  it('"128 avg · 151 max · −24 in 1 min", read aloud in words; nothing without numbers', () => {
    expect(setHrText({ avg: 128, max: 151, recoveryDrop: 24 })).toEqual({
      text: '128 avg · 151 max · −24 in 1 min',
      spoken: 'Heart rate 128 average, 151 highest, fell 24 in the minute after',
    });
    expect(setHrText({ avg: 128, max: null, recoveryDrop: null })?.text).toBe('128 avg');
    expect(setHrText({ avg: null, max: null, recoveryDrop: null })).toBeNull();
    expect(setHrText(null)).toBeNull();
    expect(reviewCopy['hr.drop']).toContain('−');
  });
});

it('the read throttle goes with the account (security on #352)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { clearGymAccountState } = require('../accountState') as typeof import('../accountState');
  Storage.setItemSync(GYM_HR_AT_KEY, '123');
  clearGymAccountState();
  expect(Storage.getItemSync(GYM_HR_AT_KEY)).toBeNull();
});

