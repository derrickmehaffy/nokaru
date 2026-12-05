/**
 * The adapter's sleep reads (P7): permission read-only, sessions mapped to what the night rules
 * need (never title or notes), paging, the aggregate's origins, and the __DEV__ sample nights.
 */
import * as lib from 'react-native-health-connect';

import { deleteSampleSleep, hasSleepPermission, insertSampleSleep, requestSleepPermission, SAMPLE_SLEEP_PREFIX, setHcForTests, sleepAggregateOrigins, sleepSessions } from '../hc';

jest.mock('react-native-health-connect', () => ({
  SdkAvailabilityStatus: { SDK_UNAVAILABLE: 1, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2, SDK_AVAILABLE: 3 },
  getSdkStatus: jest.fn(),
  initialize: jest.fn(),
  getGrantedPermissions: jest.fn(),
  requestPermission: jest.fn(),
  readRecords: jest.fn(),
  aggregateRecord: jest.fn(),
  insertRecords: jest.fn(),
  deleteRecordsByUuids: jest.fn(),
}));

const m = lib as jest.Mocked<typeof lib>;
const WATCH = 'com.example.watch';
const rec = (id: string | undefined, over: Record<string, unknown> = {}) => ({
  recordType: 'SleepSession',
  startTime: '2026-12-02T05:00:00.000Z',
  endTime: '2026-12-02T12:30:00.000Z',
  startZoneOffset: { id: '-06:00', totalSeconds: -21600 },
  endZoneOffset: { id: '-06:00', totalSeconds: -21600 },
  title: 'A private title',
  notes: 'Private notes',
  stages: [{ startTime: '2026-12-02T05:00:00.000Z', endTime: '2026-12-02T12:30:00.000Z', stage: 4 }],
  metadata: { id, dataOrigin: WATCH },
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  setHcForTests(null);
  m.getSdkStatus.mockResolvedValue(3);
  m.initialize.mockResolvedValue(true);
});

it('asks for sleep read only, and reports it', async () => {
  m.requestPermission.mockResolvedValue([{ accessType: 'read', recordType: 'SleepSession' }] as never);
  await expect(requestSleepPermission()).resolves.toBe(true);
  expect(m.requestPermission).toHaveBeenCalledWith([{ accessType: 'read', recordType: 'SleepSession' }]);
  m.getGrantedPermissions.mockResolvedValue([{ accessType: 'read', recordType: 'Weight' }, { accessType: 'write', recordType: 'SleepSession' }] as never);
  await expect(hasSleepPermission()).resolves.toBe(false);
  m.getGrantedPermissions.mockResolvedValue([{ accessType: 'read', recordType: 'SleepSession' }] as never);
  await expect(hasSleepPermission()).resolves.toBe(true);
});

it('sessions: id, origin, times, offsets and stages; never title or notes; pages followed', async () => {
  m.readRecords
    .mockResolvedValueOnce({ records: [rec('a'), rec(undefined)], pageToken: 'p2' } as never)
    .mockResolvedValueOnce({ records: [rec('b', { startZoneOffset: null, endZoneOffset: undefined, stages: undefined })], pageToken: '' } as never);
  const out = await sleepSessions('2026-11-01T00:00:00Z', '2026-12-03T18:00:00Z');
  expect(out).toEqual([
    { id: 'a', origin: WATCH, start: '2026-12-02T05:00:00.000Z', end: '2026-12-02T12:30:00.000Z', startOffsetSeconds: -21600, endOffsetSeconds: -21600, stages: [{ start: '2026-12-02T05:00:00.000Z', end: '2026-12-02T12:30:00.000Z', stage: 4 }] },
    { id: 'b', origin: WATCH, start: '2026-12-02T05:00:00.000Z', end: '2026-12-02T12:30:00.000Z', startOffsetSeconds: null, endOffsetSeconds: null, stages: [] },
  ]);
  expect(JSON.stringify(out)).not.toMatch(/private/i);
  expect(m.readRecords).toHaveBeenCalledWith('SleepSession', expect.objectContaining({ ascendingOrder: true }));
  expect(m.readRecords.mock.calls[1][1]).toMatchObject({ pageToken: 'p2' });
});

it('skips what isn’t a Health Connect id, has no origin or no span; drops bad stages', async () => {
  m.readRecords.mockResolvedValueOnce({
    records: [
      rec('ok-1', { stages: [{ startTime: 'nope', endTime: '2026-12-02T06:00:00.000Z', stage: 4 }, { startTime: '2026-12-02T06:00:00.000Z', endTime: '2026-12-02T07:00:00.000Z', stage: 5 }] }),
      rec('bad id!'),
      rec('x'.repeat(65)),
      rec('c', { metadata: { id: 'c', dataOrigin: '' } }),
      rec('d', { endTime: '2026-12-02T05:00:00.000Z' }),
      rec('e', { startTime: 'garbage' }),
    ],
    pageToken: '',
  } as never);
  const out = await sleepSessions('a', 'b');
  expect(out.map((s) => s.id)).toEqual(['ok-1']);
  expect(out[0].stages).toEqual([{ start: '2026-12-02T06:00:00.000Z', end: '2026-12-02T07:00:00.000Z', stage: 5 }]);
});

