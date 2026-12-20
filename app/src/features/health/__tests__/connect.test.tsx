/**
 * L2 (PR 13): connecting Health Connect (Settings › Connections › Health Connect), the device-only
 * connection state, the Samsung Health priority ask, the revoked state and Sync now.
 *
 * Health Connect itself is faked through setHcForTests. Fictional data only.
 */
import * as SecureStore from 'expo-secure-store';
import { Stack } from 'expo-router';
import { Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { readFileSync } from 'fs';
import { join } from 'path';

import HealthRoute from '@/app/settings/health';
import SettingsIndex from '@/app/settings/index';
import { AUTH_TOKEN_KEY } from '@/api/client';
import { USER_ID_KEY } from '@/auth/accountGuard';
import { now, setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import * as syncModule from '@/data/sync';
import { deviceTimeZone } from '@/setup/profile';
import { useSession } from '@/state/session';
import { useSettings } from '@/state/settings';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { healthCopy } from '../copy';
import { saveDaySteps } from '../data';
import { setHcForTests, zonedMidnightIso, type HcStatus } from '../hc';
import { HC_STATE_KEY, readHealthState, resetHealthStateForTests, setHealthState } from '../healthState';
import { RECOVERY_KEY, readRecoveryState, resetRecoveryStateForTests, setRecoveryState } from '../recovery/store';
import { dailySteps } from '../schema';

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

let mockDb: Db;
jest.mock('@/data/DbProvider', () => ({
  useDb: () => mockDb,
  useOptionalDb: () => mockDb,
}));
jest.mock('expo-sqlite', () => ({
  addDatabaseChangeListener: () => ({ remove: () => undefined }),
}));

const NOW = Date.parse('2026-11-28T22:30:00.000Z');
const fetchMock = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  const path = new URL(typeof input === 'string' ? input : input.toString()).pathname;
  if (path === '/api/me') {
    return new Response(JSON.stringify({ user: { documentId: 'sam1', name: 'Sam Example', email: 'sam@example.com' }, role: 'Member', profile: null }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response('{}', { status: 404 });
});

/** A fake Health Connect: status, permission and the calls it got. */
function fakeHc(over: { status?: HcStatus; granted?: boolean; grant?: boolean } = {}) {
  const hc = {
    status: over.status ?? ('available' as HcStatus),
    granted: over.granted ?? false,
    calls: [] as string[],
  };
  setHcForTests({
    hcStatus: async () => {
      hc.calls.push('hcStatus');
      return hc.status;
    },
    hasStepsPermission: async () => hc.status === 'available' && hc.granted,
    requestStepsPermission: async () => {
      hc.calls.push('requestStepsPermission');
      if (over.grant ?? true) hc.granted = true;
      return hc.granted;
    },
    openHcSettings: async () => {
      hc.calls.push('openHcSettings');
    },
    stepsByLocalDay: async () => {
      hc.calls.push('stepsByLocalDay');
      return [];
    },
  });
  return hc;
}

function Root() {
  return (
    <ThemeProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeProvider>
  );
}
const routes = {
  _layout: Root,
  'settings/index': SettingsIndex,
  'settings/health': HealthRoute,
  login: () => <Text>Login screen</Text>,
};

beforeEach(() => {
  setClock(() => NOW);
  mockDb = createDb('memory');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, 'tok_abcdefghijklmnopqrstuvwxyz');
  Storage.removeItemSync(HC_STATE_KEY);
  // Signed in: the connection is stored as this account's (connection.ts)
  Storage.setItemSync(USER_ID_KEY, 'sam1');
  resetHealthStateForTests();
  useSession.setState({ role: 'Member', expired: false });
  useSettings.setState({ themePreference: 'dark' });
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
  jest.restoreAllMocks();
});

describe('connect Health Connect', () => {
  it('Connect checks hcStatus; unavailable shows the Play Store hint and manual entry still works', async () => {
    const hc = fakeHc({ status: 'unavailable' });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    expect(await screen.findByText("Health Connect isn't on this phone yet. Get it from the Play Store to bring in your steps.")).toBeOnTheScreen();
    expect(hc.calls).toContain('hcStatus');
    expect(screen.getByRole('button', { name: 'Open Play Store' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Connect Health Connect' })).toBeNull();
    expect(hc.calls).not.toContain('requestStepsPermission');
    // Steps typed in by hand are still a valid day
    expect(saveDaySteps(mockDb, { localDate: '2026-11-28', steps: 3000, source: 'manual' }).source).toBe('manual');
  });

  it('the Connect screen says where steps go: the Nokaru account, never sold, never to Google or Samsung', async () => {
    fakeHc();
    await renderRouter(routes, { initialUrl: '/settings/health' });
    expect(
      await screen.findByText("Steps are saved to your Nokaru account. They're never sold or used for ads, and never sent to Google or Samsung."),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/your own server only/)).toBeNull();
    // HC research #293: granting step access may turn on the phone's own step counting
    expect(screen.getByTestId('health-connect-counting')).toHaveTextContent("Allowing this may also turn on your phone's own step counting.");
    // The button label stays (PM)
    expect(screen.getByRole('button', { name: 'Connect Health Connect' })).toBeOnTheScreen();
  });

  it('the deck strings are in place, and no filled key is still marked "PM copy needed"', () => {
    expect(healthCopy).toMatchObject({
      'health.needsUpdate': 'Health Connect needs an update first. Then Nokaru can read your steps.',
      'health.needsUpdate.cta': 'Update Health Connect',
      'health.priority.body':
        "In Health Connect, open the app priority for Steps and move Samsung Health to the top. Then steps from your phone and watch aren't counted twice.",
      'health.revoked.short': 'Permission off',
      'health.connect.body': "Samsung Health already counts them. Health Connect lets this app read them, so you don't type anything.",
    });
    // The app's copy uses straight apostrophes, as the deck does
    for (const text of Object.values(healthCopy)) expect(text).not.toMatch(/[\u2018\u2019]/);
    const source = readFileSync(join(__dirname, '..', 'copy.ts'), 'utf8');
    expect(source).not.toMatch(/PM copy needed/);
  });

  it('granting READ_STEPS stores connectedAt on the device only', async () => {
    const hc = fakeHc();
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Connect Health Connect' }));
    await waitFor(() => expect(readHealthState().connectedAt).toBe(new Date(NOW).toISOString()));
    expect(hc.calls).toContain('requestStepsPermission');
    expect(JSON.parse(Storage.getItemSync(HC_STATE_KEY)!)).toMatchObject({ connectedAt: new Date(NOW).toISOString() });
    // Device only: no outbox op, and no write to the server (the sync after connecting only reads)
    expect(listOps(mockDb)).toEqual([]);
    const sent = fetchMock.mock.calls as unknown as [RequestInfo | URL, RequestInit | undefined][];
    expect(sent.filter(([, init]) => (init?.method ?? 'GET').toUpperCase() !== 'GET')).toEqual([]);
    expect(sent.some(([, init]) => String(init?.body ?? '').includes('connectedAt'))).toBe(false);
  });

  it('a refused permission stores nothing and says so calmly', async () => {
    fakeHc({ grant: false });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Connect Health Connect' }));
    expect(await screen.findByText("Nokaru can't read your steps yet. You can connect any time in Settings › Health Connect.")).toBeOnTheScreen();
    expect(readHealthState().connectedAt).toBeNull();
  });

  it("the connect screen asks to put Samsung Health first in Health Connect's app priority, once", async () => {
    const hc = fakeHc();
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Connect Health Connect' }));
    expect(await screen.findByText('Count your steps once')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Open Health Connect' }));
    expect(hc.calls).toContain('openHcSettings');
    await waitFor(() => expect(readHealthState().priorityHintSeen).toBe(true));
    expect(screen.queryByText('Count your steps once')).toBeNull();
    expect(screen.getByText(/^Connected/)).toBeOnTheScreen();
    // Asked once: stored on the device, so a later visit doesn't ask again (the Settings test opens
    // the screen with it stored and finds no ask)
    expect(JSON.parse(Storage.getItemSync(HC_STATE_KEY)!)).toMatchObject({ priorityHintSeen: true, userId: 'sam1' });
  });

  it('revoked permission shows "—", keeps the stored days, and offers Connect', async () => {
    setHealthState({ connectedAt: '2026-11-20T10:00:00.000Z', lastSyncAt: '2026-11-27T10:00:00.000Z', priorityHintSeen: true, userId: 'sam1' });
    saveDaySteps(mockDb, { localDate: '2026-11-27', steps: 6120, source: 'health_connect' });
    const hc = fakeHc({ granted: false });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    expect(await screen.findByText("Steps permission is off, so new steps won't come in. Days already saved stay.")).toBeOnTheScreen();
    expect(screen.getByLabelText('Steps today: not connected')).toBeOnTheScreen();
    expect(mockDb.select().from(dailySteps).all().map((r) => r.steps)).toEqual([6120]);
    await fireEvent.press(screen.getByRole('button', { name: 'Connect Health Connect' }));
    expect(hc.calls).toContain('requestStepsPermission');
    expect(await screen.findByText(/^Connected/)).toBeOnTheScreen();
  });

  it('Settings shows "Connected · synced 2:14 PM" and Sync now', async () => {
    // 2:14 PM on the device's own clock, whatever zone the suite runs in
    const synced = new Date(Date.parse(zonedMidnightIso('2026-11-28', deviceTimeZone())) + (14 * 60 + 14) * 60_000).toISOString();
    setHealthState({ connectedAt: '2026-11-20T10:00:00.000Z', lastSyncAt: synced, priorityHintSeen: true, userId: 'sam1' });
    const hc = fakeHc({ granted: true });
    const syncAll = jest.spyOn(syncModule, 'syncAll').mockResolvedValue(undefined as never);
    await renderRouter(routes, { initialUrl: '/settings' });
    expect(await screen.findByRole('button', { name: 'Health Connect, Connected · synced 2:14 PM' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Connections, Coming soon' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Health Connect, Connected · synced 2:14 PM' }));
    expect(await screen.findByText('Connected · synced 2:14 PM')).toBeOnTheScreen();
    expect(screen.queryByText('Count your steps once')).toBeNull();
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Sync now' }));
    });
    await waitFor(() => expect(syncAll).toHaveBeenCalled());
    // Sync now reads Health Connect first
    expect(hc.calls).toContain('stepsByLocalDay');
  });

  it('Skip for now leaves everything working', async () => {
    const hc = fakeHc();
    await renderRouter(routes, { initialUrl: '/settings' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Health Connect, Not connected' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Skip for now. You can type entries yourself.' }));
    expect(await screen.findByRole('button', { name: 'Health Connect, Not connected' })).toBeOnTheScreen();
    expect(hc.calls).not.toContain('requestStepsPermission');
    expect(readHealthState()).toEqual({ connectedAt: null, lastSyncAt: null, priorityHintSeen: false, userId: null, written: {}, weightOn: false, weightToken: null, weightOrigin: null, weightOrigins: [], lastWeightReadAt: null, weightPending: [], weightRejected: [], sleepOn: false, sleepOrigin: null, sleepOrigins: [], lastSleepReadAt: null });
    expect(listOps(mockDb)).toEqual([]);
  });
});

describe('Weight from your scale (P3)', () => {
  const weightFake = (grant: boolean) => {
    const asked: string[] = [];
    setHcForTests({
      hcStatus: async () => 'available',
      hasStepsPermission: async () => true,
      stepsByLocalDay: async () => [],
      hasWeightPermission: async () => grant,
      requestWeightPermission: async () => {
        asked.push('weight');
        return grant;
      },
      weightChanges: async () => ({ upserts: [], deletions: [], nextToken: 't0', expired: false, hasMore: false }),
      weightRecords: async () => [{ id: 'a', origin: 'com.withings.wiscale2', time: '2026-11-28T15:00:00.000Z', offsetSeconds: 0, kg: 65.5, automatic: true }],
      openHcSettings: async () => {
        asked.push('settings');
      },
    });
    return asked;
  };
  const connected = () => setHealthState({ connectedAt: '2026-11-28T10:00:00.000Z', userId: 'sam1', lastSyncAt: '2026-11-28T10:00:00.000Z' });

  it('off until turned on; on asks for weight read there and then, reads, and names the app', async () => {
    connected();
    const asked = weightFake(true);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    const sw = await screen.findByRole('switch', { name: 'Weight from your scale' });
    expect(sw.props.accessibilityState).toMatchObject({ checked: false });
    expect(asked).toEqual([]); // never asked at connect time or on opening the screen
    await fireEvent.press(sw);
    await waitFor(() => expect(readHealthState().weightOn).toBe(true));
    expect(asked).toEqual(['weight']);
    expect(await screen.findByText('Weight from: Withings')).toBeOnTheScreen();
  });

  it('denied: stays off, says so, offers Health Connect’s settings; no re-ask loop', async () => {
    connected();
    const asked = weightFake(false);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByRole('switch', { name: 'Weight from your scale' }));
    expect(await screen.findByText(healthCopy['health.weight.denied'])).toBeOnTheScreen();
    expect(readHealthState().weightOn).toBe(false);
    expect(asked).toEqual(['weight']);
  });

  it('Weight from: the app picked is shown, and can be changed among those seen (PR 2)', async () => {
    connected();
    setHealthState({ weightOn: true, weightOrigin: 'com.withings.wiscale2', weightOrigins: ['com.samsung.android.app.health', 'com.withings.wiscale2'], weightToken: 't0' });
    weightFake(true);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByText('Weight from: Withings'));
    expect(screen.getByRole('radio', { name: 'Withings' }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole('radio', { name: 'Samsung Health' }));
    await waitFor(() => expect(readHealthState().weightOrigin).toBe('com.samsung.android.app.health'));
    expect(screen.queryByRole('radio', { name: 'Withings' })).toBeNull();
  });

  it('access revoked in Health Connect since: the switch turns off, says why with Manage, never prompts (QA 2 on #426; the PM)', async () => {
    connected();
    setHealthState({ weightOn: true, weightOrigin: 'com.withings.wiscale2' });
    const asked = weightFake(false);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await screen.findByTestId('health-weight-revoked');
    expect(screen.getByText(healthCopy['health.weight.revoked'])).toBeOnTheScreen();
    expect(screen.getAllByText(healthCopy['health.manage']).length).toBeGreaterThan(0);
    await waitFor(() => expect(readHealthState().weightOn).toBe(false));
    expect(screen.getByRole('switch', { name: 'Weight from your scale' }).props.accessibilityState).toMatchObject({ checked: false });
    expect(readHealthState().weightOrigin).toBe('com.withings.wiscale2'); // kept for when it's back on
    expect(asked).toEqual([]);
  });

  it('turning it off stops reading; nothing is asked', async () => {
    connected();
    setHealthState({ weightOn: true, weightOrigin: 'com.withings.wiscale2' });
    const asked = weightFake(true);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByRole('switch', { name: 'Weight from your scale' }));
    expect(readHealthState().weightOn).toBe(false);
    expect(asked).toEqual([]);
  });
});

