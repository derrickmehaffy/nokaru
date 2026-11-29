import * as lib from 'react-native-health-connect';

import {
  hasStepsPermission,
  hcStatus,
  MAX_DAYS,
  openHcSettings,
  requestStepsPermission,
  setHcForTests,
  stepsByLocalDay,
  zonedMidnightIso,
} from '../hc';

jest.mock('react-native-health-connect', () => ({
  SdkAvailabilityStatus: { SDK_UNAVAILABLE: 1, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2, SDK_AVAILABLE: 3 },
  getSdkStatus: jest.fn(),
  initialize: jest.fn(),
  getGrantedPermissions: jest.fn(),
  requestPermission: jest.fn(),
  openHealthConnectSettings: jest.fn(),
  aggregateGroupByPeriod: jest.fn(),
  aggregateGroupByDuration: jest.fn(),
}));

const m = lib as jest.Mocked<typeof lib>;
const bucket = (startTime: string, steps: number | undefined) => ({
  startTime,
  endTime: startTime,
  result: { recordType: 'Steps', COUNT_TOTAL: steps, dataOrigins: [] },
});

beforeEach(() => {
  jest.clearAllMocks();
  setHcForTests(null); // also resets the cached client
  m.getSdkStatus.mockResolvedValue(3);
  m.initialize.mockResolvedValue(true);
});

describe('hcStatus', () => {
  it.each([
    [3, 'available'],
    [2, 'needsUpdate'],
    [1, 'unavailable'],
  ])('maps SDK status %i to %s', async (sdk, status) => {
    m.getSdkStatus.mockResolvedValue(sdk);
    await expect(hcStatus()).resolves.toBe(status);
  });

  it('the adapter returns unavailable instead of throwing when Health Connect is missing', async () => {
    // What the library does on iOS or without the native module: its proxy throws on access.
    m.getSdkStatus.mockImplementation(() => {
      throw new Error("The package 'react-native-health-connect' doesn't seem to be linked.");
    });
    await expect(hcStatus()).resolves.toBe('unavailable');
    await expect(hasStepsPermission()).resolves.toBe(false);
    await expect(requestStepsPermission()).resolves.toBe(false);
    await expect(openHcSettings()).resolves.toBeUndefined();
    await expect(stepsByLocalDay('2026-11-01', '2026-11-07', 'UTC')).resolves.toEqual([]);
    expect(m.initialize).not.toHaveBeenCalled();
    expect(m.aggregateGroupByPeriod).not.toHaveBeenCalled();
    expect(m.openHealthConnectSettings).not.toHaveBeenCalled();
  });

  it('a rejected status call is unavailable too', async () => {
    m.getSdkStatus.mockRejectedValue(new Error('boom'));
    await expect(hcStatus()).resolves.toBe('unavailable');
  });
});

describe('permissions', () => {
  it('hasStepsPermission is true only for steps read', async () => {
    m.getGrantedPermissions.mockResolvedValue([{ accessType: 'write', recordType: 'Steps' }]);
    await expect(hasStepsPermission()).resolves.toBe(false);
    m.getGrantedPermissions.mockResolvedValue([
      { accessType: 'read', recordType: 'Weight' },
      { accessType: 'read', recordType: 'Steps' },
    ]);
    await expect(hasStepsPermission()).resolves.toBe(true);
    expect(m.initialize).toHaveBeenCalledTimes(1);
  });

  it('requestStepsPermission asks for steps read only', async () => {
    m.requestPermission.mockResolvedValue([{ accessType: 'read', recordType: 'Steps' }]);
    await expect(requestStepsPermission()).resolves.toBe(true);
    expect(m.requestPermission).toHaveBeenCalledWith([{ accessType: 'read', recordType: 'Steps' }]);
    m.requestPermission.mockResolvedValue([]);
    await expect(requestStepsPermission()).resolves.toBe(false);
  });

  it('a failed initialize is false, and retried on the next call', async () => {
    m.initialize.mockResolvedValueOnce(false);
    m.getGrantedPermissions.mockResolvedValue([{ accessType: 'read', recordType: 'Steps' }]);
    await expect(hasStepsPermission()).resolves.toBe(false);
    await expect(hasStepsPermission()).resolves.toBe(true);
    expect(m.initialize).toHaveBeenCalledTimes(2);
  });

  it('needsUpdate: no permission calls, but settings still open', async () => {
    m.getSdkStatus.mockResolvedValue(2);
    await expect(hasStepsPermission()).resolves.toBe(false);
    await openHcSettings();
    expect(m.getGrantedPermissions).not.toHaveBeenCalled();
    expect(m.openHealthConnectSettings).toHaveBeenCalledTimes(1);
  });
});

