/**
 * The adapter's weight reads (P3): permission read-only, records mapped to totals and ids (never
 * more than the import needs), paging, and the changes token taken with an empty first page.
 */
import * as lib from 'react-native-health-connect';

import { deleteSampleWeights, hasWeightPermission, insertSampleWeights, requestWeightPermission, SAMPLE_WEIGHT_PREFIX, setHcForTests, weightChanges, weightRecords } from '../hc';

jest.mock('react-native-health-connect', () => ({
  SdkAvailabilityStatus: { SDK_UNAVAILABLE: 1, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2, SDK_AVAILABLE: 3 },
  getSdkStatus: jest.fn(),
  initialize: jest.fn(),
  getGrantedPermissions: jest.fn(),
  requestPermission: jest.fn(),
  readRecords: jest.fn(),
  getChanges: jest.fn(),
  insertRecords: jest.fn(),
  deleteRecordsByUuids: jest.fn(),
}));

const m = lib as jest.Mocked<typeof lib>;
const rec = (id: string | undefined, over: Record<string, unknown> = {}) => ({
  recordType: 'Weight',
  time: '2026-12-02T13:00:00.000Z',
  zoneOffset: { id: '-08:00', totalSeconds: -28800 },
  weight: { inKilograms: 65.5, inPounds: 144.4 },
  metadata: { id, dataOrigin: 'com.withings.wiscale2', recordingMethod: 2, device: { model: 'Body+' } },
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  setHcForTests(null);
  m.getSdkStatus.mockResolvedValue(3);
  m.initialize.mockResolvedValue(true);
});

it('asks for weight read only, and reports it', async () => {
  m.requestPermission.mockResolvedValue([{ accessType: 'read', recordType: 'Weight' }] as never);
  await expect(requestWeightPermission()).resolves.toBe(true);
  expect(m.requestPermission).toHaveBeenCalledWith([{ accessType: 'read', recordType: 'Weight' }]);
  m.getGrantedPermissions.mockResolvedValue([{ accessType: 'read', recordType: 'Steps' }] as never);
  await expect(hasWeightPermission()).resolves.toBe(false);
});

it('records: id, origin, time, offset, kg and whether a scale recorded it; nothing else; pages followed', async () => {
  m.readRecords
    .mockResolvedValueOnce({ records: [rec('a'), rec(undefined)], pageToken: 'p2' } as never)
    .mockResolvedValueOnce({ records: [rec('b', { zoneOffset: undefined, metadata: { id: 'b', dataOrigin: 'com.x', recordingMethod: 3 } })], pageToken: '' } as never);
  const out = await weightRecords('2026-11-02T00:00:00Z', '2026-12-02T00:00:00Z');
  expect(out).toEqual([
    { id: 'a', origin: 'com.withings.wiscale2', time: '2026-12-02T13:00:00.000Z', offsetSeconds: -28800, kg: 65.5, automatic: true },
    { id: 'b', origin: 'com.x', time: '2026-12-02T13:00:00.000Z', offsetSeconds: null, kg: 65.5, automatic: false },
  ]);
  expect(m.readRecords).toHaveBeenCalledTimes(2);
  expect(m.readRecords.mock.calls[1][1]).toMatchObject({ pageToken: 'p2' });
});

it('skips what isn’t a Health Connect id or a possible weight (Security on P3)', async () => {
  m.readRecords.mockResolvedValueOnce({
    records: [rec('ok-123'), rec('x'.repeat(65)), rec('bad id!'), rec('a', { weight: { inKilograms: 12 } }), rec('b', { weight: { inKilograms: Number.NaN } }), rec('c', { metadata: { id: 'c', dataOrigin: '' } })],
    pageToken: '',
  } as never);
  expect((await weightRecords('a', 'b')).map((w) => w.id)).toEqual(['ok-123']);
});

it('changes: without a token Health Connect issues one; with one, upserts and deletions', async () => {
  m.getChanges.mockResolvedValueOnce({ upsertionChanges: [], deletionChanges: [], nextChangesToken: 't0', changesTokenExpired: false, hasMore: false } as never);
  await expect(weightChanges(null)).resolves.toMatchObject({ nextToken: 't0', upserts: [], deletions: [] });
  expect(m.getChanges).toHaveBeenLastCalledWith({ recordTypes: ['Weight'] });
  m.getChanges.mockResolvedValueOnce({ upsertionChanges: [{ record: rec('a') }], deletionChanges: [{ recordId: 'z' }], nextChangesToken: 't1', changesTokenExpired: false, hasMore: true } as never);
  const c = await weightChanges('t0');
  expect(m.getChanges).toHaveBeenLastCalledWith({ changesToken: 't0' });
  expect(c).toMatchObject({ upserts: [{ id: 'a' }], deletions: ['z'], nextToken: 't1', hasMore: true, expired: false });
});

it('Health Connect missing: no reads, never a throw', async () => {
  m.getSdkStatus.mockResolvedValue(1);
  await expect(weightRecords('a', 'b')).resolves.toEqual([]);
  await expect(hasWeightPermission()).resolves.toBe(false);
  expect(m.readRecords).not.toHaveBeenCalled();
});

describe('developer sample weigh-ins (__DEV__ only)', () => {
  it('marked only by our clientRecordId prefix; any other record of ours is not', async () => {
    m.readRecords.mockResolvedValueOnce({
      records: [rec('s0', { metadata: { id: 's0', dataOrigin: 'app.nokaru', clientRecordId: `${SAMPLE_WEIGHT_PREFIX}0` } }), rec('n1', { metadata: { id: 'n1', dataOrigin: 'app.nokaru', clientRecordId: 'other' } })],
      pageToken: '',
    } as never);
    expect((await weightRecords('a', 'b')).map((w) => [w.id, w.devSample === true])).toEqual([
      ['s0', true],
      ['n1', false],
    ]);
  });

  it('writes three obviously synthetic weigh-ins after asking to write weight; deletes them by their clientRecordIds', async () => {
    m.requestPermission.mockResolvedValue([{ accessType: 'write', recordType: 'Weight' }] as never);
    m.insertRecords.mockResolvedValue(['x', 'y', 'z'] as never);
    await expect(insertSampleWeights(Date.parse('2026-12-02T15:00:00Z'))).resolves.toBe(3);
    expect(m.requestPermission).toHaveBeenCalledWith([{ accessType: 'write', recordType: 'Weight' }]);
    const written = (m.insertRecords.mock.calls[0][0] as unknown as { weight: { value: number }; metadata: { clientRecordId: string } }[]);
    expect(written.map((r) => r.weight.value)).toEqual([70.0, 70.4, 69.8]);
    expect(written.map((r) => r.metadata.clientRecordId)).toEqual([0, 1, 2].map((i) => `${SAMPLE_WEIGHT_PREFIX}${i}`));
    await deleteSampleWeights();
    expect(m.deleteRecordsByUuids).toHaveBeenCalledWith('Weight', [], [0, 1, 2].map((i) => `${SAMPLE_WEIGHT_PREFIX}${i}`));
  });

  it('refused write: says how to enable it, writes nothing', async () => {
    m.requestPermission.mockResolvedValue([] as never);
    await expect(insertSampleWeights(0)).rejects.toThrow('NOKARU_HC_DEV_WRITE=1');
    expect(m.insertRecords).not.toHaveBeenCalled();
  });
});