describe('Sleep from your watch (P7)', () => {
  const sleepFake = (grant: boolean) => {
    const asked: string[] = [];
    setHcForTests({
      hcStatus: async () => 'available',
      hasStepsPermission: async () => true,
      stepsByLocalDay: async () => [],
      hasWeightPermission: async () => false,
      hasSleepPermission: async () => grant,
      requestSleepPermission: async () => {
        asked.push('sleep');
        return grant;
      },
      sleepSessions: async () => [],
      sleepAggregateOrigins: async () => [],
      openHcSettings: async () => {
        asked.push('settings');
      },
    });
    return asked;
  };
  const connected = () => setHealthState({ connectedAt: '2026-11-28T10:00:00.000Z', userId: 'sam1', lastSyncAt: '2026-11-28T10:00:00.000Z' });
  beforeEach(() => useAppConfig.setState({ sleepNights: true }));
  afterEach(() => resetAppConfig());

  it('hidden while the server does not announce sleepNights', async () => {
    useAppConfig.setState({ sleepNights: false });
    connected();
    sleepFake(true);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await screen.findByRole('switch', { name: 'Weight from your scale' });
    expect(screen.queryByTestId('health-sleep')).toBeNull();
  });

  it('off until turned on; on asks for sleep read there and then; Health Connect chooses the app until one is pinned', async () => {
    connected();
    const asked = sleepFake(true);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    const sw = await screen.findByRole('switch', { name: 'Sleep from your watch' });
    expect(sw.props.accessibilityState).toMatchObject({ checked: false });
    expect(asked).toEqual([]); // never asked at connect time or on opening the screen
    await fireEvent.press(sw);
    await waitFor(() => expect(readHealthState().sleepOn).toBe(true));
    expect(asked).toEqual(['sleep']);
    expect(await screen.findByText("Sleep from: Health Connect's choice")).toBeOnTheScreen();
  });

  it('denied: stays off, says so, offers Health Connect’s settings; no re-ask loop', async () => {
    connected();
    const asked = sleepFake(false);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByRole('switch', { name: 'Sleep from your watch' }));
    expect(await screen.findByText(healthCopy['health.sleep.denied'])).toBeOnTheScreen();
    expect(readHealthState().sleepOn).toBe(false);
    expect(asked).toEqual(['sleep']);
  });

  it('Sleep from: pin an app seen, or give the choice back to Health Connect; a pick re-reads', async () => {
    connected();
    setHealthState({ sleepOn: true, sleepOrigins: ['com.ouraring.oura', 'com.samsung.android.app.health'], lastSleepReadAt: '2026-11-28T10:00:00.000Z' });
    sleepFake(true);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByText("Sleep from: Health Connect's choice"));
    expect(screen.getByRole('radio', { name: "Health Connect's choice" }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole('radio', { name: 'Oura' }));
    await waitFor(() => expect(readHealthState().sleepOrigin).toBe('com.ouraring.oura'));
    expect(await screen.findByText('Sleep from: Oura')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Sleep from: Oura'));
    await fireEvent.press(screen.getByRole('radio', { name: "Health Connect's choice" }));
    await waitFor(() => expect(readHealthState().sleepOrigin).toBeNull());
  });

  it('access revoked in Health Connect since: the switch turns off, says why with Manage, never prompts', async () => {
    connected();
    setHealthState({ sleepOn: true, sleepOrigin: 'com.ouraring.oura' });
    const asked = sleepFake(false);
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await screen.findByTestId('health-sleep-revoked');
    expect(screen.getByText(healthCopy['health.sleep.revoked'])).toBeOnTheScreen();
    await waitFor(() => expect(readHealthState().sleepOn).toBe(false));
    expect(readHealthState().sleepOrigin).toBe('com.ouraring.oura'); // kept for when it's back on
    expect(asked).toEqual([]);
  });

  it('no score, colour word or "debt" in the sleep copy (Brief 2 §7)', () => {
    const sleepCopy = Object.entries(healthCopy).filter(([k]) => k.startsWith('health.sleep.')).map(([, v]) => v.toLowerCase());
    expect(sleepCopy.length).toBeGreaterThan(0);
    for (const v of sleepCopy) expect(v).not.toMatch(/score|debt|deprivation|insomnia|apnea|good|bad|poor|red|green/);
  });
});

