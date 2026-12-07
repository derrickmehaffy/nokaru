/**
 * QA blocker on #89 (privacy): Health Connect's connection belongs to the account that connected,
 * not to the phone. Account A connects and signs out (or deletes the account, or the server is
 * switched); account B signs in on the same phone. B starts "not connected": no Health Connect
 * read, no daily_steps row or op, nothing uploaded, until B connects. The OS-level permission
 * stays granted (a system setting), so the app's own connection state is what gates every read.
 *
 * Fake server for sync, the real account guard, sign-out and account delete; Health Connect is
 * faked through setHcForTests. Fictional data only.
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { isNull } from 'drizzle-orm';

import { AUTH_TOKEN_KEY } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { signOut } from '@/auth/client';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { checkInStepsSource } from '@/features/checkin/model';
import { deleteAccount } from '@/features/settings/deleteAccount';
import { wipeLocal } from '@/features/settings/serverSwitch';
import { useSession } from '@/state/session';
import { activeConnectedAt, connectSteps } from '../connect';
import { setHcForTests } from '../hc';
import { GYM_WRITE_KEY, readGymWriteState, resetGymWriteForTests, setGymWriteOn, setMineEntry, markMineToWrite } from '../gymWrite/store';
import { HC_STATE_KEY, readHealthState, resetHealthStateForTests, setHealthState } from '../healthState';
import { sleepNights } from '../sleep/schema';
import { bodyMeasurements } from '@/features/progress/body/schema';
import { readSteps, readStepsBeforeSync } from '../readSteps';
import { dailySteps } from '../schema';

/** A synced sleep night (P7): every wipe path must clear it. */
const NIGHT = { clientId: 'n1', documentId: 'sn1', updatedAt: '2026-11-28T12:00:00.000Z', deletedAt: null, source: 'health_connect' as const, localDate: '2026-11-28', minutesAsleep: 420, minutesInBed: 450, sleepStart: '2026-11-28T05:00:00.000Z', staged: true, timeZone: 'UTC' };
/** A synced body measurement (P10): every wipe path must clear it. */
const BODY = { clientId: 'b1', documentId: 'bm1', updatedAt: '2026-11-28T12:00:00.000Z', deletedAt: null, localDate: '2026-11-28', measuredAt: '2026-11-28T14:00:00.000Z', waistCm: 96.5 };

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
const secure = SecureStore as unknown as { __store: Map<string, string> };

const NOW = Date.parse('2026-11-28T20:00:00.000Z');
let db: Db;
let server: FakeServer;
let hcCalls: string[];

/** The auth endpoints sign-out and account delete call (204/200); data goes through the fake server. */
const fetchMock = jest.fn(async () => new Response(null, { status: 204 }));

function fakeHc() {
  setHcForTests({
    hcStatus: async () => 'available',
    // The OS permission stays granted across accounts: it is a system setting
    hasStepsPermission: async () => true,
    requestStepsPermission: async () => true,
    stepsByLocalDay: async (from, to) => {
      hcCalls.push(`${from}..${to}`);
      return [
        { localDate: '2026-11-27', steps: 6120 },
        { localDate: '2026-11-28', steps: 4812 },
      ];
    },
  });
}

/** A signs in (the guard records the account, as refreshAuth does before the role), connects and syncs. */
async function accountAConnectsAndSyncs(guard: ReturnType<typeof createAccountGuard>) {
  expect(await guard.check('userA')).toEqual({ ok: true });
  useSession.setState({ role: 'Member', expired: false });
  secure.__store.set(AUTH_TOKEN_KEY, 'tok_account_a_xxxxxxxxxxxxxxxx');
  expect(await connectSteps()).toBe('granted');
  expect(readHealthState()).toMatchObject({ userId: 'userA' });
  await readStepsBeforeSync(db);
  await syncAll(db, server.api);
  expect(server.liveRows('daily-steps')).toHaveLength(2);
}

/** B signs in on the same phone; the guard runs before the role is set (auth/state.ts refreshAuth). */
async function accountBSignsIn(guard: ReturnType<typeof createAccountGuard>) {
  server.user = 'user-2';
  expect(await guard.check('userB')).toEqual({ ok: true });
  useSession.setState({ role: 'Member', expired: false });
  secure.__store.set(AUTH_TOKEN_KEY, 'tok_account_b_xxxxxxxxxxxxxxxx');
}

