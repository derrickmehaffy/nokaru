/**
 * The workout reads in the Health Connect adapter (1.4.0, docs/contracts/activity.md §2 and §4):
 * which reads are held, the permission sheet, and a window's totals, each type on its own so a
 * missing permission or a failed read only blanks its own numbers.
 */
import { PermissionsAndroid, Platform } from 'react-native';
import * as lib from 'react-native-health-connect';

import {
  exerciseSessions,
  grantedImportReads,
  grantedWorkoutReads,
  requestImportReads,
  requestWorkoutReads,
  setHcForTests,
  WORKOUT_READS,
  workoutWindowTotals,
} from '../hc';

jest.mock('react-native-health-connect', () => ({
  SdkAvailabilityStatus: { SDK_UNAVAILABLE: 1, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2, SDK_AVAILABLE: 3 },
  getSdkStatus: jest.fn(),
  initialize: jest.fn(),
  getGrantedPermissions: jest.fn(),
  requestPermission: jest.fn(),
  openHealthConnectSettings: jest.fn(),
  aggregateGroupByPeriod: jest.fn(),
  aggregateRecord: jest.fn(),
  readRecords: jest.fn(),
}));

const m = lib as jest.Mocked<typeof lib>;
const ALL = new Set(WORKOUT_READS);
const START = '2026-12-01T17:00:00.000Z';
const END = '2026-12-01T17:40:00.000Z';
const ZEPP = 'com.huami.watch.hmwatchmanager';

type Agg = Record<string, unknown>;
const aggregates = (by: Partial<Record<string, Agg | Error>>) =>
  m.aggregateRecord.mockImplementation((async (req: { recordType: string }) => {
    const r = by[req.recordType];
    if (r instanceof Error) throw r;
    return (r ?? { dataOrigins: [] }) as never;
  }) as never);

beforeEach(() => {
  jest.clearAllMocks();
  setHcForTests(null);
  m.getSdkStatus.mockResolvedValue(3);
  m.initialize.mockResolvedValue(true);
});

