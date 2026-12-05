/**
 * Workout enrichment (docs/contracts/activity.md §2–§4): what the app stores and sends always
 * passes the server's ActivityEnrichment, the reads are asked for once, and a later foreground
 * re-reads workouts that were saved before the band synced.
 */
import Storage from 'expo-sqlite/kv-store';

import { ActivityEnrichment as ServerEnrichment } from '@nokaru/shared';
import { createMemoryDb } from '@/data/db.memory';
import { outbox } from '@/data/schema';
import { setHcForTests, type WindowTotals, type WorkoutRead } from '@/features/health/hc';
import { activitySessions } from '../schema';
import { askWorkoutReadsOnce, workoutReadsNotNow, workoutReadsOffered, enrichmentEmpty, readEnrichment, sourceNames, toEnrichment, TOTAL_KCAL_ASKED_KEY, WORKOUT_READS_ASKED_KEY } from '../enrichment';
import { REREAD_AT_KEY, REREAD_EVERY_MS, rereadWorkoutEnrichment } from '../rereads';

const ZEPP = 'com.huami.watch.hmwatchmanager';
const T = Date.parse('2026-12-01T18:00:00.000Z');
const totals = (t: Partial<WindowTotals>): WindowTotals => ({ avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [], ...t });

afterEach(() => {
  setHcForTests(null);
  Storage.removeItemSync(WORKOUT_READS_ASKED_KEY);
  Storage.removeItemSync(TOTAL_KCAL_ASKED_KEY);
  Storage.removeItemSync(REREAD_AT_KEY);
});

describe('toEnrichment: only what the server accepts', () => {
  it('rounds heart rate, keeps 1 decimal, and the result parses as the server parses it', () => {
    const e = toEnrichment(totals({ avgHr: 128.4, maxHr: 151, activeKcal: 220.37, distanceM: 3210.55, origins: [ZEPP] }), T);
    expect(e).toMatchObject({ avgHr: 128, maxHr: 151, activeKcal: 220.4, distanceM: 3210.6, from: [ZEPP] });
    // The read time in the phone's zone, with its offset: the same instant in every zone (the date
    // itself is the next day in Auckland, App 1 on 3477832d)
    expect(e.readAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000[+-]\d{2}:\d{2}$/);
    expect(Date.parse(e.readAt)).toBe(T);
    expect(ServerEnrichment.safeParse(e).success).toBe(true);
  });

  it('a strap artifact outside 20–250 is null; a max below the average is dropped', () => {
    expect(toEnrichment(totals({ avgHr: 12, maxHr: 255 }), T)).toMatchObject({ avgHr: null, maxHr: null });
    expect(toEnrichment(totals({ avgHr: 140, maxHr: 130 }), T)).toMatchObject({ avgHr: 140, maxHr: null });
    expect(toEnrichment(totals({ activeKcal: 12_000, distanceM: 2_000_000 }), T)).toMatchObject({ activeKcal: null, distanceM: null });
  });

  it('total calories stand in only without active calories: never both, same range', () => {
    expect(toEnrichment(totals({ totalKcal: 312.44 }), T)).toMatchObject({ activeKcal: null, totalKcal: 312.4 });
    expect(toEnrichment(totals({ activeKcal: 200, totalKcal: 312 }), T)).toMatchObject({ activeKcal: 200, totalKcal: null });
    expect(toEnrichment(totals({ totalKcal: 12_000 }), T)).toMatchObject({ totalKcal: null });
    expect(enrichmentEmpty(toEnrichment(totals({ totalKcal: 300 }), T))).toBe(false);
    // The key is always sent, null when there's none (QA 3 on #511): a 1.4–1.6 re-read leaves it out
    // and the server keeps a stored total then, so a current read must say null outright
    expect(toEnrichment(totals({}), T)).toHaveProperty('totalKcal', null);
    expect(toEnrichment(totals({ activeKcal: 200, totalKcal: 312 }), T)).toHaveProperty('totalKcal', null);
    // What we send passes the server's own rule (a total is refused alongside active calories)
    expect(ServerEnrichment.safeParse(toEnrichment(totals({ totalKcal: 312.44 }), T)).success).toBe(true);
    expect(ServerEnrichment.safeParse(toEnrichment(totals({ activeKcal: 200, totalKcal: 312 }), T)).success).toBe(true);
  });

  it('`from` keeps real package names only, once each, at most 10', () => {
    const junk = ['not a package', 'nodots', '1bad.start', 'x'.repeat(250) + '.y.toolong'];
    const many = Array.from({ length: 14 }, (_, i) => `com.example.app${i}`);
    const e = toEnrichment(totals({ origins: [ZEPP, ZEPP, ...junk, ...many] }), T);
    expect(e.from[0]).toBe(ZEPP);
    expect(e.from).toHaveLength(10);
    expect(e.from.some((f) => junk.includes(f))).toBe(false);
    expect(ServerEnrichment.safeParse(e).success).toBe(true);
  });

  it('an empty read is "read, nothing there yet", which the server also takes', () => {
    const e = toEnrichment(totals({}), T);
    expect(enrichmentEmpty(e)).toBe(true);
    expect(enrichmentEmpty(null)).toBe(true);
    expect(enrichmentEmpty({ ...e, activeKcal: 5 })).toBe(false);
    expect(ServerEnrichment.safeParse(e).success).toBe(true);
  });
});