async function bStaysNotConnectedUntilConnecting() {
  // (e) A's rows are gone
  expect(db.select().from(dailySteps).all()).toEqual([]);
  // Not connected: no read, no row, no op, no upload
  hcCalls = [];
  expect(activeConnectedAt()).toBeNull();
  expect(readStepsBeforeSync(db)).toBeNull();
  expect(await readSteps(db, { now: new Date(NOW), tz: 'UTC' })).toEqual({ daysWritten: 0 });
  expect(hcCalls).toEqual([]);
  expect(listOps(db)).toEqual([]);
  server.clearRequests();
  await syncAll(db, server.api);
  expect(server.requests.filter((r) => r.method !== 'GET')).toEqual([]);
  expect(server.liveRows('daily-steps')).toEqual([]);
  // The check-in has no steps either
  expect(checkInStepsSource(db)).toBeNull();

  // B connects: B's own reads work
  expect(await connectSteps()).toBe('granted');
  expect(readHealthState()).toMatchObject({ userId: 'userB' });
  await readStepsBeforeSync(db);
  expect(hcCalls).toHaveLength(1);
  await syncAll(db, server.api);
  expect(server.liveRows('daily-steps').map((r) => r.owner)).toEqual(['user-2', 'user-2']);
}

beforeEach(() => {
  setClock(() => NOW);
  resetSyncRuntime();
  db = createDb('memory');
  server = createFakeServer();
  hcCalls = [];
  secure.__store.clear();
  for (const k of [HC_STATE_KEY, USER_ID_KEY, GYM_WRITE_KEY]) Storage.removeItemSync(k);
  resetHealthStateForTests();
  resetGymWriteForTests();
  useSession.setState({ role: null, expired: false });
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
  fakeHc();
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
});

