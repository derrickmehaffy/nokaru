/**
 * L3 (PR 13): reading steps from Health Connect into daily_steps. The first read after connecting
 * takes the last 30 days; every read after that re-totals the last 3 (Samsung Health pushes late).
 * One upsert per day, each a row plus an outbox op in one transaction; an unchanged total and a
 * 0-step day write nothing. Health Connect is faked through setHcForTests.
 */
import { eq } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { stepsBetween } from '../data';
import { insertSampleSteps, removeSampleSteps } from '../devSteps';
import { DEV_STEPS_KEY } from '../devSample';
import { MAX_DAYS, setHcForTests, type LocalDaySteps } from '../hc';
import { clearHealthConnection, HC_STATE_KEY, readHealthState, resetHealthStateForTests, setHealthState } from '../healthState';
import { dailySteps } from '../schema';
import { readSteps, readStepsBeforeSync } from '../readSteps';
import { USER_ID_KEY } from '@/auth/accountGuard';
import { useSession } from '@/state/session';

const NOW = new Date('2026-11-28T20:00:00.000Z');
const UTC = 'UTC';

let db: Db;
let calls: [string, string, string][];
let days: (from: string, to: string) => LocalDaySteps[];

function fakeHc(opts: { granted?: boolean; fail?: Error } = {}) {
  setHcForTests({
    hcStatus: async () => 'available',
    hasStepsPermission: async () => opts.granted ?? true,
    stepsByLocalDay: async (from, to, tz) => {
      calls.push([from, to, tz]);
      if (opts.fail) throw opts.fail;
      return days(from, to);
    },
  });
}

/** Every date from..to inclusive. */
function dates(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = Date.parse(`${from}T00:00:00Z`); d <= Date.parse(`${to}T00:00:00Z`); d += 86_400_000) out.push(new Date(d).toISOString().slice(0, 10));
  return out;
}

beforeEach(() => {
  setClock(() => NOW.getTime());
  db = createDb('memory');
  calls = [];
  // A fixed total per date (4,000 + 10 × the day of the month), whatever range is asked
  days = (from, to) => dates(from, to).map((localDate) => ({ localDate, steps: 4000 + Number(localDate.slice(8)) * 10 }));
  Storage.removeItemSync(HC_STATE_KEY);
  Storage.removeItemSync(DEV_STEPS_KEY);
  resetHealthStateForTests();
  // Signed in as the account that connected (the privacy gate, connection.ts)
  Storage.setItemSync(USER_ID_KEY, 'sam1');
  useSession.setState({ role: 'Member', expired: false });
  setHealthState({ connectedAt: '2026-11-28T19:00:00.000Z', lastSyncAt: null, priorityHintSeen: true, userId: 'sam1' });
  fakeHc();
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
});

