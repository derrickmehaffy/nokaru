/**
 * The workout reads in the Health Connect adapter (1.4.0, docs/contracts/activity.md §2 and §4):
 * which reads are held, the permission sheet, and a window's totals, each type on its own so a
 * missing permission or a failed read only blanks its own numbers.
 */
import * as lib from 'react-native-health-connect';

import { grantedWorkoutReads, requestWorkoutReads, setHcForTests, WORKOUT_READS, workoutWindowTotals } from '../hc';

jest.mock('react-native-health-connect', () => ({
  SdkAvailabilityStatus: { SDK_UNAVAILABLE: 1, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2, SDK_AVAILABLE: 3 },
  getSdkStatus: jest.fn(),
  initialize: jest.fn(),
  getGrantedPermissions: jest.fn(),
  requestPermission: jest.fn(),
  openHealthConnectSettings: jest.fn(),
  aggregateGroupByPeriod: jest.fn(),
  aggregateRecord: jest.fn(),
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
  it('only read grants of the three workout types count', async () => {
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

  it('the sheet asks for the three reads only, and answers with what was granted', async () => {
    m.requestPermission.mockResolvedValue([{ accessType: 'read', recordType: 'HeartRate' }] as never);
    expect([...(await requestWorkoutReads())]).toEqual(['HeartRate']);
    expect(m.requestPermission).toHaveBeenCalledWith([
      { accessType: 'read', recordType: 'HeartRate' },
      { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
      { accessType: 'read', recordType: 'Distance' },
    ]);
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
      distanceM: 3210.55,
      origins: ['app.nokaru', ZEPP, 'com.strava'].sort(),
    });
    expect(m.aggregateRecord).toHaveBeenCalledWith({ recordType: 'HeartRate', timeRangeFilter: { operator: 'between', startTime: START, endTime: END } });
  });

  it('a type without permission (or failing) is null; the others still read', async () => {
    aggregates({
      HeartRate: new Error('SecurityException'),
      ActiveCaloriesBurned: { ACTIVE_CALORIES_TOTAL: { inKilocalories: 95 }, dataOrigins: [ZEPP] },
    });
    const t = await workoutWindowTotals(START, END, new Set(['HeartRate', 'ActiveCaloriesBurned']));
    expect(t).toEqual({ avgHr: null, maxHr: null, activeKcal: 95, distanceM: null, origins: [ZEPP] });
    // Distance wasn't granted: never read
    expect(m.aggregateRecord).toHaveBeenCalledTimes(2);
  });

  it('no data (zeros, missing results) is null, and an app with nothing to show is not a source', async () => {
    aggregates({
      HeartRate: { BPM_AVG: 0, BPM_MAX: 0, dataOrigins: ['com.example.empty'] },
      ActiveCaloriesBurned: { ACTIVE_CALORIES_TOTAL: { inKilocalories: 0 }, dataOrigins: [] },
      Distance: { dataOrigins: [] },
    });
    await expect(workoutWindowTotals(START, END, ALL)).resolves.toEqual({ avgHr: null, maxHr: null, activeKcal: null, distanceM: null, origins: [] });
  });

  it('nothing granted, or Health Connect missing: no reads at all', async () => {
    await expect(workoutWindowTotals(START, END, new Set())).resolves.toMatchObject({ avgHr: null, origins: [] });
    m.getSdkStatus.mockResolvedValue(1);
    await expect(workoutWindowTotals(START, END, ALL)).resolves.toMatchObject({ avgHr: null, activeKcal: null });
    expect(m.aggregateRecord).not.toHaveBeenCalled();
  });
});
