/**
 * Opening the check-in by deep link (or as the first screen): expo-router warns, once per route
 * and process, when a `transparentModal` route is the first screen of its stack ("rendered as a
 * card"). /checkin is never the first screen: it opens over Today either way. Its own file, so
 * the once-per-process warning isn't used up by another suite's renders.
 *
 * Fictional sample user (constraints.md), started Monday 2026-11-02: Monday 2026-11-30 is the
 * week-4 check-in.
 */
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { dateOfTrackingDay, type Profile } from '@nokaru/shared';

import CheckInRoute from '@/app/checkin';
import { useAuth } from '@/auth/state';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { mealEntries, weightEntries } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { resetCheckInWeekCache } from '@/features/checkin/model';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { setServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('@/features/checkin/flags', () => ({ CHECKIN_UI_ENABLED: true, MEDICATION_MODE_ENABLED: false }));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => 'test-token'),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const START = '2026-11-02';
const MONDAY = '2026-11-30';
const NOW_ISO = '2026-11-30T12:00:00.000Z';
const SAM: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-02T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 88,
  goalWeightKg: 70,
  startDate: START,
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: 'America/Los_Angeles',
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

/** Four weeks: a daily weigh-in about 0.5 kg a week down and 6 days of meals a week. */
function seedWeeks() {
  for (let n = 1; n <= 28; n++) {
    const date = dateOfTrackingDay(START, n);
    db.insert(weightEntries)
      .values({ clientId: uuid(), updatedAt: NOW_ISO, measuredAt: `${date}T07:00:00.000Z`, localDate: date, weightKg: 100 - (0.5 * (n - 1)) / 7, source: 'manual' })
      .run();
    if (n % 7 !== 0) {
      db.insert(mealEntries)
        .values({ clientId: uuid(), updatedAt: NOW_ISO, eatenAt: `${date}T12:00:00.000Z`, localDate: date, slot: 'lunch', description: 'a sample meal', calories: 1800, proteinG: 100, source: 'manual' })
        .run();
    }
  }
}

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: TodayScreen, checkin: CheckInRoute };

/** The router's warnings: a first-screen modal, or a stale canGoBack read during render. */
const firstScreenWarnings = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => /first screen|canGoBack/.test(String(c[0])));
const realFetch = globalThis.fetch;

beforeEach(() => {
  seq = 0;
  const [y, m, d] = MONDAY.split('-').map(Number);
  const now = new Date(y, m - 1, d, 12).getTime();
  setClock(() => now);
  resetSyncRuntime();
  resetCheckInWeekCache();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: SAM });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  useAuth.setState({ status: 'member' });
  setServerUrl('http://localhost:1337');
  // Nothing here may wait on the network
  globalThis.fetch = jest.fn(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
  seedWeeks();
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  globalThis.fetch = realFetch;
  jest.restoreAllMocks();
});

describe('opening the check-in', () => {
  it('by deep link: the sheet shows over Today, with no first-screen modal warning', async () => {
    const warn = jest.spyOn(console, 'warn');
    await renderRouter(routes, { initialUrl: '/checkin' });
    expect(await screen.findByTestId('checkin-sheet')).toBeOnTheScreen();
    expect(firstScreenWarnings(warn)).toEqual([]);
    expect(screen).toHavePathname('/checkin');
    // Today is underneath: Later goes back to it
    expect(router.canGoBack()).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Later' }));
    expect(await screen.findByTestId('today')).toBeOnTheScreen();
    expect(screen).toHavePathname('/');
    expect(firstScreenWarnings(warn)).toEqual([]);
  });

  it.each(['signedOut', 'loading', 'pending'] as const)(
    'not a member (%s): no Today put underneath; the route waits for the auth gate',
    async (status) => {
      useAuth.setState({ status });
      await renderRouter(routes, { initialUrl: '/checkin' });
      await act(async () => Promise.resolve());
      expect(screen).toHavePathname('/checkin');
      expect(screen.queryByTestId('today')).toBeNull();
      expect(screen.queryByTestId('checkin-sheet')).toBeNull();
      expect(router.canGoBack()).toBe(false);
    },
  );

  it('from the banner: the sheet opens over Today as before', async () => {
    const warn = jest.spyOn(console, 'warn');
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByTestId('checkin-banner'));
    expect(await screen.findByTestId('checkin-sheet')).toBeOnTheScreen();
    expect(screen).toHavePathname('/checkin');
    expect(router.canGoBack()).toBe(true);
    expect(firstScreenWarnings(warn)).toEqual([]);
    await fireEvent.press(screen.getByRole('button', { name: 'Later' }));
    expect(await screen.findByTestId('today')).toBeOnTheScreen();
  });

  it('TalkBack: Today under the sheet is out of reach while it is open, and back after (accessibility sweep)', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByTestId('today')).toHaveProp('importantForAccessibility', 'auto');
    await fireEvent.press(await screen.findByTestId('checkin-banner'));
    expect(await screen.findByTestId('checkin-sheet')).toBeOnTheScreen();
    const today = screen.getByTestId('today', { includeHiddenElements: true });
    expect(today).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(screen.queryByTestId('checkin-banner')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Later' }));
    expect(await screen.findByTestId('today')).toHaveProp('importantForAccessibility', 'auto');
  });
});
