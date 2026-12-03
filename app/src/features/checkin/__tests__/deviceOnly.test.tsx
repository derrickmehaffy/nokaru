/**
 * L5 (PR 17): Health and check-in state that stays on the device. Plan's "Device-only versus
 * synced state" table:
 * - the Health Connect state (connectedAt, lastSyncAt, priorityHintSeen) never reaches the server;
 * - raw Health Connect records never reach the server, only the daily-steps totals;
 * - sign-out clears the Health Connect state and leaves no check-in "Later" state behind, and the
 *   Health Connect permission (a system setting) is never touched. PM ruling (FU3, deviating from
 *   L5): sign-out KEEPS the pending profile patch, like the outbox;
 * - wipeTables empties daily_steps and check_ins.
 *
 * Fake server for sync, the real account guard and sign-out; Health Connect faked through
 * setHcForTests and the native module mocked so a permission revoke would be seen. Fictional data.
 */
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { dateOfTrackingDay, type Profile } from '@nokaru/shared';
import { sql } from 'drizzle-orm';

import { AUTH_TOKEN_KEY } from '@/api/client';
import { createAccountGuard, USER_ID_KEY } from '@/auth/accountGuard';
import { clearAccountDeviceState } from '@/auth/accountDeviceState';
import { signOut } from '@/auth/client';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { wipeTables } from '@/data/localTables';
import { mealEntries, weightEntries } from '@/data/schema';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { CheckInSheet } from '@/features/checkin/CheckInSheet';
import { completeCheckIn } from '@/features/checkin/data';
import { resetCheckInWeekCache } from '@/features/checkin/model';
import { checkIns } from '@/features/checkin/schema';
import { canTryAutoSteps, clearStepsAutoMarks, markAutoSteps, resetStepsTries, STEPS_AUTO_KEY } from '@/features/checkin/stepsTarget';
import { connectSteps } from '@/features/health/connect';
import { saveDaySteps } from '@/features/health/data';
import { setHcForTests } from '@/features/health/hc';
import { HC_STATE_KEY, readHealthState, resetHealthStateForTests, setHealthState } from '@/features/health/healthState';
import { readStepsBeforeSync } from '@/features/health/readSteps';
import { dailySteps } from '@/features/health/schema';
import { setDbChangeSource } from '@/data/live';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { clearProfilePatch, PROFILE_PATCH_KEY, queueProfilePatch } from '@/state/profilePatch';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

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

// The native module: nothing in the app may revoke or change the Health Connect permission
jest.mock('react-native-health-connect', () => ({
  initialize: jest.fn(async () => true),
  getSdkStatus: jest.fn(async () => 3),
  SdkAvailabilityStatus: { SDK_AVAILABLE: 3, SDK_UNAVAILABLE: 1, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2 },
  getGrantedPermissions: jest.fn(async () => [{ accessType: 'read', recordType: 'Steps' }]),
  requestPermission: jest.fn(async () => [{ accessType: 'read', recordType: 'Steps' }]),
  revokeAllPermissions: jest.fn(async () => undefined),
  openHealthConnectSettings: jest.fn(),
  aggregateGroupByPeriod: jest.fn(async () => []),
}));
const nativeHc = jest.requireMock<Record<string, jest.Mock>>('react-native-health-connect');

const NOW = Date.parse('2026-11-28T20:00:00.000Z');
let db: Db;
let server: FakeServer;
const fetchMock = jest.fn(async () => new Response(null, { status: 204 }));

/** Raw records as a Health Connect read could carry them: ids, origins, devices, times. */
const RAW = [
  { localDate: '2026-11-27', steps: 6120, metadata: { id: 'hc-record-1', dataOrigin: 'com.sec.android.app.shealth', device: { model: 'Watch' } }, startTime: '2026-11-27T00:00' },
  { localDate: '2026-11-28', steps: 4812, metadata: { id: 'hc-record-2', dataOrigin: 'com.sec.android.app.shealth', device: { model: 'Phone' } }, startTime: '2026-11-28T00:00' },
];

