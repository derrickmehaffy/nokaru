/**
 * The recovery hint's vital reads against a Health Connect shaped like Zepp's (zepp-observed.md):
 * HRV about once a minute during sleep (hundreds a night) and one resting heart rate a day. Every
 * night of the window must come back, newest included, however dense the HRV. Synthetic figures.
 */
import * as lib from 'react-native-health-connect';

import { hrvReadings, MAX_HRV_PER_NIGHT, restingHrReadings, setHcForTests } from '../hc';

jest.mock('react-native-health-connect', () => ({
  SdkAvailabilityStatus: { SDK_UNAVAILABLE: 1, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2, SDK_AVAILABLE: 3 },
  getSdkStatus: jest.fn(),
  initialize: jest.fn(),
  getGrantedPermissions: jest.fn(),
  requestPermission: jest.fn(),
  openHealthConnectSettings: jest.fn(),
  readRecords: jest.fn(),
}));

const m = lib as jest.Mocked<typeof lib>;
const ZEPP = 'com.huami.watch.hmwatchmanager';
const MIN = 60_000;
const DAY = 86_400_000;
// 09:00 in Chicago on 2 Dec; nights run 23:00–06:30 local (05:00–12:30 UTC)
const NOW = Date.parse('2026-12-02T15:00:00.000Z');
const START = Date.parse('2026-10-28T23:00:00.000Z'); // 18:00 local, the evening before 35 nights

type Rec = { time: string; zoneOffset: { totalSeconds: number }; metadata: { id: string; dataOrigin: string }; heartRateVariabilityMillis?: number; beatsPerMinute?: number };
let store: Record<string, Rec[]>;
let calls: { recordType: string; start: string; end: string; pageSize: number }[];
let n = 0;
/** A provider that returns a reading on a window's end time too (both ends inclusive). */
let inclusiveEnd = false;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

/** One HRV a minute from 23:00 to 06:30 local (450 readings) for each night ending on `wakeMs`'s day. */
function zeppNight(wakeUtcMs: number, rmssd: number): Rec[] {
  const out: Rec[] = [];
  for (let t = wakeUtcMs - 450 * MIN; t < wakeUtcMs; t += MIN) {
    out.push({ time: new Date(t).toISOString(), zoneOffset: { totalSeconds: -6 * 3600 }, metadata: { id: id(), dataOrigin: ZEPP }, heartRateVariabilityMillis: rmssd });
  }
  return out;
}

beforeEach(() => {
  jest.clearAllMocks();
  setHcForTests(null);
  m.getSdkStatus.mockResolvedValue(3);
  m.initialize.mockResolvedValue(true);
  calls = [];
  inclusiveEnd = false;
  store = { HeartRateVariabilityRmssd: [], RestingHeartRate: [] };
  // 35 nights, waking 06:30 local (12:30 UTC) on 29 Oct … 2 Dec; each night's RMSSD is 20 + its index
  for (let i = 0; i < 35; i++) {
    const wake = Date.parse('2026-10-29T12:30:00.000Z') + i * DAY;
    store.HeartRateVariabilityRmssd.push(...zeppNight(wake, 20 + i));
    store.RestingHeartRate.push({ time: new Date(wake).toISOString(), zoneOffset: { totalSeconds: -6 * 3600 }, metadata: { id: id(), dataOrigin: ZEPP }, beatsPerMinute: 50 + (i % 5) });
  }
  // Health Connect's paging: records in [start, end), sorted, `pageSize` at a time, a token for the rest
  m.readRecords.mockImplementation((async (recordType: string, o: { timeRangeFilter: { startTime: string; endTime: string }; ascendingOrder?: boolean; pageSize?: number; pageToken?: string }) => {
    const pageSize = o.pageSize ?? 1000;
    calls.push({ recordType, start: o.timeRangeFilter.startTime, end: o.timeRangeFilter.endTime, pageSize });
    const s = Date.parse(o.timeRangeFilter.startTime);
    const e = Date.parse(o.timeRangeFilter.endTime);
    const all = store[recordType].filter((r) => Date.parse(r.time) >= s && (inclusiveEnd ? Date.parse(r.time) <= e : Date.parse(r.time) < e));
    all.sort((a, b) => (o.ascendingOrder === false ? -1 : 1) * (Date.parse(a.time) - Date.parse(b.time)));
    const at = o.pageToken ? Number(o.pageToken) : 0;
    const records = all.slice(at, at + pageSize);
    return { records, pageToken: at + pageSize < all.length ? String(at + pageSize) : undefined };
  }) as never);
});
afterEach(() => setHcForTests(null));

const nightsOf = (vs: { time: string; value: number }[]) => new Set(vs.map((v) => v.value));

