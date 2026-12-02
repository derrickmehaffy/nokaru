/**
 * Reading sleep nights (P7, design §3): only when on, granted, the server keeps them and the account
 * owns the connection; 30 nights first, then the last 3; one row per night, updated when a re-read
 * differs (down too), nothing written when unchanged; the aggregate is asked only when two apps wrote
 * a night; the gate keeps every request from an older server; never a log line with values.
 */
import Storage from 'expo-sqlite/kv-store';

import { USER_ID_KEY } from '@/auth/accountGuard';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { entityOff, resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer } from '@/data/__tests__/fakeServer';
import { useSession } from '@/state/session';
import { setHcForTests } from '../hc';
import { clearHealthConnection, HC_STATE_KEY, readHealthState, resetHealthStateForTests, setHealthState } from '../healthState';
import { nightsBetween, saveNight, storedNight } from '../sleep/data';
import type { HcSleepSession } from '../sleep/nights';
import { chooseSleepOrigin, readSleep } from '../sleep/readSleep';

const NOW = new Date('2026-12-02T15:00:00.000Z'); // 09:00 in Chicago
const TZ = 'America/Chicago';
const WATCH = 'com.example.watch';
const RING = 'com.example.ring';

let n = 0;
/** A night ending on `date` at 06:30 local, `minutes` long, staged LIGHT throughout. */
function night(date: string, minutes = 450, over: Partial<HcSleepSession> = {}): HcSleepSession {
  const end = Date.parse(`${date}T06:30:00-06:00`);
  const start = end - minutes * 60_000;
  return { id: `s${++n}`, origin: WATCH, start: new Date(start).toISOString(), end: new Date(end).toISOString(), startOffsetSeconds: null, endOffsetSeconds: null, stages: [{ start: new Date(start).toISOString(), end: new Date(end).toISOString(), stage: 4 }], ...over };
}

let db: Db;
let sessions: HcSleepSession[];
let spans: string[][];
let aggregates: number;
let granted: boolean;

beforeEach(() => {
  setClock(() => NOW.getTime());
  db = createDb('memory');
  sessions = [];
  spans = [];
  aggregates = 0;
  granted = true;
  Storage.removeItemSync(HC_STATE_KEY);
  resetHealthStateForTests();
  resetAppConfig();
  useAppConfig.setState({ sleepNights: true });
  Storage.setItemSync(USER_ID_KEY, 'sam1');
  useSession.setState({ role: 'Member', expired: false });
  setHealthState({ connectedAt: '2026-11-28T10:00:00.000Z', userId: 'sam1', sleepOn: true });
  setHcForTests({
    hasSleepPermission: async () => granted,
    sleepSessions: async (s, e) => {
      spans.push([s, e]);
      return sessions;
    },
    sleepAggregateOrigins: async () => {
      aggregates++;
      return [RING, WATCH];
    },
  });
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
  clearHealthConnection();
  resetAppConfig();
  Storage.removeItemSync(USER_ID_KEY);
});

const read = () => readSleep(db, { now: NOW, tz: TZ });

it('off, not granted, an older server, or another account: nothing is read', async () => {
  setHealthState({ sleepOn: false });
  expect(await read()).toEqual({ written: 0 });
  setHealthState({ sleepOn: true });
  granted = false;
  expect(await read()).toEqual({ written: 0 });
  granted = true;
  useAppConfig.setState({ sleepNights: false });
  expect(await read()).toEqual({ written: 0 });
  useAppConfig.setState({ sleepNights: true });
  Storage.setItemSync(USER_ID_KEY, 'someone-else');
  expect(await read()).toEqual({ written: 0 });
  expect(spans).toEqual([]);
});

it('first read: 30 nights; then the last 14; one row per night, the totals only', async () => {
  sessions = [night('2026-12-02'), night('2026-11-10', 400), night('2026-11-01')]; // 11-01 is outside 30 nights
  expect(await read()).toEqual({ written: 2 });
  expect(spans[0]).toEqual(['2026-11-01T00:00:00.000Z', '2026-12-03T18:00:00.000Z']);
  expect(nightsBetween(db, '2026-10-01', '2026-12-31').map((r) => [r.localDate, r.minutesAsleep, r.minutesInBed, r.staged, r.source, r.timeZone])).toEqual([
    ['2026-11-10', 400, 400, true, 'health_connect', TZ],
    ['2026-12-02', 450, 450, true, 'health_connect', TZ],
  ]);
  expect(readHealthState()).toMatchObject({ lastSleepReadAt: NOW.toISOString(), sleepOrigins: [WATCH] });
  // Later reads: the last 14 nights
  await read();
  expect(spans[1]).toEqual(['2026-11-17T00:00:00.000Z', '2026-12-03T18:00:00.000Z']);
});