async function signedInAndConnected() {
  const guard = createAccountGuard(db);
  expect(await guard.check('userA')).toEqual({ ok: true });
  useSession.setState({ role: 'Member', expired: false });
  secure.__store.set(AUTH_TOKEN_KEY, 'tok_account_a_xxxxxxxxxxxxxxxx');
  expect(await connectSteps()).toBe('granted');
  setHealthState({ priorityHintSeen: true });
}
const everythingSent = () => JSON.stringify(server.requests);

beforeEach(() => {
  setClock(() => NOW);
  resetSyncRuntime();
  clearStepsAutoMarks();
  db = createMemoryDb();
  server = createFakeServer();
  secure.__store.clear();
  for (const k of [HC_STATE_KEY, USER_ID_KEY]) Storage.removeItemSync(k);
  resetHealthStateForTests();
  clearProfilePatch();
  useSession.setState({ role: null, expired: false });
  useNetwork.setState({ online: true });
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
  for (const f of Object.values(nativeHc)) if (typeof f === 'function' && 'mockClear' in f) f.mockClear();
  setHcForTests({
    hcStatus: async () => 'available',
    hasStepsPermission: async () => true,
    requestStepsPermission: async () => true,
    stepsByLocalDay: async () => RAW as never,
  });
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
});

describe('Health Connect state stays on the device', () => {
  it('HC state (connectedAt, lastSyncAt, priorityHintSeen) never reaches the server', async () => {
    await signedInAndConnected();
    await readStepsBeforeSync(db);
    await syncAll(db, server.api);
    const hc = readHealthState();
    expect(hc.connectedAt).not.toBeNull();
    expect(hc.lastSyncAt).not.toBeNull();
    expect(server.liveRows('daily-steps')).toHaveLength(2);
    const sent = everythingSent();
    for (const field of ['connectedAt', 'lastSyncAt', 'priorityHintSeen', HC_STATE_KEY]) expect(sent).not.toContain(field);
    expect(sent).not.toContain(hc.connectedAt!);
    expect(sent).not.toContain(hc.lastSyncAt!);
  });

  it('raw HC records never reach the server: only daily-steps totals do', async () => {
    await signedInAndConnected();
    await readStepsBeforeSync(db);
    await syncAll(db, server.api);
    const writes = server.requests.filter((r) => r.method !== 'GET');
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) {
      expect(w.path).toMatch(/^\/api\/daily-steps/);
      const data = (w.body as { data: Record<string, unknown> }).data;
      expect(Object.keys(data).sort()).toEqual(expect.arrayContaining(['localDate', 'source', 'steps']));
      for (const k of Object.keys(data)) expect(['clientId', 'localDate', 'steps', 'source', 'timeZone']).toContain(k);
    }
    const sent = everythingSent();
    for (const raw of ['hc-record-1', 'hc-record-2', 'com.sec.android.app.shealth', 'Watch', 'startTime', 'metadata']) expect(sent).not.toContain(raw);
    expect(server.liveRows('daily-steps').map((r) => r.steps).sort()).toEqual([4812, 6120]);
  });
});