describe('readSteps', () => {
  it('the first sync after connect reads the last 30 days', async () => {
    const res = await readSteps(db, { now: NOW, tz: UTC });
    expect(calls).toEqual([['2026-10-30', '2026-11-28', UTC]]);
    expect(res.daysWritten).toBe(30);
    expect(stepsBetween(db, '2026-01-01', '2026-12-31')).toHaveLength(30);
    expect(listOps(db).map((o) => o.op)).toEqual(Array(30).fill('create'));
  });

  it('re-totals the last 3 days on every sync and updates the rows', async () => {
    await readSteps(db, { now: NOW, tz: UTC });
    setHealthState({ lastSyncAt: NOW.toISOString() });
    calls = [];
    days = (from, to) => dates(from, to).map((localDate) => ({ localDate, steps: 7000 }));
    const res = await readSteps(db, { now: NOW, tz: UTC });
    expect(calls).toEqual([['2026-11-26', '2026-11-28', UTC]]);
    expect(res.daysWritten).toBe(3);
    expect(stepsBetween(db, '2026-11-25', '2026-11-28').map((d) => d.steps)).toEqual([4250, 7000, 7000, 7000]);
  });

  it('a gap since the last read is re-read: last sync 6 days ago asks for (lastSyncDay − 2)..today', async () => {
    await readSteps(db, { now: NOW, tz: UTC });
    setHealthState({ lastSyncAt: '2026-11-22T20:00:00.000Z' });
    calls = [];
    await readSteps(db, { now: NOW, tz: UTC });
    expect(calls).toEqual([['2026-11-20', '2026-11-28', UTC]]);
    // A very old last read is capped at the 30-day window
    setHealthState({ lastSyncAt: '2026-08-01T20:00:00.000Z' });
    calls = [];
    await readSteps(db, { now: NOW, tz: UTC });
    expect(calls).toEqual([['2026-10-30', '2026-11-28', UTC]]);
  });

  // HC research #293 (best-practices §11): a day stayed inflated forever after a duplicate source
  // was removed in Health Connect. This phone's own re-total may now lower its own day.
  it("a re-total from this phone may lower its own day (a duplicate source removed)", async () => {
    days = (from, to) => dates(from, to).map((localDate) => ({ localDate, steps: 9000 }));
    await readSteps(db, { now: NOW, tz: UTC });
    setHealthState({ lastSyncAt: NOW.toISOString() });
    days = (from, to) => dates(from, to).map((localDate) => ({ localDate, steps: 6000 }));
    const res = await readSteps(db, { now: NOW, tz: UTC });
    expect(res.daysWritten).toBe(3);
    expect(stepsBetween(db, '2026-11-25', '2026-11-28').map((d) => d.steps)).toEqual([9000, 6000, 6000, 6000]);
    expect(readHealthState().written['2026-11-28']).toBe(6000);
  });

  it('between phones a day only rises: a total another phone raised is never lowered here', async () => {
    days = (from, to) => dates(from, to).map((localDate) => ({ localDate, steps: 7000 }));
    await readSteps(db, { now: NOW, tz: UTC });
    setHealthState({ lastSyncAt: NOW.toISOString() });
    // Another phone wrote 9,000 for today, and the pull brought it here
    db.update(dailySteps).set({ steps: 9000 }).where(eq(dailySteps.localDate, '2026-11-28')).run();
    const res = await readSteps(db, { now: NOW, tz: UTC });
    expect(res.daysWritten).toBe(0);
    expect(stepsBetween(db, '2026-11-28', '2026-11-28')[0].steps).toBe(9000);
    // This phone then reads more: it rises (and becomes this phone's own again), and may come down later
    days = (from, to) => dates(from, to).map((localDate) => ({ localDate, steps: localDate === '2026-11-28' ? 9500 : 7000 }));
    await readSteps(db, { now: NOW, tz: UTC });
    expect(stepsBetween(db, '2026-11-28', '2026-11-28')[0].steps).toBe(9500);
    days = (from, to) => dates(from, to).map((localDate) => ({ localDate, steps: localDate === '2026-11-28' ? 8000 : 7000 }));
    await readSteps(db, { now: NOW, tz: UTC });
    expect(stepsBetween(db, '2026-11-28', '2026-11-28')[0].steps).toBe(8000);
  });

  it('a phone that never wrote a day (a fresh install) never lowers it', async () => {
    days = (from, to) => dates(from, to).map((localDate) => ({ localDate, steps: 7000 }));
    await readSteps(db, { now: NOW, tz: UTC });
    // Reinstalled: the device forgets what it wrote; the rows came back from the server
    setHealthState({ lastSyncAt: NOW.toISOString(), written: {} });
    days = (from, to) => dates(from, to).map((localDate) => ({ localDate, steps: 5000 }));
    const res = await readSteps(db, { now: NOW, tz: UTC });
    expect(res.daysWritten).toBe(0);
    expect(stepsBetween(db, '2026-11-28', '2026-11-28')[0].steps).toBe(7000);
  });

  it('what this phone wrote is kept for 40 days only, and forgotten with the connection', async () => {
    setHealthState({ written: { '2026-09-01': 5000, '2026-11-20': 6000 } });
    await readSteps(db, { now: NOW, tz: UTC });
    const w = readHealthState().written;
    expect(w['2026-09-01']).toBeUndefined();
    expect(w['2026-11-28']).toBe(4280);
    expect(Object.keys(w)).toHaveLength(30);
    clearHealthConnection();
    expect(readHealthState().written).toEqual({});
  });

  it('an unchanged total writes no outbox op', async () => {
    await readSteps(db, { now: NOW, tz: UTC });
    setHealthState({ lastSyncAt: NOW.toISOString() });
    const before = listOps(db);
    const res = await readSteps(db, { now: NOW, tz: UTC });
    expect(res.daysWritten).toBe(0);
    expect(listOps(db)).toEqual(before);
  });

  it('0 steps is no data: no row', async () => {
    days = () => [
      { localDate: '2026-11-27', steps: 0 },
      { localDate: '2026-11-28', steps: 812 },
    ];
    const res = await readSteps(db, { now: NOW, tz: UTC });
    expect(res.daysWritten).toBe(1);
    expect(stepsBetween(db, '2026-01-01', '2026-12-31')).toEqual([{ localDate: '2026-11-28', steps: 812 }]);
  });

  it('local dates follow the given zone (the phone\'s), not UTC', async () => {
    // 20:00 UTC on Nov 28 is already Nov 29 in Auckland, and still Nov 28 in Los Angeles
    await readSteps(db, { now: NOW, tz: 'Pacific/Auckland' });
    await readSteps(createDb('memory'), { now: new Date('2026-11-28T03:00:00.000Z'), tz: 'America/Los_Angeles' });
    expect(calls).toEqual([
      ['2026-10-31', '2026-11-29', 'Pacific/Auckland'],
      ['2026-10-29', '2026-11-27', 'America/Los_Angeles'],
    ]);
  });

  it("no permission: readSteps does nothing and doesn't throw", async () => {
    fakeHc({ granted: false });
    await expect(readSteps(db, { now: NOW, tz: UTC })).resolves.toEqual({ daysWritten: 0 });
    expect(calls).toEqual([]);
    // A permission revoked between the check and the read (Health Connect throws): still calm
    fakeHc({ granted: true, fail: new Error('SecurityException: READ_STEPS not granted') });
    await expect(readSteps(db, { now: NOW, tz: UTC })).resolves.toEqual({ daysWritten: 0 });
    expect(listOps(db)).toEqual([]);
  });

  it('the read loop is bounded (≤1000 iterations)', async () => {
    days = () => Array.from({ length: MAX_DAYS + 1 }, (_, i) => ({ localDate: '2026-11-28', steps: i + 1 }));
    await expect(readSteps(db, { now: NOW, tz: UTC })).rejects.toThrow(/limit/);
    expect(listOps(db)).toEqual([]);
  });

  it('a day outside the asked range is ignored', async () => {
    days = () => [{ localDate: '2026-12-25', steps: 9000 }];
    await expect(readSteps(db, { now: NOW, tz: UTC })).resolves.toEqual({ daysWritten: 0 });
  });
});