it('reads every night of a dense HRV history, newest night included (Zepp: one a minute overnight)', async () => {
  const vs = await hrvReadings(new Date(START).toISOString(), new Date(NOW).toISOString());
  // All 35 nights (each night's RMSSD is distinct), last night (54 ms) among them
  expect(nightsOf(vs).size).toBe(35);
  expect(nightsOf(vs).has(54)).toBe(true);
  expect(vs).toHaveLength(35 * 450);
  // Oldest first, as before
  expect(vs.map((v) => v.time)).toEqual([...vs.map((v) => v.time)].sort());
});

it('a re-read of the last 3 nights gets all three, last night included', async () => {
  const start = Date.parse('2026-11-30T00:00:00.000Z'); // 18:00 local on 29 Nov
  const vs = await hrvReadings(new Date(start).toISOString(), new Date(NOW).toISOString());
  expect([...nightsOf(vs)].sort()).toEqual([52, 53, 54]);
});

it('caps each night, not the whole read: a night denser than the cap still leaves every other night', async () => {
  // Night 34 (the latest) gets a reading every 5 s on top of its per-minute ones
  const wake = Date.parse('2026-12-02T12:30:00.000Z');
  for (let t = wake - 450 * MIN; t < wake; t += 5000) {
    store.HeartRateVariabilityRmssd.push({ time: new Date(t).toISOString(), zoneOffset: { totalSeconds: -6 * 3600 }, metadata: { id: id(), dataOrigin: ZEPP }, heartRateVariabilityMillis: 54 });
  }
  const vs = await hrvReadings(new Date(START).toISOString(), new Date(NOW).toISOString());
  expect(nightsOf(vs).size).toBe(35);
  const lastNight = vs.filter((v) => v.value === 54);
  expect(lastNight.length).toBeLessThanOrEqual(MAX_HRV_PER_NIGHT);
  expect(lastNight.length).toBeGreaterThan(0);
});

it('reads newest night first, one day window at a time, with large pages', async () => {
  await hrvReadings(new Date(START).toISOString(), new Date(NOW).toISOString());
  const hrvCalls = calls.filter((c) => c.recordType === 'HeartRateVariabilityRmssd');
  // The first window ends now; later windows step back a day
  expect(hrvCalls[0].end).toBe(new Date(NOW).toISOString());
  expect(Date.parse(hrvCalls[1].end)).toBeLessThan(Date.parse(hrvCalls[0].end));
  // Windows tile the range exactly: the last one starts at the requested start
  expect(hrvCalls[hrvCalls.length - 1].start).toBe(new Date(START).toISOString());
  // One page a night at Zepp's density: about one call per night, not five
  expect(hrvCalls.length).toBeLessThanOrEqual(36);
});

it('resting heart rate, one a day, still comes back whole', async () => {
  const vs = await restingHrReadings(new Date(START).toISOString(), new Date(NOW).toISOString());
  expect(vs).toHaveLength(35);
});

// QA 1's mutations on #658 (M2, M5, M9, M10)
const hrvAt = (ms: number, rmssd: number): Rec => ({ time: new Date(ms).toISOString(), zoneOffset: { totalSeconds: -6 * 3600 }, metadata: { id: id(), dataOrigin: ZEPP }, heartRateVariabilityMillis: rmssd });

it('windows touch with no gap: a reading just before a day boundary and one on it both come back', async () => {
  store.HeartRateVariabilityRmssd = [hrvAt(NOW - DAY - 1, 101), hrvAt(NOW - DAY, 102), hrvAt(NOW - 2 * DAY - 1, 103)];
  const vs = await hrvReadings(new Date(NOW - 3 * DAY).toISOString(), new Date(NOW).toISOString());
  expect(vs.map((v) => v.value)).toEqual([103, 101, 102]);
});

it('a reading on a boundary that both day windows return is counted once', async () => {
  inclusiveEnd = true;
  store.HeartRateVariabilityRmssd = [hrvAt(NOW - DAY, 111), hrvAt(NOW - DAY + MIN, 112)];
  const vs = await hrvReadings(new Date(NOW - 2 * DAY).toISOString(), new Date(NOW).toISOString());
  expect(vs.map((v) => v.value)).toEqual([111, 112]);
});

it('a day with more than one page of readings (one a minute all day: 1,440) is read whole', async () => {
  store.HeartRateVariabilityRmssd = [];
  for (let t = NOW - DAY; t < NOW; t += MIN) store.HeartRateVariabilityRmssd.push(hrvAt(t, 60));
  const vs = await hrvReadings(new Date(NOW - DAY).toISOString(), new Date(NOW).toISOString());
  expect(vs).toHaveLength(1440);
  // Two pages for the one window
  expect(calls.filter((c) => c.recordType === 'HeartRateVariabilityRmssd')).toHaveLength(2);
});

it('Health Connect not usable: no readings and no read at all', async () => {
  m.getSdkStatus.mockResolvedValue(1);
  setHcForTests(null);
  await expect(hrvReadings(new Date(START).toISOString(), new Date(NOW).toISOString())).resolves.toEqual([]);
  expect(m.readRecords).not.toHaveBeenCalled();
});
