/**
 * K6 (PR 17): Settings › Daily targets. A manual calorie target goes through the shared
 * `clampManualTarget` (A17: rounded to 10, never under the formula basis's floor) and the offline
 * profile patch; the "Weight-loss medication" row shows only with MEDICATION_MODE_ENABLED and a
 * server profile that has `medicationMode`.
 *
 * Fictional sample user only (the repo is public).
 */
import { Stack } from 'expo-router';
import { Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { computeTargets, type Profile } from '@nokaru/shared';

import SettingsIndex from '@/app/settings/index';
import SettingsTargets from '@/app/settings/targets';
import SettingsAppearance from '@/app/settings/appearance';
import { parseStepsTarget } from '@/features/settings/StepsTargetSheet';
import { isZoneName } from '@/features/settings/TimeZoneSheet';
import { newerProfile } from '@/features/settings/SettingsHome';
import { apiFetch, AUTH_TOKEN_KEY } from '@/api/client';
import { ME_CACHE_KEY, useAuth } from '@/auth/state';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { resetSyncRuntime } from '@/data/sync';
import { checkinCopy } from '@/features/checkin/copy';
import { settingsCopy } from '@/features/settings/copy';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { noteNotNow } from '@/features/targetsUpdate/model';
import { groupThousands } from '@/setup/targets';
import { useNetwork } from '@/state/network';
import { setProfile, useProfile } from '@/state/profile';
import { clearProfilePatch, flushProfilePatch, useProfilePatch } from '@/state/profilePatch';
import { setServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { useSettings } from '@/state/settings';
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

const mockFlags = { med: false };
jest.mock('@/features/checkin/flags', () => ({
  CHECKIN_UI_ENABLED: true,
  get MEDICATION_MODE_ENABLED() {
    return mockFlags.med;
  },
  DEV_SAMPLE_KEY: 'dev.checkin.sampleWeeks',
}));

let mockDb: Db;
jest.mock('@/data/DbProvider', () => ({
  useDb: () => mockDb,
  useOptionalDb: () => mockDb,
}));

const SAM = { documentId: 'sam1', name: 'Sam Example', email: 'sam@example.com' };
const NOW = '2026-11-28T12:00:00.000Z';
const BASE: Profile = {
  documentId: 'prof1',
  updatedAt: NOW,
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-02',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'metric',
  timezone: 'UTC',
  theme: 'dark',
  favoriteRecipes: [],
};

let serverProfile: Record<string, unknown>;
let online = true;
let saves = 0;
const calls: { method: string; path: string; body: unknown }[] = [];
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.toString());
  const method = (init.method ?? 'GET').toUpperCase();
  const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
  calls.push({ method, path: url.pathname, body });
  if (!online) throw new TypeError('Network request failed');
  if (method === 'GET' && url.pathname === '/api/me') return json(200, { user: SAM, role: 'Member', profile: serverProfile });
  if (method === 'PUT' && url.pathname === '/api/me/profile') {
    // Each save stamps a later updatedAt, as the server does
    saves += 1;
    const updatedAt = new Date(Date.parse(NOW) + saves * 1000).toISOString();
    serverProfile = { ...serverProfile, ...(body as { data: Record<string, unknown> }).data, updatedAt };
    return json(200, serverProfile);
  }
  return json(404, {});
});
const puts = () => calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { data: Record<string, unknown> }).data);

function Root() {
  return (
    <ThemeProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeProvider>
  );
}
const routes = { _layout: Root, 'settings/index': SettingsIndex,
  'settings/targets': SettingsTargets, 'settings/appearance': SettingsAppearance, login: () => <Text>Login</Text> };

async function openSettings() {
  await renderRouter(routes, { initialUrl: '/settings/targets' });
  // Settings › section has no profile card: wait for its /api/me fetch to answer (UX deep dive #8)
  await waitFor(() => expect((global.fetch as jest.Mock).mock.calls.some(([u]: [unknown]) => String(u).includes('/api/me'))).toBe(true));
  await act(async () => undefined);
}
async function editCalories(value: string) {
  await fireEvent.press(screen.getByRole('button', { name: /^Calories/ }));
  await fireEvent.changeText(await screen.findByTestId('calorie-input'), value);
  await fireEvent.press(screen.getByRole('button', { name: settingsCopy['settings.calories.save'] }));
}