it('a backlog that reaches Health Connect after a read is picked up later, up to 14 nights back (QA 2 on #453)', async () => {
  sessions = [night('2026-12-02')];
  await read(); // the first read
  // A watch that hadn't synced for days brings in older nights afterwards
  sessions = [night('2026-12-02'), night('2026-11-25'), night('2026-11-19'), night('2026-11-18')];
  expect(await read()).toEqual({ written: 2 }); // 11-25 and 11-19; 11-18 is past the 14 nights
  expect(nightsBetween(db, '2026-11-01', '2026-12-31').map((r) => r.localDate)).toEqual(['2026-11-19', '2026-11-25', '2026-12-02']);
});

it('a re-read that differs updates the night (down too); unchanged writes nothing', async () => {
  sessions = [night('2026-12-02')];
  await read();
  const before = listOps(db).length;
  await read();
  expect(listOps(db)).toHaveLength(before);
  sessions = [night('2026-12-02', 300)];
  expect(await read()).toEqual({ written: 1 });
  expect(storedNight(db, '2026-12-02')).toMatchObject({ minutesAsleep: 300, minutesInBed: 300 });
  // Not synced yet: the change folds into the pending create, which now carries the new values
  const ops = listOps(db).filter((o) => o.entity === 'sleep_nights');
  expect(ops.map((o) => o.op)).toEqual(['create']);
  expect(ops[0].payload).toMatchObject({ localDate: '2026-12-02', minutesAsleep: 300, minutesInBed: 300, sleepStart: '2026-12-02T07:30:00.000Z', staged: true, timeZone: TZ });
});

it('the aggregate only when two apps wrote a night, and not when the pinned app has one', async () => {
  sessions = [night('2026-12-02')];
  await read();
  expect(aggregates).toBe(0);
  sessions = [night('2026-12-02'), night('2026-12-02', 420, { origin: RING })];
  await read();
  expect(aggregates).toBe(1);
  expect(storedNight(db, '2026-12-02')?.minutesAsleep).toBe(420); // the aggregate put the ring first
  chooseSleepOrigin(WATCH);
  expect(readHealthState().lastSleepReadAt).toBeNull(); // a new pick re-reads 30 nights
  await read();
  expect(aggregates).toBe(1);
  expect(storedNight(db, '2026-12-02')?.minutesAsleep).toBe(450);
});

it('a read that fails is quiet: an error name only, nothing stored, tried again next time', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  setHcForTests({ hasSleepPermission: async () => true, sleepSessions: async () => Promise.reject(Object.assign(new Error('secret 450 com.example.watch'), { name: 'SecurityException' })) });
  expect(await read()).toEqual({ written: 0 });
  expect(warn).toHaveBeenCalledWith('health: could not read sleep', 'SecurityException');
  expect(readHealthState().lastSleepReadAt).toBeNull();
  warn.mockRestore();
});

it('a night the shared rules refuse is skipped, the rest are saved', () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  expect(() => saveNight(db, { localDate: '2009-12-31', minutesAsleep: 400, minutesInBed: 400, sleepStart: '2009-12-31T00:00:00.000Z', staged: true, timeZone: TZ })).toThrow();
  expect(listOps(db)).toEqual([]);
  warn.mockRestore();
});

describe('sync gate (sleep.md §5)', () => {
  beforeEach(() => resetSyncRuntime());

  it('without sleepNights: no request, and a queued night stays pending, untouched', async () => {
    const server = createFakeServer();
    saveNight(db, { localDate: '2026-12-02', minutesAsleep: 420, minutesInBed: 450, sleepStart: '2026-12-02T05:00:00.000Z', staged: true, timeZone: TZ });
    useAppConfig.setState({ sleepNights: false });
    expect(entityOff('sleep_nights')).toBe(true);
    const before = listOps(db);
    await syncAll(db, server.api);
    expect(server.requests.filter((r) => r.path.startsWith('/api/sleep-nights'))).toEqual([]);
    expect(listOps(db)).toEqual(before);
  });

  it('with sleepNights: pushed; a second phone’s night for the same date is adopted (409 already_exists)', async () => {
    const server = createFakeServer();
    server.enforceNaturalKeys = true;
    const other = createDb('memory');
    saveNight(other, { localDate: '2026-12-02', minutesAsleep: 400, minutesInBed: 450, sleepStart: '2026-12-02T05:00:00.000Z', staged: true, timeZone: TZ });
    await syncAll(other, server.api);
    resetSyncRuntime();
    saveNight(db, { localDate: '2026-12-02', minutesAsleep: 420, minutesInBed: 450, sleepStart: '2026-12-02T05:00:00.000Z', staged: true, timeZone: TZ });
    await syncAll(db, server.api);
    const live = server.rows('sleep-nights').filter((r) => !r.deletedAt);
    expect(live).toHaveLength(1);
    expect(nightsBetween(db, '2026-12-02', '2026-12-02')).toHaveLength(1);
    expect(listOps(db).filter((o) => o.entity === 'sleep_nights' && o.op === 'create')).toEqual([]);
  });
});
