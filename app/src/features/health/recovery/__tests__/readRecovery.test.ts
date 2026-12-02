/**
 * Reading resting heart rate and HRV for the recovery hint (P11, design §1, §4): only when on,
 * granted and the account owns the connection; 35 nights first, then back to the night before the
 * last read (at least 3); one value per night from one app; kept on the phone only, cleared with the
 * connection (sign-out and every wipe); a revoked read noted; never a log line with values.
 */
import Storage from 'expo-sqlite/kv-store';

import { USER_ID_KEY } from '@/auth/accountGuard';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { useSession } from '@/state/session';
import { setHcForTests, type HcVital } from '../../hc';
import { clearHealthConnection, HC_STATE_KEY, resetHealthStateForTests, setHealthState } from '../../healthState';
import { FIRST_READ_NIGHTS, nightsToRead, readRecovery } from '../readRecovery';
import { minusDays } from '../rules';
import { RECOVERY_KEY, readRecoveryState, resetRecoveryStateForTests, setRecoveryState } from '../store';

const NOW = new Date('2026-12-02T15:00:00.000Z'); // 09:00 in Chicago
const TZ = 'America/Chicago';
const TODAY = '2026-12-02';
const ZEPP = 'com.huami.watch.hmwatchmanager';
const OTHER = 'com.example.band';

let n = 0;
/** A resting HR reading at 06:30 local on `date`. */
const rhr = (date: string, bpm: number, origin = ZEPP): HcVital => ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, origin, time: new Date(Date.parse(`${date}T06:30:00-06:00`)).toISOString(), offsetSeconds: -6 * 3600, value: bpm });

let db: Db;
let readings: HcVital[];
let spans: string[][];
let perms: { restingHr: boolean; hrv: boolean };

beforeEach(() => {
  setClock(() => NOW.getTime());
  db = createDb('memory');
  readings = [];
  spans = [];
  perms = { restingHr: true, hrv: false };
  Storage.removeItemSync(HC_STATE_KEY);
  Storage.removeItemSync(RECOVERY_KEY);
  resetHealthStateForTests();
  resetRecoveryStateForTests();
  Storage.setItemSync(USER_ID_KEY, 'sam1');
  useSession.setState({ role: 'Member', expired: false });
  setHealthState({ connectedAt: '2026-11-28T10:00:00.000Z', userId: 'sam1' });
  setRecoveryState({ on: true, granted: true });
  setHcForTests({
    recoveryPermissions: async () => perms,
    restingHrReadings: async (s, e) => {
      spans.push([s, e]);
      return readings;
    },
    hrvReadings: async () => [],
  });
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
});

it('off, or not this account’s connection: no read at all', async () => {
  setRecoveryState({ on: false });
  await readRecovery(db, { now: NOW, tz: TZ });
  expect(spans).toEqual([]);
  setRecoveryState({ on: true });
  setHealthState({ userId: 'someone-else' });
  await readRecovery(db, { now: NOW, tz: TZ });
  expect(spans).toEqual([]);
});

it('the first read takes 35 nights; one value per night (the minimum); other apps ignored', async () => {
  readings = [rhr(TODAY, 58), rhr(TODAY, 55), rhr(minusDays(TODAY, 1), 56), rhr(TODAY, 40, OTHER)];
  await expect(readRecovery(db, { now: NOW, tz: TZ })).resolves.toEqual({ nights: 2 });
  // From 18:00 the evening before the first of 35 nights (Oct 28, still daylight time in Chicago), to now
  expect(minusDays(TODAY, FIRST_READ_NIGHTS)).toBe('2026-10-28');
  expect(spans).toEqual([['2026-10-28T23:00:00.000Z', NOW.toISOString()]]);
  const s = readRecoveryState();
  expect(s.restingOrigin).toBe(ZEPP);
  expect(s.nights).toEqual([
    { localDate: minusDays(TODAY, 1), restingBpm: 56, restingOrigin: ZEPP, hrvLn: null, hrvOrigin: null },
    { localDate: TODAY, restingBpm: 55, restingOrigin: ZEPP, hrvLn: null, hrvOrigin: null },
  ]);
  expect(s.lastReadAt).toBe(NOW.toISOString());
});

it('later reads go back to the night before the last read, at least 3 and at most 35', () => {
  expect(nightsToRead(null, TODAY, TZ)).toBe(35);
  expect(nightsToRead('2026-12-02T13:00:00.000Z', TODAY, TZ)).toBe(3);
  expect(nightsToRead('2026-11-27T13:00:00.000Z', TODAY, TZ)).toBe(7);
  expect(nightsToRead('2026-09-01T13:00:00.000Z', TODAY, TZ)).toBe(35);
});

it('a re-read replaces the nights it covers and keeps older ones; nights past the 67 kept go', async () => {
  setRecoveryState({
    lastReadAt: '2026-12-01T15:00:00.000Z',
    nights: [
      { localDate: '2026-09-01', restingBpm: 50, restingOrigin: ZEPP, hrvLn: null, hrvOrigin: null },
      { localDate: minusDays(TODAY, 10), restingBpm: 54, restingOrigin: ZEPP, hrvLn: null, hrvOrigin: null },
      { localDate: minusDays(TODAY, 1), restingBpm: 99, restingOrigin: ZEPP, hrvLn: null, hrvOrigin: null },
    ],
  });
  readings = [rhr(minusDays(TODAY, 1), 57), rhr(TODAY, 56)];
  await readRecovery(db, { now: NOW, tz: TZ });
  expect(readRecoveryState().nights.map((x) => [x.localDate, x.restingBpm])).toEqual([
    [minusDays(TODAY, 10), 54],
    [minusDays(TODAY, 1), 57],
    [TODAY, 56],
  ]);
});

it('both reads revoked: no read, and the hint is marked ungranted (it then says nothing)', async () => {
  perms = { restingHr: false, hrv: false };
  await readRecovery(db, { now: NOW, tz: TZ });
  expect(spans).toEqual([]);
  expect(readRecoveryState().granted).toBe(false);
});

it('a failed read keeps what is stored and logs the error’s name only, never a value or an app', async () => {
  setRecoveryState({ nights: [{ localDate: TODAY, restingBpm: 55, restingOrigin: ZEPP, hrvLn: null, hrvOrigin: null }] });
  setHcForTests({
    recoveryPermissions: async () => perms,
    restingHrReadings: async () => {
      throw new Error(`SecurityException ${ZEPP} 61 bpm`);
    },
    hrvReadings: async () => [],
  });
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await readRecovery(db, { now: NOW, tz: TZ });
  expect(readRecoveryState().nights).toHaveLength(1);
  const logged = JSON.stringify(warn.mock.calls);
  expect(logged).not.toMatch(/61|bpm|huami|2026-12/);
  warn.mockRestore();
});

it('on the phone only, and cleared with the connection: sign-out and every account wipe', async () => {
  readings = [rhr(TODAY, 55)];
  await readRecovery(db, { now: NOW, tz: TZ });
  expect(readRecoveryState().nights).toHaveLength(1);
  clearHealthConnection();
  expect(readRecoveryState()).toMatchObject({ on: false, granted: false, nights: [], restingOrigin: null });
  expect(Storage.getItemSync(RECOVERY_KEY)).toBeNull();
});