describe('stepsByLocalDay', () => {
  it('stepsByLocalDay maps aggregateGroupByPeriod buckets to local dates in the profile timezone', async () => {
    // 2026-11-01 is the US DST change: midnight is EDT (-4), the end midnight is EST (-5).
    m.aggregateGroupByPeriod.mockResolvedValue([
      bucket('2026-11-01T00:00', 4200.4),
      bucket('2026-11-02T00:00', 10_001),
      bucket('2026-11-03T00:00', undefined),
    ] as never);
    const out = await stepsByLocalDay('2026-11-01', '2026-11-03', 'America/New_York');
    expect(m.aggregateGroupByPeriod).toHaveBeenCalledWith({
      recordType: 'Steps',
      timeRangeFilter: {
        operator: 'between',
        startTime: '2026-11-01T04:00:00.000Z',
        endTime: '2026-11-04T05:00:00.000Z',
      },
      timeRangeSlicer: { period: 'DAYS', length: 1 },
    });
    expect(m.aggregateGroupByDuration).not.toHaveBeenCalled();
    expect(out).toEqual([
      { localDate: '2026-11-01', steps: 4200 },
      { localDate: '2026-11-02', steps: 10_001 },
      { localDate: '2026-11-03', steps: 0 },
    ]);
  });

  it('east of UTC: the range starts the evening before in UTC', async () => {
    m.aggregateGroupByPeriod.mockResolvedValue([bucket('2026-07-15T00:00:00', 900)] as never);
    await expect(stepsByLocalDay('2026-07-15', '2026-07-15', 'Asia/Tokyo')).resolves.toEqual([
      { localDate: '2026-07-15', steps: 900 },
    ]);
    expect(m.aggregateGroupByPeriod.mock.calls[0][0].timeRangeFilter).toEqual({
      operator: 'between',
      startTime: '2026-07-14T15:00:00.000Z',
      endTime: '2026-07-15T15:00:00.000Z',
    });
  });

  it('sorts, drops buckets outside the range and sums a doubled date', async () => {
    m.aggregateGroupByPeriod.mockResolvedValue([
      bucket('2026-11-03T05:00', 30),
      bucket('2026-11-02T05:00', 10),
      bucket('2026-11-02T23:00', 5),
      bucket('2026-11-04T05:00', 99),
      bucket('garbage', 1),
    ] as never);
    await expect(stepsByLocalDay('2026-11-02', '2026-11-03', 'UTC')).resolves.toEqual([
      { localDate: '2026-11-02', steps: 15 },
      { localDate: '2026-11-03', steps: 30 },
    ]);
  });

  it('rejects bad ranges and more than MAX_DAYS days without calling Health Connect', async () => {
    await expect(stepsByLocalDay('2026-11-03', '2026-11-02', 'UTC')).rejects.toThrow(/bad range/);
    await expect(stepsByLocalDay('2026-11-3', '2026-11-04', 'UTC')).rejects.toThrow(/bad range/);
    await expect(stepsByLocalDay('2020-01-01', '2026-11-01', 'UTC')).rejects.toThrow(`${MAX_DAYS}-day limit`);
    expect(m.aggregateGroupByPeriod).not.toHaveBeenCalled();
  });

  it('rethrows native errors once Health Connect is available', async () => {
    m.aggregateGroupByPeriod.mockRejectedValue(new Error('SecurityException'));
    await expect(stepsByLocalDay('2026-11-01', '2026-11-01', 'UTC')).rejects.toThrow('SecurityException');
  });
});

describe('zonedMidnightIso', () => {
  it.each([
    ['2026-03-08', 'America/New_York', '2026-03-08T05:00:00.000Z'],
    ['2026-03-09', 'America/New_York', '2026-03-09T04:00:00.000Z'],
    ['2026-06-01', 'UTC', '2026-06-01T00:00:00.000Z'],
    ['2026-06-01', 'Asia/Kolkata', '2026-05-31T18:30:00.000Z'],
  ])('%s in %s is %s', (d, tz, iso) => {
    expect(zonedMidnightIso(d, tz)).toBe(iso);
  });
});

describe('setHcForTests', () => {
  it('replaces the given functions only', async () => {
    setHcForTests({ hcStatus: async () => 'needsUpdate', stepsByLocalDay: async () => [{ localDate: 'x', steps: 1 }] });
    await expect(hcStatus()).resolves.toBe('needsUpdate');
    await expect(stepsByLocalDay('a', 'b', 'UTC')).resolves.toEqual([{ localDate: 'x', steps: 1 }]);
    expect(m.getSdkStatus).not.toHaveBeenCalled();
    setHcForTests(null);
    await expect(hcStatus()).resolves.toBe('available');
  });
});