describe('Recovery hint (P11)', () => {
  const recoveryFake = (grant: { restingHr: boolean; hrv: boolean }, now = grant) => {
    const asked: string[] = [];
    setHcForTests({
      hcStatus: async () => 'available',
      hasStepsPermission: async () => true,
      stepsByLocalDay: async () => [],
      hasWeightPermission: async () => false,
      hasSleepPermission: async () => false,
      recoveryPermissions: async () => now,
      requestRecoveryPermissions: async () => {
        asked.push('recovery');
        return grant;
      },
      restingHrReadings: async () => [],
      hrvReadings: async () => [],
      openHcSettings: async () => {
        asked.push('settings');
      },
    });
    return asked;
  };
  const connected = () => setHealthState({ connectedAt: '2026-11-28T10:00:00.000Z', userId: 'sam1', lastSyncAt: '2026-11-28T10:00:00.000Z' });
  beforeEach(() => {
    Storage.removeItemSync(RECOVERY_KEY);
    resetRecoveryStateForTests();
  });

  it('off until turned on; on asks for both reads there and then; a read with nothing says so', async () => {
    connected();
    const asked = recoveryFake({ restingHr: true, hrv: false });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    const sw = await screen.findByRole('switch', { name: 'Recovery hint' });
    expect(sw.props.accessibilityState).toMatchObject({ checked: false });
    expect(asked).toEqual([]); // never at connect time or on opening the screen
    await fireEvent.press(sw);
    await waitFor(() => expect(readRecoveryState().on).toBe(true));
    expect(asked).toEqual(['recovery']);
    // The 35-night read found no resting HR or HRV (as on Samsung Health alone): no week of "learning"
    expect(await screen.findByText(healthCopy['health.recovery.noData'])).toBeOnTheScreen();
  });

  it('turning it back on reads the whole 35 nights again', async () => {
    connected();
    setRecoveryState({ on: false, lastReadAt: '2026-12-01T15:00:00.000Z' });
    recoveryFake({ restingHr: true, hrv: false });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByRole('switch', { name: 'Recovery hint' }));
    await waitFor(() => expect(readRecoveryState().on).toBe(true));
    // Cleared by the switch; a read since may have set it again, never to the old value
    expect(readRecoveryState().lastReadAt).not.toBe('2026-12-01T15:00:00.000Z');
  });

  it('denied: stays off, says so, with a way to Health Connect and no re-ask', async () => {
    connected();
    const asked = recoveryFake({ restingHr: false, hrv: false });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    await fireEvent.press(await screen.findByRole('switch', { name: 'Recovery hint' }));
    expect(await screen.findByTestId('health-recovery-denied')).toBeOnTheScreen();
    expect(readRecoveryState().on).toBe(false);
    expect(asked).toEqual(['recovery']);
  });

  it('access revoked later: turned off and says why, never prompting', async () => {
    connected();
    setRecoveryState({ on: true, granted: true });
    const asked = recoveryFake({ restingHr: false, hrv: false });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    expect(await screen.findByTestId('health-recovery-revoked')).toBeOnTheScreen();
    await waitFor(() => expect(readRecoveryState().on).toBe(false));
    expect(asked).toEqual([]);
  });

  it('a week on with nothing from any app: says so, plainly', async () => {
    connected();
    setRecoveryState({ on: true, granted: true, onSince: '2026-11-01T10:00:00.000Z' });
    recoveryFake({ restingHr: true, hrv: true });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    expect(await screen.findByText(healthCopy['health.recovery.noData'])).toBeOnTheScreen();
  });

  it('a read that found nothing in 35 nights says so at once, with Samsung Health as an example', async () => {
    connected();
    setRecoveryState({ on: true, granted: true, onSince: new Date(now()).toISOString(), lastReadAt: new Date(now()).toISOString(), nights: [] });
    recoveryFake({ restingHr: true, hrv: true });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    expect(await screen.findByText(healthCopy['health.recovery.noData'])).toBeOnTheScreen();
    expect(healthCopy['health.recovery.noData']).toMatch(/Samsung Health, for one/);
  });

  it('not read yet: still learning, not "no data"', async () => {
    connected();
    setRecoveryState({ on: true, granted: true, onSince: new Date(now()).toISOString(), lastReadAt: null, nights: [] });
    recoveryFake({ restingHr: true, hrv: true });
    await renderRouter(routes, { initialUrl: '/settings/health' });
    expect(await screen.findByText('Learning your usual: 0 of 14 nights.')).toBeOnTheScreen();
  });
});
