import * as SecureStore from 'expo-secure-store';
import { router, Stack } from 'expo-router';
import { BackHandler, StyleSheet, Text } from 'react-native';
import { render } from '@testing-library/react-native';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Storage from 'expo-sqlite/kv-store';
import { sql } from 'drizzle-orm';

import About from '@/app/settings/about';
import Developer from '@/app/settings/developer';
import SettingsIndex from '@/app/settings/index';
import SettingsTargets from '@/app/settings/targets';
import SettingsGym from '@/app/settings/gym';
import SettingsAppearance from '@/app/settings/appearance';
import SettingsCheckIn from '@/app/settings/checkin';
import SettingsAccount from '@/app/settings/account';
import SettingsReminders from '@/app/settings/reminders';
import SettingsFood from '@/app/settings/food';
import Licences from '@/app/settings/licences';
import { AUTH_TOKEN_KEY } from '@/api/client';
import { START_SEEDED_KEY, USER_ID_KEY } from '@/auth/accountGuard';
import { redirectFor } from '@/auth/gate';
import { ME_CACHE_KEY, useAuth } from '@/auth/state';
import { createDb, type Db } from '@/data/db';
import * as syncModule from '@/data/sync';
import { dayOffs, mealEntries, outbox, savedMeals, syncState, weightEntries } from '@/data/schema';
import { AppearancePicker } from '@/features/settings/SettingsHome';
import {
  checkServerUrl,
  PROFILE_CACHE_KEY,
  switchServer,
  testConnection,
} from '@/features/settings/serverSwitch';
import { DevServerFrame } from '@/features/settings/ui';
import { buildCommit } from '@/features/settings/appInfo';
import { DEV_OPTIONS_KEY, tapToast, useDevOptions } from '@/state/devOptions';
import { DEFAULT_SERVER_URL, SERVER_URL_KEY, setServerUrl } from '@/state/serverUrl';
import { setProfile, useProfile } from '@/state/profile';
import { clearProfilePatch, PROFILE_PATCH_KEY, queueProfilePatch } from '@/state/profilePatch';
import { useSession } from '@/state/session';
import { useNetwork } from '@/state/network';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { SLEEP_BEDTIME_KEY } from '@/features/checkin/sleepBedtime';
import { PHOTOS_ON_KEY } from '@/features/progress/body/photos/files';
import * as photosData from '@/features/progress/body/photos/data';
import { setReminderPref, timeLabel, useReminderPrefs } from '@/features/reminders/prefs';

import { checkinCopy } from '@/features/checkin/copy';
import { settingsCopy } from '@/features/settings/copy';
import { useSettings } from '@/state/settings';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

// Progress photos (P10 PR B): the sign-out sheet says how many go with it
const mockPhotoNames: string[] = [];
jest.mock('../../../../modules/nokaru-body-camera', () => ({
  __esModule: true,
  default: { photosUri: () => 'file:///nb/body', keep: jest.fn(), remove: jest.fn(), names: () => [...mockPhotoNames], clear: jest.fn(() => (mockPhotoNames.length = 0)) },
  BodyCameraView: null,
}));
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

// One in-memory DB per test, served to the screens instead of the app's expo DB.
let mockDb: Db;
jest.mock('@/data/DbProvider', () => ({
  useDb: () => mockDb,
  useOptionalDb: () => mockDb,
}));

// drizzle's useLiveQuery listens through expo-sqlite; tests fire the change events by hand.
const mockDbListeners = new Set<(e: { tableName: string }) => void>();
jest.mock('expo-sqlite', () => ({
  addDatabaseChangeListener: (l: (e: { tableName: string }) => void) => {
    mockDbListeners.add(l);
    return { remove: () => mockDbListeners.delete(l) };
  },
}));
const tableChanged = (tableName: string) => mockDbListeners.forEach((l) => l({ tableName }));

const mockScheme = { value: 'dark' as 'dark' | 'light' };
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: () => mockScheme.value,
}));

// Fictional sample user only (the repo is public).
const SAM = { documentId: 'sam1', name: 'Sam Example', email: 'sam@example.com' };
const PROFILE = {
  sex: 'average',
  birthDate: '2003-11-23',
  heightCm: 191,
  startWeightKg: 72,
  goalWeightKg: 54,
  activityLevel: 'sedentary',
  timezone: 'UTC',
  calorieTarget: null,
  proteinTargetG: null,
};
const TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz';
const NOW = '2026-11-28T12:00:00.000Z';

const calls: { method: string; url: string; auth: string | null }[] = [];
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = typeof input === 'string' ? input : input.toString();
  const method = (init.method ?? 'GET').toUpperCase();
  calls.push({ method, url, auth: new Headers(init.headers).get('authorization') });
  const path = new URL(url).pathname;
  if (path === '/api/me') return json(200, { user: SAM, role: 'Member', profile: PROFILE });
  if (path === '/api/auth/sign-out') return json(200, { success: true });
  if (path === '/api/health') return json(200, { ok: true, strapiVersion: '5.9.0', serverTime: NOW });
  return json(404, {});
});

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
  // Settings in sections (UX deep dive #8)
  'settings/targets': SettingsTargets,
  'settings/gym': SettingsGym,
  'settings/account': SettingsAccount,
  'settings/about': About,
  'settings/developer': Developer,
  'settings/licences': Licences,
  'settings/profile': () => <Text>Profile screen</Text>,
  'settings/appearance': SettingsAppearance,
  'settings/checkin': SettingsCheckIn,
  'body-photos': () => <Text>Photos screen</Text>,
  login: () => <Text>Login screen</Text>,
};

/** The screen's /api/me fetch has answered (Settings › Targets has no profile card to wait for). */
const settle = async () => {
  await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/me'))).toBe(true));
  await act(async () => undefined);
};

async function openDeveloper() {
  useDevOptions.getState().setUnlocked(true);
  await renderRouter(routes, { initialUrl: '/settings/developer' });
}