beforeEach(async () => {
  mockDb = createDb('memory');
  mockFlags.med = false;
  setClock(() => Date.parse(NOW));
  const secure = jest.requireMock<{ __store: Map<string, string> }>('expo-secure-store');
  secure.__store.clear();
  secure.__store.set(AUTH_TOKEN_KEY, 'tok_abcdefghijklmnopqrstuvwxyz');
  Storage.removeItemSync(ME_CACHE_KEY);
  setServerUrl('http://localhost:1337');
  resetSyncRuntime();
  clearProfilePatch();
  serverProfile = { ...BASE };
  setProfile(BASE);
  online = true;
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  useAuth.setState({ status: 'member' });
  useSettings.setState({ themePreference: 'dark' });
  calls.length = 0;
  saves = 0;
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  setClock(null);
  clearProfilePatch();
  useProfile.setState({ profile: null });
});

describe('a manual calorie target (A17)', () => {
  it('a manual 1,344 kcal on the average basis saves 1,350 and says so', async () => {
    await openSettings();
    await editCalories('1344');
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].calorieTarget).toBe(1350);
    expect(screen.getByText('1,350 kcal is the lowest Nokaru sets for this formula basis. Saved as 1,350.')).toBeOnTheScreen();
    expect(useProfile.getState().profile?.calorieTarget).toBe(1350);
    await waitFor(() => expect(screen.getByText('1,350')).toBeOnTheScreen());
    expect(screen.getByText('Your override')).toBeOnTheScreen();
  });

  it('above the floor it is rounded to 10 and saved: target.saved', async () => {
    await openSettings();
    await editCalories('1744');
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].calorieTarget).toBe(1740);
    expect(screen.getByText(checkinCopy['target.saved'].replace('{n}', '1,740'))).toBeOnTheScreen();
  });

  it('offline it waits in the profile patch, shown at once with the pending note', async () => {
    await openSettings();
    online = false;
    useNetwork.setState({ online: false });
    calls.length = 0;
    await editCalories('1344');
    expect(puts()).toHaveLength(0);
    expect(useProfilePatch.getState().record?.patch).toEqual({ calorieTarget: 1350 });
    expect(screen.getByText('1,350')).toBeOnTheScreen();
    expect(screen.getByText(settingsCopy['settings.savePending'])).toBeOnTheScreen();
    expect(screen.getByText('1,350 kcal is the lowest Nokaru sets for this formula basis. Saved as 1,350.')).toBeOnTheScreen();
  });

  it('a background flush of the waiting change updates the rows without leaving the screen (QA 2 on #565)', async () => {
    await openSettings();
    online = false;
    useNetwork.setState({ online: false });
    await editCalories('1344');
    expect(screen.getByText(settingsCopy['settings.savePending'])).toBeOnTheScreen();
    // Back online: the sync loop sends the change while Settings stays open
    online = true;
    useNetwork.setState({ online: true });
    await act(async () => {
      await expect(flushProfilePatch(apiFetch)).resolves.toBe('sent');
    });
    expect(serverProfile.calorieTarget).toBe(1350);
    await waitFor(() => expect(screen.queryByText(settingsCopy['settings.savePending'])).toBeNull());
    expect(screen.getByText('1,350')).toBeOnTheScreen();
    expect(screen.getByText('Your override')).toBeOnTheScreen();
  });

  it('a change from another device, carried in the flush\'s saved answer, shows too', async () => {
    await openSettings();
    online = false;
    useNetwork.setState({ online: false });
    await editCalories('1744');
    // Meanwhile another device set the protein target
    serverProfile = { ...serverProfile, proteinTargetG: 150 };
    online = true;
    useNetwork.setState({ online: true });
    await act(async () => {
      await flushProfilePatch(apiFetch);
    });
    await waitFor(() => expect(screen.getByText('1,740')).toBeOnTheScreen());
    expect(screen.getByText('150 g')).toBeOnTheScreen();
  });

  it('Save is off until a number is typed, and Use auto clears an override', async () => {
    serverProfile = { ...BASE, calorieTarget: 1800 };
    setProfile({ ...BASE, calorieTarget: 1800 });
    await openSettings();
    await fireEvent.press(screen.getByRole('button', { name: /^Calories/ }));
    await fireEvent.changeText(await screen.findByTestId('calorie-input'), '');
    expect(screen.getByRole('button', { name: settingsCopy['settings.calories.save'] })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: settingsCopy['settings.calories.auto'] }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].calorieTarget).toBeNull();
    expect(useProfile.getState().profile?.calorieTarget).toBeNull();
  });
});

