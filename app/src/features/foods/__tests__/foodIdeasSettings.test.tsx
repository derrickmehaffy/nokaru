/**
 * Settings › Food › "Hide food suggestions" (profile.md `eatingDisorderSafe`, food-ideas.md Q2),
 * through the real taps: offered only with the server's flag; a tap sends one PUT with the field and
 * hides every food suggestion at once, offline too; a PUT for any other change never carries it, so
 * a device with an older copy can't turn it back off.
 *
 * Fictional sample user only (the repo is public). Setup as settings/__tests__/targets.test.tsx.
 */
import { Stack } from 'expo-router';
import { Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile } from '@nokaru/shared';

import SettingsIndex from '@/app/settings/index';
import SettingsFood from '@/app/settings/food';
import { apiFetch, AUTH_TOKEN_KEY } from '@/api/client';
import { ME_CACHE_KEY, useAuth } from '@/auth/state';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { resetSyncRuntime } from '@/data/sync';
import { checkinCopy } from '@/features/checkin/copy';
import { FOOD_IDEAS_COPY } from '@/features/foods/copy';
import { foodIdeasHidden } from '@/features/foods/foodIdeas';
import { saveProfileChange } from '@/features/settings/targets';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { setProfile, useProfile } from '@/state/profile';
import { clearProfilePatch, flushProfilePatch } from '@/state/profilePatch';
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
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 88,
  goalWeightKg: 70,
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
/** A PUT waits for this while set (a save still on its way). */
let putHold: Promise<void> | null = null;
/** A PUT answers with this status while set (a refused save). */
let putStatus: number | null = null;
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
    if (putHold) await putHold;
    if (putStatus) return json(putStatus, { error: { status: putStatus, name: 'ValidationError', message: 'Refused' } });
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
  'settings/food': SettingsFood, login: () => <Text>Login</Text> };

async function openSettings() {
  await renderRouter(routes, { initialUrl: '/settings/food' });
  // Settings › section has no profile card: wait for its /api/me fetch to answer (UX deep dive #8)
  await waitFor(() => expect((global.fetch as jest.Mock).mock.calls.some(([u]: [unknown]) => String(u).includes('/api/me'))).toBe(true));
  await act(async () => undefined);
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
  putHold = null;
  putStatus = null;
  calls.length = 0;
  saves = 0;
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  setClock(null);
  clearProfilePatch();
  useProfile.setState({ profile: null });
});

const row = () => screen.getByTestId('food-ideas-row');
const toggle = () => screen.getByRole('switch', { name: new RegExp(`^${FOOD_IDEAS_COPY.title}`) });
const tap = async () => fireEvent.press(toggle());

describe('Hide food suggestions (profile.md eatingDisorderSafe)', () => {
  afterEach(() => useAppConfig.setState({ eatingDisorderSafe: false }));

  it('no row without the server flag (an older server refuses or drops the field)', async () => {
    serverProfile = { ...BASE, eatingDisorderSafe: false };
    await openSettings();
    expect(screen.queryByTestId('food-ideas-row')).toBeNull();
    expect(screen.queryByText(FOOD_IDEAS_COPY.title)).toBeNull();
  });

  it('with the flag: a switch, off; one tap sends one PUT with true, turns it on, and says logging is unchanged', async () => {
    useAppConfig.setState({ eatingDisorderSafe: true });
    serverProfile = { ...BASE, eatingDisorderSafe: false };
    setProfile({ ...BASE, eatingDisorderSafe: false });
    await openSettings();
    expect(row()).toHaveTextContent(new RegExp(FOOD_IDEAS_COPY.sub));
    expect(toggle()).not.toBeChecked();
    await tap();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ eatingDisorderSafe: true });
    expect(await screen.findByText(FOOD_IDEAS_COPY.onNote)).toBeOnTheScreen();
    expect(toggle()).toBeChecked();
    expect(useProfile.getState().profile?.eatingDisorderSafe).toBe(true);
  });

  it('a second tap turns it off again with false', async () => {
    useAppConfig.setState({ eatingDisorderSafe: true });
    serverProfile = { ...BASE, eatingDisorderSafe: true };
    setProfile({ ...BASE, eatingDisorderSafe: true });
    await openSettings();
    await tap();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ eatingDisorderSafe: false });
    expect(await screen.findByText(FOOD_IDEAS_COPY.offNote)).toBeOnTheScreen();
  });

  it('offline: kept in the profile patch, hides food suggestions at once, and is sent later', async () => {
    useAppConfig.setState({ eatingDisorderSafe: true });
    serverProfile = { ...BASE, eatingDisorderSafe: false };
    setProfile({ ...BASE, eatingDisorderSafe: false });
    await openSettings();
    online = false;
    useNetwork.setState({ online: false });
    calls.length = 0;
    await tap();
    expect(puts()).toHaveLength(0);
    await waitFor(() => expect(row()).toHaveTextContent(/Saved on this phone/));
    expect(foodIdeasHidden(useProfile.getState().profile)).toBe(true);
    online = true;
    useNetwork.setState({ online: true });
    await act(async () => void (await flushProfilePatch(apiFetch)));
    expect(puts().at(-1)).toMatchObject({ eatingDisorderSafe: true });
  });

  it('any other profile change leaves it out of the PUT, so a stale copy never turns it back off', async () => {
    serverProfile = { ...BASE, eatingDisorderSafe: true };
    setProfile({ ...BASE, eatingDisorderSafe: true });
    await openSettings();
    await act(async () => void (await saveProfileChange(mockDb, { proteinTargetG: 120 })));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ proteinTargetG: 120 });
    expect(puts()[0]).not.toHaveProperty('eatingDisorderSafe');
  });

  it('a second tap while a save is on its way is ignored; a tap after it lands sends the next change', async () => {
    useAppConfig.setState({ eatingDisorderSafe: true });
    serverProfile = { ...BASE, eatingDisorderSafe: false };
    setProfile({ ...BASE, eatingDisorderSafe: false });
    await openSettings();
    let release!: () => void;
    putHold = new Promise<void>((r) => (release = r));
    await tap();
    await tap(); // still saving: ignored
    await waitFor(() => expect(puts()).toHaveLength(1));
    putHold = null;
    await act(async () => release());
    expect(await screen.findByText(FOOD_IDEAS_COPY.onNote)).toBeOnTheScreen();
    expect(puts()).toEqual([expect.objectContaining({ eatingDisorderSafe: true })]);

    await tap(); // the first save landed: this one counts
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]).toMatchObject({ eatingDisorderSafe: false });
    expect(await screen.findByText(FOOD_IDEAS_COPY.offNote)).toBeOnTheScreen();
  });

  it('a refused save says it could not save', async () => {
    useAppConfig.setState({ eatingDisorderSafe: true });
    serverProfile = { ...BASE, eatingDisorderSafe: false };
    setProfile({ ...BASE, eatingDisorderSafe: false });
    await openSettings();
    putStatus = 400;
    await tap();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(await screen.findByText(checkinCopy['checkin.saveFailed'])).toBeOnTheScreen();
    expect(screen.queryByText(FOOD_IDEAS_COPY.onNote)).toBeNull();
  });
});