function userTables(db: Db): string[] {
  return (
    db.all(
      sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '__drizzle%'`,
    ) as { name: string }[]
  ).map((r) => r.name);
}
const rowCount = (db: Db, table: string) =>
  (db.get(sql.raw(`select count(*) as n from "${table}"`)) as { n: number }).n;

function seedEverything(db: Db) {
  const base = { updatedAt: NOW, deletedAt: null };
  db.insert(mealEntries)
    .values({ ...base, clientId: 'm1', eatenAt: NOW, localDate: '2026-11-28', slot: 'lunch', description: 'Soup', source: 'text' } as never)
    .run();
  db.insert(weightEntries)
    .values({ ...base, clientId: 'w1', measuredAt: NOW, localDate: '2026-11-28', weightKg: 72, source: 'manual' } as never)
    .run();
  db.insert(savedMeals)
    .values({ ...base, clientId: 's1', name: 'Bowl', description: 'Bowl', items: [], calories: 400, proteinG: 30 } as never)
    .run();
  db.insert(dayOffs)
    .values({ ...base, clientId: 'd1', localDate: '2026-11-27', note: null } as never)
    .run();
  db.insert(syncState).values({ entity: 'meal_entries', cursorUpdatedAt: NOW, cursorDocumentId: 'x' }).run();
  // Tables added by other features (gym) must be wiped too.
  db.run(
    sql`insert into workout_sessions (clientId, updatedAt, localDate, startedAt, sequenceNo, planWeek, sets, cardio) values ('g1', ${NOW}, '2026-11-28', ${NOW}, 1, 1, '[]', '[]')`,
  );
  db.run(sql`insert into gyms (clientId, updatedAt, name, equipment) values ('gym1', ${NOW}, 'Northside', '{}')`);
  // A pending gym re-key names this account's gyms: wiped with them.
  db.run(sql`insert into rekey_map (fromClientId, entity, toClientId, createdAt) values ('gym0', 'gyms', 'gym1', ${NOW})`);
  // The device-only walk feedback (rating, pain) belongs to this account: wiped too.
  db.run(sql`insert into incline_feedback (sessionClientId, planWeek, action, durationMin, peakInclinePct, rating, recordedAt, localDate)
    values ('g1', 5, 'hold', 25, 4, 'easy', ${NOW}, '2026-11-29')`);
  // The weekly check-ins (synced, PR 15) are this account's too.
  db.run(sql`insert into check_ins (clientId, updatedAt, weekOf, weekNo, stats, safety, ifThenEvents, adjustmentResponse, completedAt)
    values ('k1', ${NOW}, '2026-11-23', 2, '{}', '[]', '[{"week":2,"type":"checkIn"}]', 'declined', ${NOW})`);
  // Daily steps (synced, PR 13) are this account's too.
  db.run(sql`insert into daily_steps (clientId, updatedAt, localDate, steps, source) values ('s1', ${NOW}, '2026-11-28', 4200, 'health_connect')`);
  db.run(sql`insert into water_entries (clientId, updatedAt, loggedAt, localDate, amountMl, source) values ('w1', ${NOW}, ${NOW}, '2026-11-28', 236.6, 'manual')`);
  // My foods (synced, my-foods.md) are this account's too.
  db.run(sql`insert into my_foods (clientId, updatedAt, name, servingSize, kcalPerServing, proteinPerServing, source) values ('f1', ${NOW}, 'Granola bar', '1 bar (40 g)', 190, 10, 'label')`);
  db.run(sql`insert into activity_sessions (clientId, updatedAt, localDate, type, startedAt, endedAt, movingSeconds, pauses, source) values ('a1', ${NOW}, '2026-11-28', 'walk', ${NOW}, ${NOW}, 600, '[]', 'nokaru')`);
  db.run(sql`insert into user_recipes (clientId, updatedAt, title, ingredients, steps, servings, prepMinutes, tags) values ('r1', ${NOW}, 'Chili', '[{"qty":"1 lb","name":"Beef"}]', '[]', 4, 30, '[]')`);
  db.run(sql`insert into sleep_nights (clientId, updatedAt, localDate, minutesAsleep, minutesInBed, staged, source, timeZone) values ('n1', ${NOW}, '2026-11-28', 420, 450, 1, 'health_connect', 'UTC')`);
  db.run(sql`insert into body_measurements (clientId, updatedAt, localDate, measuredAt, waistCm) values ('b1', ${NOW}, '2026-11-28', ${NOW}, 96.5)`);
  db.run(sql`insert into kept_lifts (clientId, updatedAt, exerciseId, addedAt) values ('k1', ${NOW}, 'lift-x', ${NOW})`);
  db.run(sql`insert into training_plans (clientId, updatedAt, name, source, weeks, days, lighterWeeks, weekSets, active, revision) values ('t1', ${NOW}, 'Example plan', 'scratch', 4, '[]', '[]', '[]', 1, 1)`);
  // Day tags (P15) are this account's too
  db.run(sql`insert into day_tags (clientId, updatedAt, localDate, tag) values ('dt1', ${NOW}, '2026-11-28', 'travel')`);
  db.run(sql`insert into warmup_templates (clientId, updatedAt, exerciseId, sets) values ('wt1', ${NOW}, 'leg-press', '[{"pct":50,"reps":8}]')`);
  db.run(sql`insert into pauses (clientId, updatedAt, fromDate, toDate) values ('p1', ${NOW}, '2026-03-10', '2026-03-16')`);
  // P10 PR B: a progress photo's row (local only); its file goes with the wipe too
  db.run(sql`insert into body_photos (localDate, pose, file) values ('2026-11-28', 'front', ${'a'.repeat(32) + '.jpg'})`);
  enqueueOne(db);
}
function enqueueOne(db: Db, status: 'pending' | 'failed' = 'pending') {
  db.insert(outbox)
    .values({ entity: 'meal_entries', clientId: `m-${Math.random()}`, op: 'create', payload: {}, createdAt: NOW, status })
    .run();
}

beforeEach(() => {
  mockDb = createDb('memory');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, TOKEN);
  for (const k of [SERVER_URL_KEY, ME_CACHE_KEY, PROFILE_CACHE_KEY, USER_ID_KEY, START_SEEDED_KEY, DEV_OPTIONS_KEY]) Storage.removeItemSync(k);
  // Module state shared by every test in this file: reset here, before anything renders (an
  // afterEach would run while the last test's tree is still mounted and its work still running).
  clearProfilePatch();
  useProfile.setState({ profile: null });
  setServerUrl(null);
  useDevOptions.setState({ unlocked: false });
  useSession.setState({ role: 'Member', expired: false });
  useAuth.setState({ status: 'member' });
  useSettings.setState({ themePreference: 'dark' });
  calls.length = 0;
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.EXPO_PUBLIC_ALLOW_DEV_HTTP = '1';
});
afterEach(() => {
  // The syncAll / withSyncStopped spies: an unused mockImplementationOnce never reaches the next test.
  jest.restoreAllMocks();
});
afterAll(() => {
  delete process.env.EXPO_PUBLIC_ALLOW_DEV_HTTP;
});

describe('appearance', () => {
  function Probe() {
    const { scheme } = useTheme();
    return <Text testID="scheme">{scheme}</Text>;
  }
  it('appearance System follows the OS', async () => {
    const ui = (
      <ThemeProvider>
        <AppearancePicker />
        <Probe />
      </ThemeProvider>
    );
    mockScheme.value = 'light';
    await render(ui);
    expect(screen.getByTestId('scheme')).toHaveTextContent('dark');
    await fireEvent.press(screen.getByRole('radio', { name: 'System' }));
    expect(useSettings.getState().themePreference).toBe('system');
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();
    expect(screen.getByTestId('scheme')).toHaveTextContent('light');
    mockScheme.value = 'dark';
    await render(ui); // a fresh tree: the OS scheme changed
    expect(screen.getByTestId('scheme')).toHaveTextContent('dark');
    await fireEvent.press(screen.getByRole('radio', { name: 'Light' }));
    expect(screen.getByTestId('scheme')).toHaveTextContent('light');
  });
});

describe('the settings audit sub-pages (2026-12-17, §5)', () => {
  // A complete synthetic profile (the shared schema needs every field)
  const FULL = { documentId: 'prof1', updatedAt: '2026-12-01T12:00:00.000Z', heightCm: 180, birthDate: '1990-01-01', formulaBasis: 'average', activityLevel: 'sedentary', startWeightKg: 80, goalWeightKg: 75, startDate: '2026-12-01', calorieTarget: null, proteinTargetG: null, stepsTarget: null, units: 'metric', timezone: 'UTC', theme: 'dark' };
  afterEach(() => {
    useNetwork.setState({ online: true });
    useAppConfig.setState({ bodyMeasurements: false });
    Storage.removeItemSync(SLEEP_BEDTIME_KEY);
    Storage.removeItemSync(PHOTOS_ON_KEY);
  });

  it('Appearance & units: the theme, and units moved from Profile, saved like any profile change', async () => {
    useNetwork.setState({ online: false });
    setProfile(FULL, { fromServer: true });
    await renderRouter(routes, { initialUrl: '/settings/appearance' });
    expect(await screen.findByRole('radio', { name: 'Dark' })).toBeChecked();
    const units = screen.getByTestId('settings-units');
    expect(within(units).getByRole('radio', { name: 'Metric units' })).toBeChecked();
    await fireEvent.press(within(units).getByRole('radio', { name: 'Imperial units' }));
    await waitFor(() => expect(useProfile.getState().profile?.units).toBe('imperial'));
    expect(JSON.parse(Storage.getItemSync(PROFILE_PATCH_KEY) as string).patch).toMatchObject({ units: 'imperial' });
    expect(await screen.findByTestId('settings-units-note')).toHaveTextContent(/^Saved on this phone/);
    // The same choice again saves nothing more
    await fireEvent.press(within(screen.getByTestId('settings-units')).getByRole('radio', { name: 'Imperial units' }));
  });

  it('Check-in & progress: the bedtime you aim for, set and removed here, the same value the sleep card reads', async () => {
    await renderRouter(routes, { initialUrl: '/settings/checkin' });
    const row = await screen.findByTestId('settings-bedtime');
    expect(row).toHaveTextContent(/Not set/);
    await fireEvent.press(row);
    await fireEvent.press(within(screen.getByTestId('reminder-time-sheet')).getByRole('radio', { name: timeLabel('22:30') }));
    expect(Storage.getItemSync(SLEEP_BEDTIME_KEY)).toBe('22:30');
    expect(screen.getByTestId('settings-bedtime')).toHaveTextContent(new RegExp(timeLabel('22:30')));
    await fireEvent.press(screen.getByTestId('settings-bedtime-clear'));
    expect(Storage.getItemSync(SLEEP_BEDTIME_KEY)).toBeNull();
    expect(screen.getByTestId('settings-bedtime')).toHaveTextContent(/Not set/);
  });

  it('Check-in & progress: the waist card lives here, not under Reminders', async () => {
    useAppConfig.setState({ bodyMeasurements: true });
    await renderRouter({ ...routes, 'settings/reminders': SettingsReminders }, { initialUrl: '/settings/checkin' });
    const waist = await screen.findByTestId('reminder-waist');
    expect(useReminderPrefs.getState().prefs.waist.on).toBe(false);
    await fireEvent.press(waist);
    expect(useReminderPrefs.getState().prefs.waist.on).toBe(true);
    await act(async () => router.push('/settings/reminders'));
    await screen.findByTestId('reminders-rows');
    expect(screen.queryByTestId('reminder-waist')).toBeNull();
    expect(screen.queryByTestId('reminder-photos')).toBeNull();
    setReminderPref('waist', { on: false });
  });

  it('Check-in & progress: progress photos off opens the sheet that says where they are kept; on opens the photos', async () => {
    jest.spyOn(photosData, 'photosSupported').mockReturnValue(true);
    await renderRouter(routes, { initialUrl: '/settings/checkin' });
    const row = await screen.findByTestId('settings-photos');
    expect(row).toHaveTextContent(/Off/);
    await fireEvent.press(row);
    expect(await screen.findByTestId('body-photos-setup-panel')).toBeOnTheScreen();
  });

  it('Check-in & progress: progress photos on: the row says so and opens the photos screen', async () => {
    jest.spyOn(photosData, 'photosSupported').mockReturnValue(true);
    Storage.setItemSync(PHOTOS_ON_KEY, '1');
    await renderRouter(routes, { initialUrl: '/settings/checkin' });
    const row = await screen.findByTestId('settings-photos');
    expect(row).toHaveTextContent(/On/);
    await fireEvent.press(row);
    expect(await screen.findByText('Photos screen')).toBeOnTheScreen();
  });
});

describe('appearance follows the profile theme (settings audit 2026-12-17)', () => {
  // A complete synthetic profile (the shared schema needs every field)
  const FULL = { documentId: 'prof1', updatedAt: '2026-12-01T12:00:00.000Z', heightCm: 180, birthDate: '1990-01-01', formulaBasis: 'average', activityLevel: 'sedentary', startWeightKg: 80, goalWeightKg: 75, startDate: '2026-12-01', calorieTarget: null, proteinTargetG: null, stepsTarget: null, units: 'metric', timezone: 'UTC', theme: 'dark' };
  const pendingTheme = () => {
    const raw = Storage.getItemSync(PROFILE_PATCH_KEY);
    return raw ? ((JSON.parse(raw) as { patch?: { theme?: string } }).patch?.theme ?? null) : null;
  };
  afterEach(() => useNetwork.setState({ online: true }));

  it('a pick changes the device at once and queues the profile theme, offline too', async () => {
    useNetwork.setState({ online: false });
    setProfile(FULL, { fromServer: true });
    await render(
      <ThemeProvider>
        <AppearancePicker />
      </ThemeProvider>,
    );
    await fireEvent.press(screen.getByRole('radio', { name: 'Light' }));
    expect(useSettings.getState().themePreference).toBe('light');
    expect(useProfile.getState().profile?.theme).toBe('light');
    expect(pendingTheme()).toBe('light');
  });

  it('picking the theme the profile already has queues nothing; no profile, nothing either', async () => {
    useNetwork.setState({ online: false });
    setProfile(FULL, { fromServer: true });
    await render(
      <ThemeProvider>
        <AppearancePicker />
      </ThemeProvider>,
    );
    await fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));
    expect(pendingTheme()).toBeNull();
    useProfile.setState({ profile: null });
    await fireEvent.press(screen.getByRole('radio', { name: 'System' }));
    expect(useSettings.getState().themePreference).toBe('system');
    expect(pendingTheme()).toBeNull();
  });

  it("a read from the server brings the web's choice; the phone's own save doesn't, and a waiting change wins", () => {
    setProfile({ ...FULL, theme: 'light' }, { fromServer: true });
    expect(useSettings.getState().themePreference).toBe('light');
    useSettings.setState({ themePreference: 'dark' });
    setProfile({ ...FULL, theme: 'system' });
    expect(useSettings.getState().themePreference).toBe('dark');
    useNetwork.setState({ online: false });
    queueProfilePatch({ theme: 'dark' });
    setProfile({ ...FULL, theme: 'light' }, { fromServer: true });
    expect(useSettings.getState().themePreference).toBe('dark');
  });
});

describe('Notifications (settings audit 2026-12-17, H and J)', () => {
  it('Reminders is now Notifications: the reminders with water, and the notice alerts moved from About', async () => {
    await renderRouter({ ...routes, 'settings/reminders': SettingsReminders }, { initialUrl: '/settings/reminders' });
    await screen.findByTestId('reminders-rows');
    expect(screen.getByTestId('water-reminder')).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: /^Tell me about important notices/ })).toBeOnTheScreen();
    await act(async () => router.push('/settings/about'));
    expect(await screen.findByTestId('notices-alerts-where')).toHaveTextContent('Alerts for these are in Settings › Notifications');
    expect(screen.queryByRole('switch', { name: /^Tell me about important notices/ })).toBeNull();
  });
});

describe('About', () => {
  it('7 taps unlock developer options; toast from the 4th tap', async () => {
    await renderRouter(routes, { initialUrl: '/settings/about' });
    const row = () => screen.getByTestId('version-row');
    for (let i = 1; i <= 3; i++) {
      await fireEvent.press(row());
      expect(screen.queryByTestId('toast')).toBeNull();
    }
    const expected = ['3 more taps…', '2 more taps…', '1 more tap…', 'Developer options are on.'];
    for (const text of expected) {
      await fireEvent.press(row());
      expect(screen.getByTestId('toast')).toHaveTextContent(text);
    }
    expect(Storage.getItemSync(DEV_OPTIONS_KEY)).toBe('1');
    expect(useDevOptions.getState().unlocked).toBe(true);
    expect(screen.getByRole('button', { name: 'Developer options' })).toBeOnTheScreen();
  });

  it('toast copy', () => {
    expect([1, 2, 3].map((n) => tapToast(n, false))).toEqual([null, null, null]);
    expect(tapToast(7, false)).toBe('Developer options are on.');
  });

  it('shows the commit ("dev" when EXPO_PUBLIC_GIT_SHA is unset) and the server host', async () => {
    expect(buildCommit(undefined)).toBe('dev');
    expect(buildCommit('0123456789abcdef')).toBe('0123456');
    await renderRouter(routes, { initialUrl: '/settings/about' });
    expect(screen.getByText('Connected to api.nokaru.app')).toBeOnTheScreen();
  });

  it('the licences screen renders', async () => {
    await renderRouter(routes, { initialUrl: '/settings/licences' });
    expect(screen.getByRole('header', { name: 'Open-source licences' })).toBeOnTheScreen();
    // Links are 48 dp targets and underlined, not shown by colour alone (accessibility sweep)
    const links = screen.getAllByRole('link');
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(StyleSheet.flatten(link.props.style).minHeight).toBeGreaterThanOrEqual(48);
      const text = within(link).getByText(/./);
      expect(StyleSheet.flatten(text.props.style)).toMatchObject({ textDecorationLine: 'underline' });
    }
    expect(screen.getByText(/Inter, by Rasmus Andersson/)).toBeOnTheScreen();
    expect(screen.getByText(/Space Grotesk/)).toBeOnTheScreen();
    expect(screen.getByText(/Material Symbols/)).toBeOnTheScreen();
    expect(screen.getAllByText(/SIL Open Font License 1\.1/).length).toBeGreaterThan(0);
  });
});

describe('server URL validation', () => {
  it('custom http://example.com is rejected', async () => {
    expect(checkServerUrl('http://example.com', true)).toMatchObject({ ok: false });
    expect(checkServerUrl('https://example.com', true)).toEqual({ ok: true, url: 'https://example.com' });
    expect(checkServerUrl('http://10.0.2.2:1337', true)).toMatchObject({ ok: true });
    expect(checkServerUrl('http://localhost:1337', true)).toMatchObject({ ok: true });
    expect(checkServerUrl('http://127.0.0.1:1337/', true)).toMatchObject({ ok: true });
    // A build without dev http refuses every http URL.
    expect(checkServerUrl('http://10.0.2.2:1337', false)).toEqual({ ok: false, reason: 'This build only connects over https.' });

    await openDeveloper();
    await fireEvent.press(screen.getByRole('radio', { name: /Custom/ }));
    await fireEvent.changeText(screen.getByLabelText('Custom server URL'), 'http://example.com');
    expect(screen.getByText(/http only works for localhost/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Switch to this server' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled();
    expect(Storage.getItemSync(SERVER_URL_KEY)).toBeNull();
  });

  it('with dev http on, http is accepted only for the hosts the network security config allows', () => {
    // RFC 1918 passes the app guard, but Android's NSC (no CIDR) would block it: refuse it here too.
    for (const url of ['http://192.168.1.20:1337', 'http://10.0.0.100:1337', 'http://172.16.0.5', 'http://localhost.evil.com']) {
      expect(checkServerUrl(url, true)).toMatchObject({ ok: false });
    }
    expect(checkServerUrl('http://192.168.1.20:1337', true)).toEqual({
      ok: false,
      reason: 'http works only for localhost, 127.0.0.1 or 10.0.2.2. For a computer on your network, use adb reverse.',
    });
    expect(checkServerUrl('https://192.168.1.20', true)).toMatchObject({ ok: true });
  });

  it('http presets are disabled with a note when the build only allows https', async () => {
    delete process.env.EXPO_PUBLIC_ALLOW_DEV_HTTP;
    await openDeveloper();
    const emu = screen.getByRole('radio', { name: /Emulator host/ });
    expect(emu).toBeDisabled();
    expect(screen.getAllByText('This build only connects over https.')).toHaveLength(2);
    expect(screen.getByRole('radio', { name: /Nokaru Cloud/ })).toBeChecked();
  });
});

describe('server switch', () => {
  it('server switch with pending outbox requires sync or discard', async () => {
    enqueueOne(mockDb);
    enqueueOne(mockDb, 'failed');
    const blocked = await switchServer(mockDb, 'http://10.0.2.2:1337', { allowHttp: true, signOutFn: jest.fn() });
    expect(blocked).toEqual({ ok: false, reason: 'outbox', counts: { pending: 1, failed: 1, total: 2 } });

    useSession.setState({ role: null }); // signed out: Sync first can't run
    await openDeveloper();
    await fireEvent.press(screen.getByRole('radio', { name: /Emulator host/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Switch to this server' }));
    // The switch's answer comes back after an await: wait for the sheet, never read it at once.
    expect(await screen.findByText('2 entries waiting to sync')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Sync first' })).toBeDisabled();
    expect(screen.getByText('Sign in to sync first.')).toBeOnTheScreen();
    // Nothing changed yet.
    expect(Storage.getItemSync(SERVER_URL_KEY)).toBeNull();
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
    expect(rowCount(mockDb, 'outbox')).toBe(2);

    await fireEvent.press(screen.getByRole('button', { name: 'Discard and switch' }));
    // The flow's last step is its done line: nothing of it is still running when the test ends.
    expect(await screen.findByText(/^Switched to 10\.0\.2\.2:1337\./)).toBeOnTheScreen();
    expect(Storage.getItemSync(SERVER_URL_KEY)).toBe('http://10.0.2.2:1337');
    expect(rowCount(mockDb, 'outbox')).toBe(0);
  });

  it('Sync first syncs, re-checks, then switches when the outbox is empty', async () => {
    enqueueOne(mockDb);
    // Simplest faithful stand-in: the sync clears the outbox.
    jest.spyOn(syncModule, 'syncAll').mockImplementationOnce(async () => {
      mockDb.delete(outbox).run();
      return { sent: 1, remaining: 0 };
    });
    await openDeveloper();
    await fireEvent.press(screen.getByRole('radio', { name: /Emulator host/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Switch to this server' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Sync first' }));
    expect(await screen.findByText(/^Switched to 10\.0\.2\.2:1337\./)).toBeOnTheScreen();
    expect(Storage.getItemSync(SERVER_URL_KEY)).toBe('http://10.0.2.2:1337');
    expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
  });

  it('switch signs out, clears the token and every local table, and shows the DEV pill', async () => {
    seedEverything(mockDb);
    Storage.setItemSync(ME_CACHE_KEY, JSON.stringify({ role: 'Member', hasProfile: true }));
    Storage.setItemSync(PROFILE_CACHE_KEY, '{}');
    Storage.setItemSync(USER_ID_KEY, 'sam1');
    Storage.setItemSync(START_SEEDED_KEY, 'sam1');
    const tables = userTables(mockDb);
    expect(tables).toEqual(expect.arrayContaining(['meal_entries', 'weight_entries', 'saved_meals', 'day_offs', 'sync_state', 'outbox', 'workout_sessions', 'rekey_map', 'incline_feedback', 'check_ins', 'daily_steps', 'water_entries', 'my_foods', 'activity_sessions', 'user_recipes', 'sleep_nights', 'body_measurements', 'body_photos', 'kept_lifts', 'training_plans', 'pauses', 'day_tags', 'warmup_templates']));
    for (const t of tables) expect(rowCount(mockDb, t)).toBeGreaterThan(0);

    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <DevServerFrame>
            <Text>content</Text>
          </DevServerFrame>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    expect(screen.queryByTestId('dev-pill')).toBeNull();

    let res: Awaited<ReturnType<typeof switchServer>> | undefined;
    await act(async () => {
      res = await switchServer(mockDb, 'http://10.0.2.2:1337/', { discard: true, allowHttp: true });
    });
    expect(res).toEqual({ ok: true, url: 'http://10.0.2.2:1337' });

    // Signed out on the old server (best effort, with the token), then everything is gone.
    const signOutCall = calls.find((c) => c.url.endsWith('/api/auth/sign-out'));
    expect(signOutCall?.url.startsWith(DEFAULT_SERVER_URL)).toBe(true);
    expect(signOutCall?.auth).toBe(`Bearer ${TOKEN}`);
    expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
    expect(useAuth.getState().status).toBe('signedOut');
    expect(useSession.getState().role).toBeNull();
    for (const t of tables) expect({ t, n: rowCount(mockDb, t) }).toEqual({ t, n: 0 });
    for (const k of [ME_CACHE_KEY, PROFILE_CACHE_KEY, USER_ID_KEY, START_SEEDED_KEY]) expect(Storage.getItemSync(k)).toBeNull();
    expect(Storage.getItemSync(SERVER_URL_KEY)).toBe('http://10.0.2.2:1337');

    await waitFor(() => expect(screen.getByTestId('dev-pill')).toBeOnTheScreen());
    expect(screen.getByTestId('dev-pill')).toHaveTextContent(/DEV · 10\.0\.2\.2:1337$/);
    expect(screen.getByText('content')).toBeOnTheScreen();

    // Switching back to Nokaru Cloud removes the pill.
    await act(async () => {
      await switchServer(mockDb, DEFAULT_SERVER_URL, { allowHttp: true, signOutFn: async () => {} });
    });
    await waitFor(() => expect(screen.queryByTestId('dev-pill')).toBeNull());
  });

  it('re-checks the outbox with sync held: an op enqueued meanwhile blocks the switch', async () => {
    const signOutFn = jest.fn(async () => {});
    jest.spyOn(syncModule, 'withSyncStopped').mockImplementationOnce(async (fn) => {
      enqueueOne(mockDb); // e.g. a write that landed while sync was being stopped
      return fn();
    });
    const res = await switchServer(mockDb, 'http://10.0.2.2:1337', { allowHttp: true, signOutFn });
    expect(res).toEqual({ ok: false, reason: 'outbox', counts: { pending: 1, failed: 0, total: 1 } });
    expect(signOutFn).not.toHaveBeenCalled();
    expect(rowCount(mockDb, 'outbox')).toBe(1);
    expect(secure.__store.get(AUTH_TOKEN_KEY)).toBe(TOKEN);
    expect(Storage.getItemSync(SERVER_URL_KEY)).toBeNull();
  });

  it('the outbox line on Developer options is live', async () => {
    await openDeveloper();
    // useLiveQuery answers through a promise: wait for each answer.
    expect(await screen.findByText(/Outbox: 0 pending\./)).toBeOnTheScreen();
    enqueueOne(mockDb);
    enqueueOne(mockDb, 'failed');
    await act(async () => tableChanged('outbox'));
    expect(await screen.findByText(/Outbox: 1 pending, 1 failed\./)).toBeOnTheScreen();
  });

  it('signed out, the switch makes no network call', async () => {
    secure.__store.clear();
    const res = await switchServer(mockDb, 'http://localhost:1337', { allowHttp: true });
    expect(res).toEqual({ ok: true, url: 'http://localhost:1337' });
    expect(calls).toHaveLength(0);
    expect(useAuth.getState().status).toBe('signedOut');
  });

  it('switching to the server already in use is a no-op', async () => {
    const signOutFn = jest.fn();
    expect(await switchServer(mockDb, DEFAULT_SERVER_URL, { signOutFn })).toEqual({ ok: false, reason: 'same' });
    expect(signOutFn).not.toHaveBeenCalled();
  });
});

describe('Test connection', () => {
  it('GET /api/health shows status, version and latency, without credentials', async () => {
    let t = 1000;
    const clock = () => (t += 42) - 42;
    const r = await testConnection('https://api.nokaru.app', clock);
    expect(r).toEqual({ ok: true, status: 200, version: '5.9.0', latencyMs: 42 });
    expect(calls[0]).toMatchObject({ method: 'GET', url: 'https://api.nokaru.app/api/health', auth: null });
  });

  it('refuses a redirect and reports an unreachable server', async () => {
    fetchMock.mockImplementationOnce(async () => new Response('', { status: 302 }));
    expect(await testConnection('https://api.nokaru.app')).toMatchObject({ ok: false, status: 302 });
    fetchMock.mockImplementationOnce(async () => {
      throw new TypeError('Network request failed');
    });
    expect(await testConnection('https://api.nokaru.app')).toMatchObject({ ok: false, status: null, error: "Couldn't reach the server." });
  });

  it('with no server set (no chosen server, none built in): nothing is selected and no URL warning shows', async () => {
    const built = process.env.EXPO_PUBLIC_SERVER_URL;
    delete process.env.EXPO_PUBLIC_SERVER_URL;
    try {
      await openDeveloper();
      expect(await screen.findByTestId('no-server-note')).toHaveTextContent('No server set. Choose one below.');
      for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByDisplayValue(/no-server\.invalid/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled();
      // Picking a server works as before, and the note goes
      await fireEvent.press(screen.getByRole('radio', { name: /Custom/ }));
      expect(screen.getByRole('radio', { name: /Custom/ })).toBeChecked();
      expect(screen.queryByTestId('no-server-note')).toBeNull();
    } finally {
      process.env.EXPO_PUBLIC_SERVER_URL = built;
    }
  });

  it('the developer screen shows the result line', async () => {
    await openDeveloper();
    await fireEvent.press(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(screen.getByTestId('health-result')).toHaveTextContent(/OK · Strapi 5\.9\.0 · \d+ ms/));
  });
});

describe('Settings › name card (UI/UX deep dive #5)', () => {
  it('is disabled until a profile is on the phone', async () => {
    await renderRouter(routes, { initialUrl: '/settings' });
    await waitFor(() => expect(screen.getByText('sam@example.com')).toBeOnTheScreen());
    expect(screen.getByTestId('profile-card')).toBeDisabled();
  });

  it('opens Profile once the profile is loaded', async () => {
    useProfile.setState({
      profile: {
        documentId: 'prof1',
        updatedAt: NOW,
        heightCm: 191,
        birthDate: '2003-11-23',
        formulaBasis: 'average',
        activityLevel: 'sedentary',
        startWeightKg: 72,
        goalWeightKg: 54,
        startDate: '2026-11-28',
        calorieTarget: null,
        proteinTargetG: null,
        stepsTarget: null,
        units: 'metric',
        timezone: 'UTC',
        theme: 'dark',
        favoriteRecipes: [],
      },
    });
    await renderRouter(routes, { initialUrl: '/settings' });
    await waitFor(() => expect(screen.getByText('sam@example.com')).toBeOnTheScreen());
    const card = screen.getByTestId('profile-card');
    expect(card).toHaveProp('accessibilityRole', 'button');
    await waitFor(() => expect(card).toBeEnabled());
    await fireEvent.press(card);
    expect(await screen.findByText('Profile screen')).toBeOnTheScreen();
  });
});

describe('Settings › Gym rows (QA 1 on #604)', () => {
  it('shows the body figure choice, the music buttons switch and the set-tick vibrate switch (on)', async () => {
    await renderRouter(routes, { initialUrl: '/settings/gym' });
    await waitFor(() => expect(screen.getByTestId('body-figure-row')).toBeOnTheScreen());
    expect(screen.getByTestId('music-buttons-row')).toBeOnTheScreen();
    expect(screen.getByTestId('tick-vibrate-row').props.accessibilityState).toMatchObject({ checked: true });
  });
});

describe('Settings in sections (UX deep dive #8)', () => {
  it('the home: the profile, one row per section, the connections, Appearance and About; no "Saved meals · Coming soon"', async () => {
    await renderRouter(routes, { initialUrl: '/settings' });
    await waitFor(() => expect(screen.getByText('sam@example.com')).toBeOnTheScreen());
    const rows = screen.getAllByTestId(/^settings-section-/).map((r) => r.props.testID);
    // The order of the settings audit's §5 (2026-12-17)
    expect(rows).toEqual(['settings-section-appearance', 'settings-section-targets', 'settings-section-food', 'settings-section-gym', 'settings-section-checkin', 'settings-section-reminders', 'settings-section-account']);
    for (const name of [/^Appearance & units/, /^Targets/, /^Food/, /^Gym/, /^Check-in & progress/, /^Notifications/, /^Account/]) expect(screen.getByRole('button', { name })).toBeEnabled();
    expect(screen.getByTestId('claude-access-row')).toBeOnTheScreen();
    // The theme moved into Appearance & units: no picker on the home
    expect(screen.queryByRole('radio', { name: 'Dark' })).toBeNull();
    expect(screen.getByRole('button', { name: 'About' })).toBeOnTheScreen();
    expect(screen.queryByText('Saved meals')).toBeNull();
    // None of the sections' own rows: they're one tap away
    expect(screen.queryByText('Calories')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('a section row opens its screen: Targets has the daily targets, Back top left', async () => {
    await renderRouter(routes, { initialUrl: '/settings' });
    await fireEvent.press(await screen.findByTestId('settings-section-targets'));
    expect(screen).toHavePathname('/settings/targets');
    expect(await screen.findByText('1,560')).toBeOnTheScreen();
    expect(screen.getByText('95 g')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Targets' })).toBeOnTheScreen();
  });

  it('Settings › Food has the water row and no "Saved meals · Coming soon" until it ships', async () => {
    await renderRouter({ ...routes, 'settings/food': SettingsFood }, { initialUrl: '/settings/food' });
    expect(screen.getByRole('button', { name: /^Water/ })).toBeOnTheScreen();
    expect(screen.queryByText('Saved meals')).toBeNull();
    expect(screen.queryByText('Coming soon')).toBeNull();
  });

  it('Settings › Reminders has the reminders, both off by default', async () => {
    await renderRouter({ ...routes, 'settings/reminders': SettingsReminders }, { initialUrl: '/settings/reminders' });
    expect(screen.getByRole('switch', { name: /^Evening check/ })).toHaveProp('accessibilityState', expect.objectContaining({ checked: false }));
    expect(screen.getByRole('switch', { name: /^Monday check-in/ })).toHaveProp('accessibilityState', expect.objectContaining({ checked: false }));
  });
});

describe('sign out', () => {
  it('sign-out clears the token and keeps the outbox', async () => {
    enqueueOne(mockDb);
    Storage.setItemSync(USER_ID_KEY, 'sam1');
    // Settings › Account (UX deep dive #8): whose account, Security, Sign out, Delete account
    await renderRouter(routes, { initialUrl: '/settings/account' });
    await waitFor(() => expect(screen.getByText('sam@example.com')).toBeOnTheScreen());
    expect(screen.getByText('Sam Example')).toBeOnTheScreen();
    // Security is real now (phase 4): a row into Settings › Security
    expect(screen.getByRole('button', { name: 'Security' })).toBeEnabled();

    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText("1 entry hasn't synced. It's kept on this device until you sign in again.")).toBeOnTheScreen();
    const buttons = screen.getAllByRole('button', { name: 'Sign out' });
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(useAuth.getState().status).toBe('signedOut'));
    // The sign-out's last step closes the sheet: wait for it, so none of it lands in the next test.
    await waitFor(() => expect(screen.queryByText('Sign out?')).toBeNull());
    expect(secure.__store.has(AUTH_TOKEN_KEY)).toBe(false);
    expect(rowCount(mockDb, 'outbox')).toBe(1);
    expect(Storage.getItemSync(USER_ID_KEY)).toBe('sam1');
  });
});

describe('sign-out with progress photos on this phone (P10 S5)', () => {
  afterEach(() => void (mockPhotoNames.length = 0));

  it('the sheet says how many photos are deleted, and signing out deletes them', async () => {
    mockPhotoNames.push(`${'a'.repeat(32)}.jpg`, `${'b'.repeat(32)}.jpg`);
    for (const f of mockPhotoNames) mockDb.run(sql`insert into body_photos (localDate, pose, file) values ('2026-11-28', 'front', ${f})`);
    await renderRouter(routes, { initialUrl: '/settings/account' });
    await waitFor(() => expect(screen.getByText('sam@example.com')).toBeOnTheScreen());
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Signing out deletes your 2 progress photos from this phone.')).toBeOnTheScreen();
    const buttons = screen.getAllByRole('button', { name: 'Sign out' });
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(useAuth.getState().status).toBe('signedOut'));
    await waitFor(() => expect(screen.queryByText('Sign out?')).toBeNull());
    expect(mockPhotoNames).toEqual([]);
    // The rows (day and pose) go too, not only the files (Security on #475)
    expect(rowCount(mockDb, 'body_photos')).toBe(0);
  });

  it('no photos: no photo line', async () => {
    await renderRouter(routes, { initialUrl: '/settings/account' });
    await waitFor(() => expect(screen.getByText('sam@example.com')).toBeOnTheScreen());
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('header', { name: 'Sign out?' })).toBeOnTheScreen();
    expect(screen.queryByTestId('signout-photos-warning')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  });
});

describe('Android Back with the sign-out sheet open (QA 1 on #183)', () => {
  it('Back closes only the sheet; the next Back leaves Settings as before', async () => {
    // Android's BackHandler: the newest handler first, the first to return true wins (navigation's
    // own handler is registered too, when the app mounts).
    type Handler = () => boolean | null | undefined;
    let handlers: Handler[] = [];
    const add = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, h) => {
      handlers.push(h as Handler);
      return { remove: () => void (handlers = handlers.filter((x) => x !== h)) };
    });
    const pressBack = () =>
      act(async () => {
        [...handlers].reverse().some((h) => h() === true);
      });
    try {
      await renderRouter(routes, { initialUrl: '/settings/about' });
      // Sign out is in Settings › Account (UX deep dive #8)
      await act(async () => router.push('/settings/account'));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Sign out' })).toBeOnTheScreen());
      await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
      expect(screen.getByRole('header', { name: 'Sign out?' })).toBeOnTheScreen();

      await pressBack();
      expect(screen.queryByRole('header', { name: 'Sign out?' })).toBeNull();
      expect(screen).toHavePathname('/settings/account');
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeOnTheScreen();
      expect(useAuth.getState().status).not.toBe('signedOut');

      // No sheet open: Back navigates as before.
      await pressBack();
      expect(screen).toHavePathname('/settings/about');
    } finally {
      add.mockRestore();
    }
  });
});

describe('a profile change waiting to be saved (follow-up 3)', () => {
  it("the pending note has its own Settings key; both keys read the PM's wording", () => {
    const wording = "Saved on this phone. It'll be sent when Nokaru can reach the server.";
    expect(settingsCopy['settings.savePending']).toBe(wording);
    expect(checkinCopy['checkin.savePending']).toBe(wording);
  });

  const CACHED = {
    ...PROFILE,
    documentId: 'prof1',
    updatedAt: NOW,
    formulaBasis: 'average',
    startDate: '2026-11-02',
    stepsTarget: null,
    units: 'metric',
    theme: 'dark',
    favoriteRecipes: [],
  };
  it('Daily targets show the new value at once, with the pending note only on the row that changed (review 4)', async () => {
    setProfile(CACHED);
    queueProfilePatch({ calorieTarget: 1700 });
    await renderRouter(routes, { initialUrl: '/settings/targets' });
    await settle();
    // The server's copy (computed 1,560) is not shown over the change
    expect(screen.getByText('1,700')).toBeOnTheScreen();
    expect(screen.queryByText('1,560')).toBeNull();
    expect(screen.getAllByText(settingsCopy['settings.savePending'])).toHaveLength(1);
    // Protein didn't change: its usual sub-line
    expect(screen.getByText('80 g counts as a protein day')).toBeOnTheScreen();
  });

  it('a pending protein target notes the Protein row only (review 4)', async () => {
    setProfile(CACHED);
    queueProfilePatch({ proteinTargetG: 160 });
    await renderRouter(routes, { initialUrl: '/settings/targets' });
    await settle();
    expect(screen.getByText('160 g')).toBeOnTheScreen();
    expect(screen.getAllByText(settingsCopy['settings.savePending'])).toHaveLength(1);
    expect(screen.getByText('Auto from your profile')).toBeOnTheScreen();
  });

  it('the sign-out confirm counts a pending change as an unsynced entry, and sign-out keeps it (PM ruling on L5)', async () => {
    setProfile(CACHED);
    queueProfilePatch({ calorieTarget: 1700 });
    Storage.setItemSync(USER_ID_KEY, 'sam1');
    await renderRouter(routes, { initialUrl: '/settings/account' });
    await waitFor(() => expect(screen.getByText('sam@example.com')).toBeOnTheScreen());
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText("1 entry hasn't synced. It's kept on this device until you sign in again.")).toBeOnTheScreen();
    const buttons = screen.getAllByRole('button', { name: 'Sign out' });
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(useAuth.getState().status).toBe('signedOut'));
    // The sign-out's last step closes the sheet: wait for it, so none of it lands in the next test.
    await waitFor(() => expect(screen.queryByText('Sign out?')).toBeNull());
    expect(Storage.getItemSync(PROFILE_PATCH_KEY)).not.toBeNull();
  });

  it('a pending change to neither target (steps) adds no note (review 4)', async () => {
    setProfile(CACHED);
    queueProfilePatch({ stepsTarget: 9000 });
    await renderRouter(routes, { initialUrl: '/settings/targets' });
    await settle();
    expect(screen.queryByText(settingsCopy['settings.savePending'])).toBeNull();
    expect(screen.getByText('Auto from your profile')).toBeOnTheScreen();
    expect(screen.getByText('80 g counts as a protein day')).toBeOnTheScreen();
  });

  it('offline with nothing pending: the cached targets, no note', async () => {
    setProfile(CACHED);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async () => {
      throw new TypeError('Network request failed');
    });
    try {
      await renderRouter(routes, { initialUrl: '/settings/targets' });
      await settle();
      expect(screen.getByText('1,560')).toBeOnTheScreen();
      expect(screen.queryByText(settingsCopy['settings.savePending'])).toBeNull();
    } finally {
      fetchMock.mockImplementation(original);
    }
  });
});

describe('developer options route', () => {
  it('locked: /settings/developer redirects to About', async () => {
    await renderRouter(routes, { initialUrl: '/settings/developer' });
    expect(screen).toHavePathname('/settings/about');
    expect(screen.queryByText('Developer options')).toBeNull();
    expect(screen.getByTestId('version-row')).toBeOnTheScreen();
  });

  it('unlocked: /settings/developer renders', async () => {
    await openDeveloper();
    expect(screen).toHavePathname('/settings/developer');
    expect(screen.getByRole('radio', { name: /Nokaru Cloud/ })).toBeOnTheScreen();
  });
});

describe('gate', () => {
  it('About, licences and Developer options are reachable signed out; Settings is not', () => {
    expect(redirectFor('signedOut', ['settings', 'about'])).toBeNull();
    expect(redirectFor('signedOut', ['settings', 'developer'])).toBeNull();
    expect(redirectFor('signedOut', ['settings', 'licences'])).toBeNull();
    expect(redirectFor('signedOut', ['settings'])).toBe('/login');
  });
});

describe('app config', () => {
  it('never allows backups and always runs the network security plugin', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const config = require('../../../../app.config').default;
    expect(config.android.allowBackup).toBe(false);
    expect(config.plugins).toContain('./plugins/withNetworkSecurity');
    expect(typeof config.extra.allowDevHttp).toBe('boolean');
  });
});