describe('newerProfile: which copy the rows read with nothing pending', () => {
  const at = (iso: string) => ({ ...BASE, updatedAt: iso });
  it('the /api/me copy on a tie and when it is newer (a stale cache never hides a fresh fetch)', () => {
    const fetched = at('2026-11-28T12:00:05.000Z');
    expect(newerProfile(fetched, at('2026-11-28T12:00:05.000Z'))).toBe(fetched);
    expect(newerProfile(fetched, at('2026-11-28T12:00:00.000Z'))).toBe(fetched);
  });
  it('the cached copy when a flush saved after the fetch, or when nothing was fetched', () => {
    const cached = at('2026-11-28T12:00:06.000Z');
    expect(newerProfile(at('2026-11-28T12:00:05.000Z'), cached)).toBe(cached);
    expect(newerProfile(null, cached)).toBe(cached);
  });
});

describe('a manual protein target (1.8, owner request)', () => {
  const auto = () =>
    computeTargets({ formulaBasis: 'average', birthDate: BASE.birthDate, heightCm: BASE.heightCm, weightKg: BASE.startWeightKg, activityLevel: 'sedentary', goalWeightKg: BASE.goalWeightKg }, '2026-11-28');
  const proteinRow = () => screen.getByRole('button', { name: /^Protein/ });
  async function editProtein(value: string) {
    await fireEvent.press(proteinRow());
    await fireEvent.changeText(await screen.findByTestId('protein-input'), value);
    await fireEvent.press(screen.getByRole('button', { name: settingsCopy['settings.protein.save'] }));
  }

  it('tap Protein, type 150: saved as proteinTargetG, the row shows it, and the protein day follows it', async () => {
    await openSettings();
    expect(proteinRow()).toHaveTextContent(new RegExp(`${auto().proteinDayG} g counts as a protein day.*${auto().proteinG} g`));
    await editProtein('150');
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].proteinTargetG).toBe(150);
    // Only the protein target changes: the calorie target is left as it was
    expect(puts()[0].calorieTarget).toBeNull();
    expect(screen.getByText('Protein target saved: 150 g.')).toBeOnTheScreen();
    // 85% of 150, down to 5 g: the same protein day the check-in counts (proteinDayFor)
    await waitFor(() => expect(proteinRow()).toHaveTextContent(/125 g counts as a protein day.*150 g/));
    expect(useProfile.getState().profile?.proteinTargetG).toBe(150);
  });

  it('Save is off outside 20 to 400 g, on at 20 and 400; "150 g" typed with its unit is fine', async () => {
    await openSettings();
    await fireEvent.press(proteinRow());
    const input = await screen.findByTestId('protein-input');
    const save = () => screen.getByRole('button', { name: settingsCopy['settings.protein.save'] });
    for (const bad of ['', '19', '401', '1.5', 'abc']) {
      await fireEvent.changeText(input, bad);
      expect(save()).toBeDisabled();
    }
    // The edges are in (QA 2 on #676)
    for (const edge of ['20', '400']) {
      await fireEvent.changeText(input, edge);
      expect(save()).toBeEnabled();
    }
    await fireEvent.changeText(input, '150 g');
    expect(save()).toBeEnabled();
    // No override yet: no "Use Nokaru's target"
    expect(screen.queryByRole('button', { name: settingsCopy['settings.protein.auto'] })).toBeNull();
  });

  it("with an override, Use Nokaru's target clears it back to the computed target", async () => {
    serverProfile = { ...BASE, proteinTargetG: 150 };
    setProfile({ ...BASE, proteinTargetG: 150 });
    await openSettings();
    await fireEvent.press(proteinRow());
    await fireEvent.press(await screen.findByRole('button', { name: settingsCopy['settings.protein.auto'] }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].proteinTargetG).toBeNull();
    await waitFor(() => expect(proteinRow()).toHaveTextContent(`${auto().proteinDayG} g counts as a protein day${auto().proteinG} g`, { exact: false }));
    expect(screen.queryByText(/Protein target saved/)).toBeNull();
  });

  it('offline it waits in the profile patch, shown at once with the pending note', async () => {
    await openSettings();
    online = false;
    useNetwork.setState({ online: false });
    calls.length = 0;
    await editProtein('160');
    expect(puts()).toHaveLength(0);
    expect(useProfilePatch.getState().record?.patch).toEqual({ proteinTargetG: 160 });
    expect(proteinRow()).toHaveTextContent(new RegExp(`${settingsCopy['settings.savePending'].replace(/[.?]/g, '\\$&')}.*160 g`));
  });
});