describe('sign-out', () => {
  it('clears the HC state, keeps the pending profile patch (PM ruling) and never touches the HC permission', async () => {
    await signedInAndConnected();
    queueProfilePatch({ stepsTarget: 7000 });
    await signOut();
    expect(Storage.getItemSync(HC_STATE_KEY)).toBeNull();
    expect(readHealthState()).toEqual({ connectedAt: null, lastSyncAt: null, priorityHintSeen: false, userId: null, written: {}, weightOn: false, weightToken: null, weightOrigin: null, weightOrigins: [], lastWeightReadAt: null, weightPending: [], weightRejected: [], sleepOn: false, sleepOrigin: null, sleepOrigins: [], lastSleepReadAt: null });
    // PM ruling (FU3, deviating from plan L5): the pending patch is kept, like the outbox
    expect(JSON.parse(Storage.getItemSync(PROFILE_PATCH_KEY)!).patch).toEqual({ stepsTarget: 7000 });
    // The permission is a system setting: only the user changes it, in Health Connect
    expect(nativeHc.revokeAllPermissions).not.toHaveBeenCalled();
    expect(nativeHc.requestPermission).not.toHaveBeenCalled();
  });

  it('the check-in "Later" leaves nothing to clear: no kv key and no row, so nothing outlives sign-out', async () => {
    const START = '2026-11-02';
    const profile: Profile = {
      documentId: 'prof1',
      updatedAt: '2026-11-02T12:00:00.000Z',
      heightCm: 191,
      birthDate: '1968-11-23',
      formulaBasis: 'average',
      activityLevel: 'sedentary',
      startWeightKg: 88,
      goalWeightKg: 70,
      startDate: START,
      calorieTarget: null,
      proteinTargetG: null,
      stepsTarget: null,
      units: 'metric',
      timezone: 'UTC',
      theme: 'dark',
      favoriteRecipes: [],
    };
    for (let n = 1; n <= 28; n++) {
      const d = dateOfTrackingDay(START, n);
      db.insert(weightEntries).values({ clientId: `w${n}`, updatedAt: '2026-11-30T12:00:00.000Z', measuredAt: `${d}T07:00:00.000Z`, localDate: d, weightKg: 100 - n * 0.02, source: 'manual' }).run();
      db.insert(mealEntries).values({ clientId: `m${n}`, updatedAt: '2026-11-30T12:00:00.000Z', eatenAt: `${d}T12:00:00.000Z`, localDate: d, slot: 'lunch', description: 'a sample meal', calories: 1800, proteinG: 100, source: 'manual' }).run();
    }
    setClock(() => new Date(2026, 10, 30, 12).getTime());
    setDbChangeSource(memoryChangeSource(db));
    resetCheckInWeekCache();
    useProfile.setState({ profile });
    const kvWrites = jest.spyOn(Storage, 'setItemSync');
    const onClose = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <CheckInSheet db={db} onClose={onClose} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    await fireEvent.press(await screen.findByRole('button', { name: 'Later' }));
    expect(onClose).toHaveBeenCalled();
    expect(kvWrites).not.toHaveBeenCalled();
    expect(db.select().from(checkIns).all()).toEqual([]);
    kvWrites.mockRestore();
    screen.unmount();
    useProfile.setState({ profile: null });
    // No feed after this test (the default one needs the native module)
    setDbChangeSource(() => () => undefined);
  });

  it("an account wipe forgets the week's automatic steps change marker (it was the old account's)", () => {
    expect(canTryAutoSteps('2026-11-30')).toBe(true);
    markAutoSteps('2026-11-30');
    expect(canTryAutoSteps('2026-11-30')).toBe(false);
    // A restart keeps the marker (device kv)…
    resetStepsTries();
    expect(canTryAutoSteps('2026-11-30')).toBe(false);
    expect(Storage.getItemSync(STEPS_AUTO_KEY)).not.toBeNull();
    // …an account wipe does not
    clearAccountDeviceState();
    expect(canTryAutoSteps('2026-11-30')).toBe(true);
    expect(Storage.getItemSync(STEPS_AUTO_KEY)).toBeNull();
  });
});

describe('wipeTables', () => {
  it('empties daily_steps and check_ins', () => {
    saveDaySteps(db, { localDate: '2026-11-27', steps: 6120, source: 'health_connect' });
    completeCheckIn(db, { weekOf: '2026-11-23', weekNo: 3 });
    const count = (t: string) => (db.get(sql.raw(`select count(*) as n from "${t}"`)) as { n: number }).n;
    expect(count('daily_steps')).toBe(1);
    expect(count('check_ins')).toBe(1);
    wipeTables(db, { includeOutbox: false });
    expect(db.select().from(dailySteps).all()).toEqual([]);
    expect(db.select().from(checkIns).all()).toEqual([]);
    wipeTables(db, { includeOutbox: true });
    expect(count('outbox')).toBe(0);
  });
});