describe('readStepsBeforeSync (foreground and Sync now)', () => {
  it('not connected: nothing to read, synchronously (the sync runs at once)', () => {
    setHealthState({ connectedAt: null });
    expect(readStepsBeforeSync(db)).toBeNull();
  });

  it('single-flight: two concurrent calls share one read and make one read\'s worth of creates (review M3)', async () => {
    const a = readStepsBeforeSync(db);
    const b = readStepsBeforeSync(db);
    expect(b).toBe(a);
    await Promise.all([a, b]);
    expect(calls).toHaveLength(1);
    expect(listOps(db).filter((o) => o.op === 'create')).toHaveLength(30);
    // Settled: the next call reads again
    calls = [];
    await readStepsBeforeSync(db);
    expect(calls).toHaveLength(1);
  });

  it('connected: reads, then stores lastSyncAt on the device', async () => {
    await readStepsBeforeSync(db);
    expect(readHealthState().lastSyncAt).toBe(NOW.toISOString());
    expect(stepsBetween(db, '2026-01-01', '2026-12-31').length).toBeGreaterThan(0);
  });

  it('a failed read never throws and keeps the last sync time', async () => {
    days = () => Array.from({ length: MAX_DAYS + 1 }, () => ({ localDate: '2026-11-28', steps: 1 }));
    await expect(readStepsBeforeSync(db)).resolves.toBeUndefined();
    expect(readHealthState().lastSyncAt).toBeNull();
  });

  it('while the developer sample steps are here, Health Connect is not read', () => {
    insertSampleSteps(db, '2026-11-28');
    expect(readStepsBeforeSync(db)).toBeNull();
    removeSampleSteps(db);
  });
});