describe('sourceNames', () => {
  it('names the usual apps, leaves Nokaru out, and joins the rest', () => {
    expect(sourceNames([ZEPP])).toBe('Zepp');
    expect(sourceNames(['app.nokaru', ZEPP, 'com.strava'])).toBe('Zepp and Strava');
    expect(sourceNames(['com.example.trail', 'com.fitbit.FitbitMobile', ZEPP])).toBe('Trail, Fitbit and Zepp');
    expect(sourceNames(['app.nokaru'])).toBe('');
  });
});

describe('asking for the workout reads', () => {
  it('offered exactly when the ask would bring up a sheet; checking never asks; Not now ends it', async () => {
    const request = jest.fn(async () => new Set<WorkoutRead>());
    setHcForTests({ hcStatus: async () => 'unavailable', grantedWorkoutReads: async () => new Set(), requestWorkoutReads: request });
    expect(await workoutReadsOffered()).toBe(false);
    setHcForTests({ hcStatus: async () => 'available', grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate']), requestWorkoutReads: request });
    expect(await workoutReadsOffered()).toBe(true);
    expect(request).not.toHaveBeenCalled();
    workoutReadsNotNow();
    expect(await workoutReadsOffered()).toBe(false);
    await askWorkoutReadsOnce();
    expect(request).not.toHaveBeenCalled();
  });

  it('offered for total calories alone to someone asked before 1.7 who lacks it', async () => {
    Storage.setItemSync(WORKOUT_READS_ASKED_KEY, '1');
    setHcForTests({ hcStatus: async () => 'available', grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate']) });
    expect(await workoutReadsOffered()).toBe(true);
    setHcForTests({ hcStatus: async () => 'available', grantedWorkoutReads: async () => new Set<WorkoutRead>(['TotalCaloriesBurned']) });
    expect(await workoutReadsOffered()).toBe(false);
  });

  it('asks once, the first time, and never again (even when declined)', async () => {
    const request = jest.fn(async () => new Set<WorkoutRead>());
    setHcForTests({ hcStatus: async () => 'available', grantedWorkoutReads: async () => new Set(), requestWorkoutReads: request });
    await askWorkoutReadsOnce();
    await askWorkoutReadsOnce();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('never asks without Health Connect, or when every read is already granted', async () => {
    const request = jest.fn(async () => new Set<WorkoutRead>());
    setHcForTests({ hcStatus: async () => 'unavailable', grantedWorkoutReads: async () => new Set(), requestWorkoutReads: request });
    await askWorkoutReadsOnce();
    setHcForTests({
      hcStatus: async () => 'available',
      grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate', 'ActiveCaloriesBurned', 'Distance', 'TotalCaloriesBurned']),
      requestWorkoutReads: request,
    });
    await askWorkoutReadsOnce();
    expect(request).not.toHaveBeenCalled();
  });

  it('someone asked before total calories (1.7) is asked for that one alone, once', async () => {
    Storage.setItemSync(WORKOUT_READS_ASKED_KEY, '1');
    const request = jest.fn(async () => new Set<WorkoutRead>());
    setHcForTests({ hcStatus: async () => 'available', grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate']), requestWorkoutReads: request });
    await askWorkoutReadsOnce();
    await askWorkoutReadsOnce();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(['TotalCaloriesBurned']);
  });

  it('a first ask covers total calories too, so it never asks a second time', async () => {
    const request = jest.fn(async () => new Set<WorkoutRead>());
    setHcForTests({ hcStatus: async () => 'available', grantedWorkoutReads: async () => new Set(), requestWorkoutReads: request });
    await askWorkoutReadsOnce();
    await askWorkoutReadsOnce();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]).toEqual([]);
  });

  it('reading with nothing granted is null (not an empty read); with reads, the window is read', async () => {
    const totalsFn = jest.fn(async () => totals({ avgHr: 120, origins: [ZEPP] }));
    setHcForTests({ grantedWorkoutReads: async () => new Set(), workoutWindowTotals: totalsFn });
    await expect(readEnrichment(T - 1_800_000, T, T)).resolves.toBeNull();
    expect(totalsFn).not.toHaveBeenCalled();
    setHcForTests({ grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate']), workoutWindowTotals: totalsFn });
    await expect(readEnrichment(T - 1_800_000, T, T)).resolves.toMatchObject({ avgHr: 120, from: [ZEPP] });
    expect(totalsFn).toHaveBeenCalledWith('2026-12-01T17:30:00.000Z', '2026-12-01T18:00:00.000Z', new Set(['HeartRate']));
  });
});

describe('re-reads after the band syncs', () => {
  const row = (clientId: string, endedAt: number, extra: Partial<typeof activitySessions.$inferInsert> = {}) => ({
    clientId,
    documentId: `doc-${clientId}`,
    updatedAt: new Date(endedAt).toISOString(),
    localDate: '2026-12-01',
    type: 'walk' as const,
    startedAt: new Date(endedAt - 1_800_000).toISOString(),
    endedAt: new Date(endedAt).toISOString(),
    movingSeconds: 1_800,
    pauses: [],
    source: 'nokaru' as const,
    ...extra,
  });
  const reading = (t: Partial<WindowTotals>) =>
    setHcForTests({ grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate']), workoutWindowTotals: async () => totals(t) });
  const queued = (db: ReturnType<typeof createMemoryDb>) => db.select().from(outbox).all();

  it('recent workouts still waiting (own or imported) get their numbers through the outbox; others are left alone', async () => {
    const db = createMemoryDb();
    const filled = toEnrichment(totals({ avgHr: 99 }), T - 3_600_000);
    db.insert(activitySessions)
      .values([
        row('waiting', T - 3_600_000),
        row('empty-read', T - 3_600_000, { enrichment: toEnrichment(totals({}), T - 3_600_000) }),
        row('has-numbers', T - 3_600_000, { enrichment: filled }),
        row('old', T - 3 * 86_400_000),
        row('imported', T - 3_600_000, { source: 'health_connect', hcRecordId: 'hc-1' }),
        row('deleted', T - 3_600_000, { deletedAt: new Date(T).toISOString() }),
      ])
      .run();
    reading({ avgHr: 131, maxHr: 150, origins: [ZEPP] });
    await expect(rereadWorkoutEnrichment(db, T)).resolves.toBe(3);
    const ops = queued(db);
    // Imported workouts are re-read too (their app's numbers can also arrive late)
    expect(ops.map((o) => [o.clientId, o.op]).sort()).toEqual([
      ['empty-read', 'update'],
      ['imported', 'update'],
      ['waiting', 'update'],
    ]);
    const stored = db.select().from(activitySessions).all().find((r) => r.clientId === 'waiting')!;
    expect(stored.enrichment).toMatchObject({ avgHr: 131, maxHr: 150, from: [ZEPP] });
  });

  it('nothing there yet writes nothing; it tries again only after 10 minutes', async () => {
    const db = createMemoryDb();
    db.insert(activitySessions).values([row('waiting', T - 600_000)]).run();
    reading({});
    await expect(rereadWorkoutEnrichment(db, T)).resolves.toBe(0);
    expect(queued(db)).toHaveLength(0);
    reading({ avgHr: 120 });
    await expect(rereadWorkoutEnrichment(db, T + 60_000)).resolves.toBe(0); // too soon
    await expect(rereadWorkoutEnrichment(db, T + REREAD_EVERY_MS)).resolves.toBe(1);
  });

  it('no workout read granted: nothing is read or queued', async () => {
    const db = createMemoryDb();
    db.insert(activitySessions).values([row('waiting', T - 600_000)]).run();
    const totalsFn = jest.fn(async () => totals({ avgHr: 120 }));
    setHcForTests({ grantedWorkoutReads: async () => new Set(), workoutWindowTotals: totalsFn });
    await expect(rereadWorkoutEnrichment(db, T)).resolves.toBe(0);
    expect(totalsFn).not.toHaveBeenCalled();
    expect(queued(db)).toHaveLength(0);
  });
});