describe('the medication row', () => {
  const row = () => screen.queryByRole('button', { name: new RegExp(`^${checkinCopy['med.title']}`) });

  it('is hidden while MEDICATION_MODE_ENABLED is false, even when the profile has medicationMode', async () => {
    serverProfile = { ...BASE, medicationMode: false, medicationStartDate: null };
    await openSettings();
    expect(row()).toBeNull();
    expect(screen.queryByText(checkinCopy['med.title'])).toBeNull();
  });

  it('with the flag on: hidden until the server profile has medicationMode', async () => {
    mockFlags.med = true;
    await openSettings();
    expect(row()).toBeNull();
  });

  it('with the flag on and medicationMode on the profile: shown; turning it on saves through the profile patch and shows med.on.note', async () => {
    mockFlags.med = true;
    serverProfile = { ...BASE, medicationMode: false, medicationStartDate: null };
    await openSettings();
    expect(row()).toBeOnTheScreen();
    expect(screen.getByText(checkinCopy['med.help'])).toBeOnTheScreen();
    await fireEvent.press(row()!);
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ medicationMode: true, medicationStartDate: '2026-11-28' });
    expect(screen.getByText(checkinCopy['med.on.note'])).toBeOnTheScreen();
  });
});

describe('Update targets (targets-v2.md §3; PM: always in Settings while on version 1)', () => {
  afterEach(() => useAppConfig.setState({ targetsVersion: false }));
  const v2 = computeTargets({ formulaBasis: 'average', birthDate: BASE.birthDate, heightCm: BASE.heightCm, weightKg: BASE.startWeightKg, activityLevel: 'sedentary', goalWeightKg: BASE.goalWeightKg, targetsVersion: 2 }, '2026-11-28');

  it('no row without the server flag', async () => {
    await openSettings();
    expect(screen.queryByTestId('targets-update-row')).toBeNull();
  });

  it('the row shows the new estimates; Update sends one PUT with targetsVersion 2, and the row goes', async () => {
    useAppConfig.setState({ targetsVersion: true });
    // Even after two "Not now" on Today, Settings still offers it
    noteNotNow(Date.parse(NOW));
    noteNotNow(Date.parse(NOW));
    await openSettings();
    expect(screen.getByTestId('targets-update-row')).toHaveTextContent(new RegExp(`New estimates: ${groupThousands(v2.calories)} kcal, ${v2.proteinG} g protein`));
    await fireEvent.press(screen.getByTestId('targets-update-row'));
    await fireEvent.press(await screen.findByText('Update'));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ targetsVersion: 2, calorieTarget: null, proteinTargetG: null });
    await waitFor(() => expect(screen.queryByTestId('targets-update-row')).toBeNull());
    expect(screen.getByText('Updated. Your targets use the new estimates.')).toBeOnTheScreen();
  });

  it('Update with a dropped override: the open screen shows the new estimate, not the old override (QA 2 on #539)', async () => {
    useAppConfig.setState({ targetsVersion: true });
    serverProfile = { ...BASE, calorieTarget: 4500 };
    setProfile({ ...BASE, calorieTarget: 4500 });
    await openSettings();
    await waitFor(() => expect(screen.getByText('4,500')).toBeOnTheScreen());
    await fireEvent.press(screen.getByTestId('targets-update-row'));
    await fireEvent.press(await screen.findByTestId('targets-update-drop-calories'));
    await fireEvent.press(screen.getByText('Update'));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ targetsVersion: 2, calorieTarget: null });
    await waitFor(() => expect(screen.getByText(groupThousands(v2.calories))).toBeOnTheScreen());
    expect(screen.queryByText('4,500')).toBeNull();
    expect(screen.queryByText('Your override')).toBeNull();
  });
});