it('stage values come from the known enum only (0–6); anything else is dropped (Security on P7)', async () => {
  const st = (stage: unknown) => ({ startTime: '2026-12-02T06:00:00.000Z', endTime: '2026-12-02T07:00:00.000Z', stage });
  m.readRecords.mockResolvedValueOnce({ records: [rec('ok-2', { stages: [st(4), st(7), st(-1), st(2.5), st('4'), st(0), st(6)] })], pageToken: '' } as never);
  expect((await sleepSessions('a', 'b'))[0].stages.map((x) => x.stage)).toEqual([4, 0, 6]);
});

it("the aggregate's origins, strings only; [] on an error", async () => {
  m.aggregateRecord.mockResolvedValueOnce({ SLEEP_DURATION_TOTAL: 27000, dataOrigins: [WATCH, '', 7, 'com.example.ring'] } as never);
  await expect(sleepAggregateOrigins('a', 'b')).resolves.toEqual([WATCH, 'com.example.ring']);
  expect(m.aggregateRecord).toHaveBeenCalledWith({ recordType: 'SleepSession', timeRangeFilter: { operator: 'between', startTime: 'a', endTime: 'b' } });
  m.aggregateRecord.mockRejectedValueOnce(new Error('quota'));
  await expect(sleepAggregateOrigins('a', 'b')).resolves.toEqual([]);
});

it('Health Connect missing: no reads, never a throw', async () => {
  m.getSdkStatus.mockResolvedValue(1);
  await expect(sleepSessions('a', 'b')).resolves.toEqual([]);
  await expect(sleepAggregateOrigins('a', 'b')).resolves.toEqual([]);
  await expect(hasSleepPermission()).resolves.toBe(false);
  await expect(requestSleepPermission()).resolves.toBe(false);
  expect(m.readRecords).not.toHaveBeenCalled();
});

describe('developer sample nights (__DEV__ only)', () => {
  it('marked only by our clientRecordId prefix', async () => {
    m.readRecords.mockResolvedValueOnce({
      records: [rec('s0', { metadata: { id: 's0', dataOrigin: 'app.nokaru', clientRecordId: `${SAMPLE_SLEEP_PREFIX}0` } }), rec('n1', { metadata: { id: 'n1', dataOrigin: 'app.nokaru', clientRecordId: 'other' } })],
      pageToken: '',
    } as never);
    expect((await sleepSessions('a', 'b')).map((s) => [s.id, s.devSample === true])).toEqual([
      ['s0', true],
      ['n1', false],
    ]);
  });

  it('writes 14 nights (the newest unstaged) after asking to write sleep; deletes them by clientRecordId', async () => {
    m.requestPermission.mockResolvedValue([{ accessType: 'write', recordType: 'SleepSession' }] as never);
    m.insertRecords.mockResolvedValue(Array.from({ length: 14 }, (_, i) => `r${i}`) as never);
    await expect(insertSampleSleep(Date.parse('2026-12-02T15:00:00Z'))).resolves.toBe(14);
    expect(m.requestPermission).toHaveBeenCalledWith([{ accessType: 'write', recordType: 'SleepSession' }]);
    const written = m.insertRecords.mock.calls[0][0] as unknown as { startTime: string; endTime: string; stages: unknown[]; metadata: { clientRecordId: string } }[];
    expect(written.map((r) => (Date.parse(r.endTime) - Date.parse(r.startTime)) / 60_000)).toEqual(Array(14).fill(450));
    expect(written.map((r) => r.stages.length)).toEqual([...Array(13).fill(5), 0]);
    expect(written.every((r) => Date.parse(r.endTime) <= Date.parse('2026-12-02T15:00:00Z'))).toBe(true);
    expect(written.map((r) => r.metadata.clientRecordId)).toEqual(Array.from({ length: 14 }, (_, i) => `${SAMPLE_SLEEP_PREFIX}${i}`));
    await deleteSampleSleep();
    expect(m.deleteRecordsByUuids).toHaveBeenCalledWith('SleepSession', [], Array.from({ length: 14 }, (_, i) => `${SAMPLE_SLEEP_PREFIX}${i}`));
  });

  it('refused write: says how to enable it, writes nothing', async () => {
    m.requestPermission.mockResolvedValue([{ accessType: 'write', recordType: 'Weight' }] as never);
    await expect(insertSampleSleep(0)).rejects.toThrow('NOKARU_HC_DEV_WRITE=1');
    expect(m.insertRecords).not.toHaveBeenCalled();
  });
});