describe('Health Connect belongs to the account that connected', () => {
  it('(a) A connected, signs out; B signs in: nothing is read or uploaded for B until B connects', async () => {
    const guard = createAccountGuard(db);
    await accountAConnectsAndSyncs(guard);
    // Sleep from your watch was on (P7): its pinned app, apps seen and last read go with the rest
    setHealthState({ sleepOn: true, sleepOrigin: 'com.example.watch', sleepOrigins: ['com.example.watch'], lastSleepReadAt: '2026-12-02T15:00:00.000Z' });
    db.insert(sleepNights).values(NIGHT).run(); // synced already: nothing pending
    db.insert(bodyMeasurements).values(BODY).run(); // P10, synced already
    await signOut();
    expect(readHealthState()).toEqual({ connectedAt: null, lastSyncAt: null, priorityHintSeen: false, userId: null, written: {}, weightOn: false, weightToken: null, weightOrigin: null, weightOrigins: [], lastWeightReadAt: null, weightPending: [], weightRejected: [], sleepOn: false, sleepOrigin: null, sleepOrigins: [], lastSleepReadAt: null });
    expect(Storage.getItemSync(HC_STATE_KEY)).toBeNull();
    await accountBSignsIn(guard);
    expect(db.select().from(sleepNights).all()).toEqual([]); // sleep nights go with every wipe (Security on P7)
    expect(db.select().from(bodyMeasurements).all()).toEqual([]); // body measurements too (P10)
    await bStaysNotConnectedUntilConnecting();
  });

  it('(b) the same when A deletes the account instead', async () => {
    const guard = createAccountGuard(db);
    await accountAConnectsAndSyncs(guard);
    db.insert(sleepNights).values(NIGHT).run(); // synced already: nothing pending
    db.insert(bodyMeasurements).values(BODY).run(); // P10, synced already
    expect(await deleteAccount(db, 'a-password')).toBe('deleted');
    expect(db.select().from(sleepNights).all()).toEqual([]); // sleep nights go with every wipe (Security on P7)
    expect(db.select().from(bodyMeasurements).all()).toEqual([]); // body measurements too (P10)
    expect(Storage.getItemSync(HC_STATE_KEY)).toBeNull();
    expect(readHealthState().connectedAt).toBeNull();
    await accountBSignsIn(guard);
    await bStaysNotConnectedUntilConnecting();
  });

  it('(b2) account delete removes the gym sessions this phone wrote to Health Connect first, then clears the list (gym.md)', async () => {
    const guard = createAccountGuard(db);
    await accountAConnectsAndSyncs(guard);
    const GS = 'c0000000-0000-4000-8000-000000000001';
    setGymWriteOn(true);
    markMineToWrite(GS, '2099-01-01T00:00:00.000Z');
    setMineEntry(GS, { v: 5, src: '2026-11-28T12:00:00.000Z' });
    const seen: { ids: string[]; mineAtCall: string[] }[] = [];
    setHcForTests({
      hcStatus: async () => 'available',
      hasStepsPermission: async () => true,
      deleteGymRecords: async (ids) => {
        seen.push({ ids: [...ids], mineAtCall: Object.keys(readGymWriteState().mine) });
      },
    });
    expect(await deleteAccount(db, 'a-password')).toBe('deleted');
    // Deleted while the list was still there, then the wipe emptied it
    expect(seen).toEqual([{ ids: [GS], mineAtCall: [GS] }]);
    expect(readGymWriteState()).toEqual({ on: false, onSince: null, mine: {} });
    expect(Storage.getItemSync(GYM_WRITE_KEY)).toBeNull();
  });

  it('(a2) sign-out clears "Save gym sessions" and its list; B never writes or deletes A\'s records', async () => {
    const guard = createAccountGuard(db);
    await accountAConnectsAndSyncs(guard);
    setGymWriteOn(true);
    markMineToWrite('c0000000-0000-4000-8000-000000000002', '2099-01-01T00:00:00.000Z');
    await signOut();
    expect(readGymWriteState()).toEqual({ on: false, onSince: null, mine: {} });
    expect(Storage.getItemSync(GYM_WRITE_KEY)).toBeNull();
  });

  it('(c) a server switch clears the Health Connect state', async () => {
    const guard = createAccountGuard(db);
    await accountAConnectsAndSyncs(guard);
    db.insert(sleepNights).values(NIGHT).run(); // synced already: nothing pending
    db.insert(bodyMeasurements).values(BODY).run(); // P10, synced already
    wipeLocal(db);
    expect(db.select().from(sleepNights).all()).toEqual([]); // sleep nights go with every wipe (Security on P7)
    expect(db.select().from(bodyMeasurements).all()).toEqual([]); // body measurements too (P10)
    expect(Storage.getItemSync(HC_STATE_KEY)).toBeNull();
    expect(readHealthState()).toEqual({ connectedAt: null, lastSyncAt: null, priorityHintSeen: false, userId: null, written: {}, weightOn: false, weightToken: null, weightOrigin: null, weightOrigins: [], lastWeightReadAt: null, weightPending: [], weightRejected: [], sleepOn: false, sleepOrigin: null, sleepOrigins: [], lastSleepReadAt: null });
    expect(db.select().from(dailySteps).all()).toEqual([]);
  });

  it("(d) a connection carrying another account's id is not connected: readSteps does nothing", async () => {
    Storage.setItemSync(USER_ID_KEY, 'userB');
    useSession.setState({ role: 'Member', expired: false });
    setHealthState({ connectedAt: '2026-11-20T09:00:00.000Z', lastSyncAt: null, userId: 'userA' });
    expect(activeConnectedAt()).toBeNull();
    expect(readStepsBeforeSync(db)).toBeNull();
    expect(await readSteps(db, { now: new Date(NOW), tz: 'UTC' })).toEqual({ daysWritten: 0 });
    expect(hcCalls).toEqual([]);
    expect(listOps(db)).toEqual([]);
    // A connection with no account id (an older build's) is not trusted either
    setHealthState({ userId: null });
    expect(activeConnectedAt()).toBeNull();
    expect(await readSteps(db, { now: new Date(NOW), tz: 'UTC' })).toEqual({ daysWritten: 0 });
  });

  it('no signed-in member: nothing is read even for the connected account', async () => {
    Storage.setItemSync(USER_ID_KEY, 'userA');
    setHealthState({ connectedAt: '2026-11-20T09:00:00.000Z', userId: 'userA' });
    for (const role of [null, 'Pending'] as const) {
      useSession.setState({ role, expired: false });
      expect(readStepsBeforeSync(db)).toBeNull();
      expect(await readSteps(db, { now: new Date(NOW), tz: 'UTC' })).toEqual({ daysWritten: 0 });
    }
    expect(hcCalls).toEqual([]);
  });

  it("(e) A's daily_steps rows are gone once B signs in, before any read or sync can run", async () => {
    const guard = createAccountGuard(db);
    await accountAConnectsAndSyncs(guard);
    // A plain sign-out keeps the rows for A (like every entity) …
    await signOut();
    expect(db.select().from(dailySteps).where(isNull(dailySteps.deletedAt)).all()).toHaveLength(2);
    // … and the guard wipes them when B signs in, before B's role (and so any sync) exists
    server.user = 'user-2';
    expect(await guard.check('userB')).toEqual({ ok: true });
    expect(useSession.getState().role).toBeNull();
    expect(db.select().from(dailySteps).all()).toEqual([]);
  });
});