describe('Step ceiling (Research #522 S3, profile.md stepRampCap)', () => {
  afterEach(() => useAppConfig.setState({ stepRampCap: false }));

  it('no row without the server flag', async () => {
    await openSettings();
    expect(screen.queryByTestId('step-cap-row')).toBeNull();
  });

  it('shows 8,000 by default; picking 10,000 sends one PUT with stepRampCap and shows it', async () => {
    useAppConfig.setState({ stepRampCap: true });
    await openSettings();
    expect(screen.getByTestId('step-cap-row')).toHaveTextContent(/8,000/);
    await fireEvent.press(screen.getByTestId('step-cap-row'));
    expect(screen.getByRole('radio', { name: '8,000 steps (default)' })).toBeChecked();
    await fireEvent.press(screen.getByRole('radio', { name: '10,000 steps' }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ stepRampCap: 10000 });
    await waitFor(() => expect(screen.getByTestId('step-cap-row')).toHaveTextContent(/10,000/));
    expect(screen.queryByTestId('step-cap-6000')).toBeNull();
  });

  it.each([
    [20000, /12,000/],
    [1000, /6,000/],
  ])('a stored %s outside the range shows the clamped ceiling the check-in uses', async (stored, shown) => {
    useAppConfig.setState({ stepRampCap: true });
    serverProfile = { ...BASE, stepRampCap: stored };
    await openSettings();
    await waitFor(() => expect(screen.getByTestId('step-cap-row')).toHaveTextContent(shown));
  });

  it('with both flags, the step ceiling and Update targets rows both show, the ceiling first', async () => {
    useAppConfig.setState({ stepRampCap: true, targetsVersion: true });
    await openSettings();
    const ids = screen.getAllByTestId(/^(step-cap-row|targets-update-row)$/).map((n) => n.props.testID);
    expect(ids).toEqual(['step-cap-row', 'targets-update-row']);
    useAppConfig.setState({ targetsVersion: false });
  });
});

describe('Steps target and time zone in the app (preferences.md §6)', () => {
  afterEach(() => useAppConfig.setState({ preferences: false, stepRampCap: false }));
  async function openAppearance() {
    await renderRouter(routes, { initialUrl: '/settings/appearance' });
    await waitFor(() => expect((global.fetch as jest.Mock).mock.calls.some(([u]: [unknown]) => String(u).includes('/api/me'))).toBe(true));
    await act(async () => undefined);
  }

  it('no rows without app-config preferences', async () => {
    await openSettings();
    expect(screen.queryByTestId('steps-target-row')).toBeNull();
  });

  it('a hand-set steps target, above the step ceiling, is sent as is in one PUT and shown', async () => {
    useAppConfig.setState({ preferences: true, stepRampCap: true });
    serverProfile = { ...BASE, stepsTarget: 7000 };
    await openSettings();
    await waitFor(() => expect(screen.getByTestId('steps-target-row')).toHaveTextContent(/Steps.*7,000/));
    await fireEvent.press(screen.getByTestId('steps-target-row'));
    await fireEvent.changeText(await screen.findByTestId('steps-target-input'), '15,000');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ stepsTarget: 15000 });
    await waitFor(() => expect(screen.getByTestId('steps-target-row')).toHaveTextContent(/15,000/));
  });

  it('not set reads "Not set"; a value out of range can\'t be saved', async () => {
    useAppConfig.setState({ preferences: true });
    await openSettings();
    await waitFor(() => expect(screen.getByTestId('steps-target-row')).toHaveTextContent(/Not set/));
    await fireEvent.press(screen.getByTestId('steps-target-row'));
    await fireEvent.changeText(await screen.findByTestId('steps-target-input'), '100001');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(puts()).toHaveLength(0);
  });

  it('parses steps: commas and spaces allowed, 0 to 100,000 only', () => {
    expect(parseStepsTarget('12,500')).toBe(12500);
    expect(parseStepsTarget(' 0 ')).toBe(0);
    expect(parseStepsTarget('100000')).toBe(100000);
    for (const bad of ['', '-1', '100001', '1.5', '12k']) expect(parseStepsTarget(bad)).toBeNull();
  });

  it('time zone: shows the profile zone; the phone zone is offered first; a pick is one PUT of the IANA name', async () => {
    useAppConfig.setState({ preferences: true });
    serverProfile = { ...BASE, timezone: 'UTC' };
    await openAppearance();
    await waitFor(() => expect(screen.getByTestId('time-zone-row')).toHaveTextContent(/Time zone.*UTC/));
    await fireEvent.press(screen.getByTestId('time-zone-row'));
    expect(screen.getByTestId('time-zone-UTC')).toBeChecked();
    await fireEvent.changeText(screen.getByTestId('time-zone-search'), 'new york');
    await fireEvent.press(await screen.findByTestId('time-zone-America/New_York'));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ timezone: 'America/New_York' });
    await waitFor(() => expect(screen.getByTestId('time-zone-row')).toHaveTextContent(/America\/New_York/));
  });

  it('zone names only: never an offset', () => {
    expect(isZoneName('America/Chicago')).toBe(true);
    expect(isZoneName('UTC')).toBe(true);
    expect(isZoneName('Etc/GMT+5')).toBe(true);
    for (const bad of ['+05:00', '-0500', 'Not/AZone', '', 'America/Chicago;']) expect(isZoneName(bad)).toBe(false);
  });
});