describe('which workout reads are held', () => {
  it('only read grants of the workout types count', async () => {
    m.getGrantedPermissions.mockResolvedValue([
      { accessType: 'read', recordType: 'Steps' },
      { accessType: 'read', recordType: 'HeartRate' },
      { accessType: 'write', recordType: 'Distance' },
      { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
    ] as never);
    expect([...(await grantedWorkoutReads())].sort()).toEqual(['ActiveCaloriesBurned', 'HeartRate']);
  });

  it('empty when Health Connect is missing or the check throws', async () => {
    m.getSdkStatus.mockResolvedValue(1);
    expect((await grantedWorkoutReads()).size).toBe(0);
    m.getSdkStatus.mockResolvedValue(3);
    m.getGrantedPermissions.mockRejectedValue(new Error('boom'));
    expect((await grantedWorkoutReads()).size).toBe(0);
  });

  it('the sheet asks for the four reads only, and answers with what was granted', async () => {
    m.requestPermission.mockResolvedValue([{ accessType: 'read', recordType: 'HeartRate' }] as never);
    expect([...(await requestWorkoutReads())]).toEqual(['HeartRate']);
    expect(m.requestPermission).toHaveBeenCalledWith([
      { accessType: 'read', recordType: 'HeartRate' },
      { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
      { accessType: 'read', recordType: 'Distance' },
      { accessType: 'read', recordType: 'TotalCaloriesBurned' },
    ]);
    // Someone asked before 1.7 is asked for total calories alone
    await requestWorkoutReads(['TotalCaloriesBurned']);
    expect(m.requestPermission).toHaveBeenLastCalledWith([{ accessType: 'read', recordType: 'TotalCaloriesBurned' }]);
  });

  it('a sheet that fails or is declined grants nothing (never throws)', async () => {
    m.requestPermission.mockRejectedValue(new Error('activity gone'));
    expect((await requestWorkoutReads()).size).toBe(0);
    m.requestPermission.mockResolvedValue([] as never);
    expect((await requestWorkoutReads()).size).toBe(0);
  });
});

describe('a window’s totals', () => {
  it('reads each granted type over the window and collects the source apps', async () => {
    aggregates({
      HeartRate: { BPM_AVG: 128.4, BPM_MAX: 151, BPM_MIN: 90, dataOrigins: [ZEPP] },
      ActiveCaloriesBurned: { ACTIVE_CALORIES_TOTAL: { inKilocalories: 220.37 }, dataOrigins: [ZEPP, 'app.nokaru'] },
      Distance: { DISTANCE: { inMeters: 3210.55 }, dataOrigins: ['com.strava'] },
    });
    await expect(workoutWindowTotals(START, END, ALL)).resolves.toEqual({
      avgHr: 128.4,
      maxHr: 151,
      activeKcal: 220.37,
      totalKcal: null,
      distanceM: 3210.55,
      origins: ['app.nokaru', ZEPP, 'com.strava'].sort(),
    });
    expect(m.aggregateRecord).toHaveBeenCalledWith({ recordType: 'HeartRate', timeRangeFilter: { operator: 'between', startTime: START, endTime: END } });
    // Active calories were there: total calories are never read
    expect(m.aggregateRecord).not.toHaveBeenCalledWith(expect.objectContaining({ recordType: 'TotalCaloriesBurned' }));
  });

  describe('total calories (#496): the fallback', () => {
    it('without active calories, reads the total over this window only, and keeps its app', async () => {
      aggregates({
        HeartRate: { BPM_AVG: 131, BPM_MAX: 150, dataOrigins: [ZEPP] },
        TotalCaloriesBurned: { ENERGY_TOTAL: { inKilocalories: 312.44 }, dataOrigins: ['com.example.watch'] },
      });
      await expect(workoutWindowTotals(START, END, ALL)).resolves.toMatchObject({ activeKcal: null, totalKcal: 312.44, origins: ['com.example.watch', ZEPP].sort() });
      // The session window, never a whole day
      expect(m.aggregateRecord).toHaveBeenCalledWith({ recordType: 'TotalCaloriesBurned', timeRangeFilter: { operator: 'between', startTime: START, endTime: END } });
    });

    it('a total no app wrote (Health Connect filling it from resting estimates) is null', async () => {
      aggregates({ TotalCaloriesBurned: { ENERGY_TOTAL: { inKilocalories: 95 }, dataOrigins: [] } });
      await expect(workoutWindowTotals(START, END, ALL)).resolves.toMatchObject({ totalKcal: null, origins: [] });
    });

    it('not granted, or failing: null, and nothing else changes', async () => {
      aggregates({ TotalCaloriesBurned: { ENERGY_TOTAL: { inKilocalories: 95 }, dataOrigins: [ZEPP] } });
      await expect(workoutWindowTotals(START, END, new Set(['HeartRate', 'ActiveCaloriesBurned']))).resolves.toMatchObject({ totalKcal: null });
      expect(m.aggregateRecord).not.toHaveBeenCalledWith(expect.objectContaining({ recordType: 'TotalCaloriesBurned' }));
      aggregates({ TotalCaloriesBurned: new Error('SecurityException') });
      await expect(workoutWindowTotals(START, END, ALL)).resolves.toMatchObject({ totalKcal: null });
    });
  });

  it('a type without permission (or failing) is null; the others still read', async () => {
    aggregates({
      HeartRate: new Error('SecurityException'),
      ActiveCaloriesBurned: { ACTIVE_CALORIES_TOTAL: { inKilocalories: 95 }, dataOrigins: [ZEPP] },
    });
    const t = await workoutWindowTotals(START, END, new Set(['HeartRate', 'ActiveCaloriesBurned']));
    expect(t).toEqual({ avgHr: null, maxHr: null, activeKcal: 95, totalKcal: null, distanceM: null, origins: [ZEPP] });
    // Distance wasn't granted: never read
    expect(m.aggregateRecord).toHaveBeenCalledTimes(2);
  });

  it('no data (zeros, missing results) is null, and an app with nothing to show is not a source', async () => {
    aggregates({
      HeartRate: { BPM_AVG: 0, BPM_MAX: 0, dataOrigins: ['com.example.empty'] },
      ActiveCaloriesBurned: { ACTIVE_CALORIES_TOTAL: { inKilocalories: 0 }, dataOrigins: [] },
      Distance: { dataOrigins: [] },
    });
    await expect(workoutWindowTotals(START, END, ALL)).resolves.toEqual({ avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [] });
  });

  it('nothing granted, or Health Connect missing: no reads at all', async () => {
    await expect(workoutWindowTotals(START, END, new Set())).resolves.toMatchObject({ avgHr: null, origins: [] });
    m.getSdkStatus.mockResolvedValue(1);
    await expect(workoutWindowTotals(START, END, ALL)).resolves.toMatchObject({ avgHr: null, activeKcal: null });
    expect(m.aggregateRecord).not.toHaveBeenCalled();
  });
});

describe('imports: exercise sessions and their permissions', () => {
  const page = (records: unknown[], pageToken?: string) => ({ records, pageToken }) as never;
  const session = (id: string | undefined, origin: string | undefined, start: string, end: string, segments: unknown[] = []) => ({
    recordType: 'ExerciseSession',
    exerciseType: 56,
    startTime: start,
    endTime: end,
    segments,
    metadata: { id, dataOrigin: origin },
  });

  it('reads every page, newest first, keeping paused and rest segments only', async () => {
    m.readRecords
      .mockResolvedValueOnce(
        page(
          [
            session('a', ZEPP, START, END, [
              { startTime: START, endTime: END, segmentType: 39, repetitions: 0 },
              { startTime: START, endTime: END, segmentType: 58, repetitions: 0 },
            ]),
          ],
          'next',
        ),
      )
      .mockResolvedValueOnce(page([session('b', 'com.strava', START, END)]));
    const out = await exerciseSessions(START, END);
    expect(out.map((r) => [r.id, r.origin, r.paused.length])).toEqual([
      ['a', ZEPP, 1],
      ['b', 'com.strava', 0],
    ]);
    expect(m.readRecords).toHaveBeenNthCalledWith(1, 'ExerciseSession', {
      timeRangeFilter: { operator: 'between', startTime: START, endTime: END },
      ascendingOrder: false,
      pageSize: 100,
    });
    expect(m.readRecords).toHaveBeenNthCalledWith(2, 'ExerciseSession', expect.objectContaining({ pageToken: 'next' }));
  });

  it('past 500 it keeps the newest: a year of history never blocks today’s workout (QA on #349)', async () => {
    const DAY = 86_400_000;
    const now = Date.parse('2026-12-01T18:00:00.000Z');
    // 600 sessions, one a day apart enough to be distinct; Health Connect answers in the order asked
    const all = Array.from({ length: 600 }, (_, i) => session(`r${i}`, ZEPP, new Date(now - (i + 1) * DAY / 2).toISOString(), new Date(now - (i + 1) * DAY / 2 + 1_800_000).toISOString()));
    m.readRecords.mockImplementation((async (_t: string, o: { ascendingOrder?: boolean; pageToken?: string }) => {
      const sorted = o.ascendingOrder ? [...all].reverse() : all;
      const start = Number(o.pageToken ?? 0);
      const next = start + 100;
      return { records: sorted.slice(start, next), pageToken: next < sorted.length ? String(next) : undefined };
    }) as never);
    const out = await exerciseSessions(new Date(now - 365 * DAY).toISOString(), new Date(now).toISOString());
    expect(out).toHaveLength(500);
    expect(out.map((r) => r.id)).toContain('r0'); // the newest
    expect(out.map((r) => r.id)).not.toContain('r599'); // the oldest waits
  });

  it('skips records without an id, an origin or a positive span; rethrows a native error', async () => {
    m.readRecords.mockResolvedValueOnce(
      page([session(undefined, ZEPP, START, END), session('x', undefined, START, END), session('y', ZEPP, END, START), session('ok', ZEPP, START, END)]),
    );
    expect((await exerciseSessions(START, END)).map((r) => r.id)).toEqual(['ok']);
    m.readRecords.mockRejectedValueOnce(new Error('SecurityException'));
    await expect(exerciseSessions(START, END)).rejects.toThrow('SecurityException');
  });

  it('the import sheet asks for exercise with the workout reads, and history only when asked', async () => {
    m.requestPermission.mockResolvedValue([] as never);
    m.getGrantedPermissions.mockResolvedValue([{ accessType: 'read', recordType: 'ExerciseSession' }] as never);
    await expect(requestImportReads(false)).resolves.toEqual({ exercise: true, history: false });
    expect(m.requestPermission).toHaveBeenLastCalledWith([
      { accessType: 'read', recordType: 'ExerciseSession' },
      { accessType: 'read', recordType: 'HeartRate' },
      { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
      { accessType: 'read', recordType: 'Distance' },
      { accessType: 'read', recordType: 'TotalCaloriesBurned' },
    ]);
    m.getGrantedPermissions.mockResolvedValue([
      { accessType: 'read', recordType: 'ExerciseSession' },
      { accessType: 'read', recordType: 'ReadHealthDataHistory' },
    ] as never);
    await expect(requestImportReads(true)).resolves.toEqual({ exercise: true, history: true });
    expect(m.requestPermission).toHaveBeenLastCalledWith(expect.arrayContaining([{ accessType: 'read', recordType: 'ReadHealthDataHistory' }]));
    m.getSdkStatus.mockResolvedValue(1);
    await expect(grantedImportReads()).resolves.toEqual({ exercise: false, history: false });
  });

  it('history: the library never lists it as granted, so Android 14+ is asked directly', async () => {
    m.getGrantedPermissions.mockResolvedValue([{ accessType: 'read', recordType: 'ExerciseSession' }] as never);
    const check = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
    const os = Platform.OS;
    const version = Platform.Version;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    Object.defineProperty(Platform, 'Version', { value: 34, configurable: true });
    try {
      await expect(grantedImportReads()).resolves.toEqual({ exercise: true, history: true });
      expect(check).toHaveBeenCalledWith('android.permission.health.READ_HEALTH_DATA_HISTORY');
      check.mockResolvedValue(false);
      await expect(grantedImportReads()).resolves.toEqual({ exercise: true, history: false });
      // Before Android 14 there's no such permission: never asked
      Object.defineProperty(Platform, 'Version', { value: 33, configurable: true });
      check.mockClear();
      await expect(grantedImportReads()).resolves.toEqual({ exercise: true, history: false });
      expect(check).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
      Object.defineProperty(Platform, 'Version', { value: version, configurable: true });
      check.mockRestore();
    }
  });
});
