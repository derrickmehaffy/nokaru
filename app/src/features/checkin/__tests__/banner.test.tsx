/**
 * K4: the Monday check-in banner on Today. Dates are the profile's days (useProfileToday); the
 * profile here is in the process zone (this suite runs under UTC, Pacific/Auckland and
 * America/New_York), so every clock below is a local wall time built with the local Date
 * constructor. profileDay.test.tsx covers a profile and a phone in different zones.
 */
import { Stack } from 'expo-router';
import { AppState, StyleSheet } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import CheckInRoute from '@/app/checkin';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { resetSyncRuntime } from '@/data/sync';
import { checkInBannerState } from '@/features/checkin/banner';
import { completeCheckIn, saveCheckIn } from '@/features/checkin/data';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

const mockFlag = { on: true };
jest.mock('@/features/checkin/flags', () => ({
  get CHECKIN_UI_ENABLED() {
    return mockFlag.on;
  },
}));

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

const READY = 'Your week in review is ready';
const SAFETY = 'Your week in review · one thing to look at first';

/** A local wall time on a `YYYY-MM-DD` date, in the process zone. */
const local = (date: string, h = 12, m = 0) => {
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(y, mo - 1, d, h, m).getTime();
};

// The fictional sample user (constraints.md). Started on Monday 2026-11-16: Monday 2026-11-30
// is day 15, two complete weeks, so the week in review is Nov 23–29.
const SAM: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-16T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-16',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  // The profile's zone is the phone's here (profileDay.test.tsx splits them)
  timezone: deviceTimeZone(),
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
let clockMs: number;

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

async function renderToday() {
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByTestId('today');
}

async function seedMeal(date: string, calories: number) {
  await enqueue(db, {
    entity: 'meal_entries',
    clientId: globalThis.crypto.randomUUID(),
    op: 'create',
    payload: {
      eatenAt: new Date(local(date, 13)).toISOString(),
      localDate: date,
      slot: 'lunch',
      description: 'Something',
      calories,
      proteinG: 30,
      source: 'manual',
    },
  });
}

/** A low-intake week in review (Nov 23–29 averaging 800 kcal): `safety.lowWeek`. */
async function seedLowWeek() {
  for (const d of ['2026-11-24', '2026-11-25', '2026-11-26']) await seedMeal(d, 800);
}

/** The rendered tree as one string, to compare where two elements sit. */
const treeText = () => JSON.stringify(screen.toJSON());

const isRed = (c: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c);
  if (!m) return /red/i.test(c);
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16));
  return r > 170 && g < 110 && b < 110;
};
function colours(node: unknown, out: string[] = []): string[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((n) => colours(n, out));
    return out;
  }
  const n = node as { props?: { style?: unknown }; children?: unknown };
  const style = StyleSheet.flatten(n.props?.style as never) as Record<string, unknown> | undefined;
  for (const [k, v] of Object.entries(style ?? {})) if (/color/i.test(k) && typeof v === 'string') out.push(v);
  colours(n.children, out);
  return out;
}

let fetchMock: jest.Mock;
const realFetch = globalThis.fetch;

beforeEach(() => {
  mockFlag.on = true;
  clockMs = local('2026-11-30');
  setClock(() => clockMs);
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: SAM });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  setDims({ width: 360, fontScale: 1 });
  // Any request hangs forever: nothing the banner shows may wait on one.
  fetchMock = jest.fn(() => new Promise(() => undefined));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  globalThis.fetch = realFetch;
});

describe('the Monday check-in banner', () => {
  it('on a due Monday Today shows "Your week in review is ready"', async () => {
    await renderToday();
    const banner = screen.getByTestId('checkin-banner');
    expect(banner).toBeOnTheScreen();
    expect(screen.getByText(READY)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: READY })).toBeOnTheScreen();
    expect(screen.queryByText(SAFETY)).toBeNull();
  });

  it('with a safety message the banner reads "Your week in review · one thing to look at first"', async () => {
    await seedLowWeek();
    await renderToday();
    expect(screen.getByText(SAFETY)).toBeOnTheScreen();
    expect(screen.queryByText(READY)).toBeNull();
    // Calm: no red anywhere in the banner, and the same icon as the plain variant.
    expect(colours(screen.toJSON()).filter(isRed)).toEqual([]);
    expect(screen.queryByText('warning')).toBeNull();
    expect(screen.queryByText('error')).toBeNull();
  });

  it('the variant comes from the shared decision on local rows', async () => {
    expect(checkInBannerState(db, { today: '2026-11-30', profile: SAM })).toEqual({ kind: 'ready', weekOf: '2026-11-30', weekNo: 2 });
    await seedLowWeek();
    expect(checkInBannerState(db, { today: '2026-11-30', profile: SAM })).toEqual({ kind: 'safety', weekOf: '2026-11-30', weekNo: 2 });
    // Tuesday of the same week still reviews Nov 23–29
    expect(checkInBannerState(db, { today: '2026-12-01', profile: SAM })).toMatchObject({ kind: 'safety' });
  });

  it('tapping opens the check-in; Later closes it and the banner stays for the rest of the day', async () => {
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: READY }));
    expect(await screen.findByTestId('checkin')).toBeOnTheScreen();
    expect(screen).toHavePathname('/checkin');
    await fireEvent.press(screen.getByRole('button', { name: 'Later' }));
    expect(await screen.findByTestId('today')).toBeOnTheScreen();
    expect(screen.getByText(READY)).toBeOnTheScreen();
    // Later records nothing: no check_ins row, so it is due all day (and all week)
    expect(checkInBannerState(db, { today: '2026-11-30', profile: SAM })).toMatchObject({ kind: 'ready' });
  });

  it('with safety, tapping opens the same check-in route', async () => {
    await seedLowWeek();
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: SAFETY }));
    expect(await screen.findByTestId('checkin')).toBeOnTheScreen();
  });

  it('the banner shows through Sunday until the check-in is completed, then goes', () => {
    const state = (today: string) => checkInBannerState(db, { today, profile: SAM });
    for (const d of ['2026-11-30', '2026-12-02', '2026-12-06']) expect(state(d)).toMatchObject({ kind: 'ready', weekOf: '2026-11-30' });
    completeCheckIn(db, { weekOf: '2026-11-30', weekNo: 2 });
    for (const d of ['2026-11-30', '2026-12-03', '2026-12-06']) expect(state(d)).toBeNull();
    // the next Monday is a new week
    expect(state('2026-12-07')).toMatchObject({ kind: 'ready', weekOf: '2026-12-07', weekNo: 3 });
  });

  it('on Sunday it is still on Today, and completing it removes it live', async () => {
    clockMs = local('2026-12-06', 20);
    await renderToday();
    expect(screen.getByText(READY)).toBeOnTheScreen();
    await act(async () => {
      completeCheckIn(db, { weekOf: '2026-11-30', weekNo: 2 });
    });
    await waitFor(() => expect(screen.queryByTestId('checkin-banner')).toBeNull());
  });

  it('an opened but not completed check-in keeps the banner', async () => {
    saveCheckIn(db, { weekOf: '2026-11-30', weekNo: 2, adjustmentResponse: 'later' });
    await renderToday();
    expect(screen.getByText(READY)).toBeOnTheScreen();
  });

  it('no banner before the first complete tracking week', async () => {
    // Started Saturday Nov 28: Monday Nov 30 is day 3
    useProfile.setState({ profile: { ...SAM, startDate: '2026-11-28' } });
    await renderToday();
    expect(screen.queryByTestId('checkin-banner')).toBeNull();
    // A mid-week start (Tuesday Nov 24): Monday Nov 30 is day 7, still no complete week…
    expect(checkInBannerState(db, { today: '2026-11-30', profile: { ...SAM, startDate: '2026-11-24' } })).toBeNull();
    // …and Monday Dec 7 (day 14) has one
    expect(checkInBannerState(db, { today: '2026-12-07', profile: { ...SAM, startDate: '2026-11-24' } })).toMatchObject({ weekNo: 1 });
    // No profile yet: nothing
    expect(checkInBannerState(db, { today: '2026-11-30', profile: null })).toBeNull();
  });

  it("the Monday boundary is the profile's midnight (here the phone's zone too)", async () => {
    const appStateSpy = jest.spyOn(AppState, 'addEventListener');
    useProfile.setState({ profile: { ...SAM, startDate: '2026-11-23' } });
    clockMs = local('2026-11-29', 23, 30);
    await renderToday();
    expect(screen.queryByTestId('checkin-banner')).toBeNull();
    // Past local midnight the app comes back to the foreground on Monday
    clockMs = local('2026-11-30', 0, 30);
    const handlers = appStateSpy.mock.calls.filter(([type]) => type === 'change').map(([, h]) => h);
    await act(async () => handlers.forEach((h) => h('active')));
    expect(await screen.findByText(READY)).toBeOnTheScreen();
  });

  it('the banner sits below the sync banner slot, and both can show', async () => {
    useNetwork.setState({ online: false });
    await seedMeal('2026-11-30', 400); // a pending op while offline
    await renderToday();
    expect(screen.getByText('Offline · 1 waiting to sync')).toBeOnTheScreen();
    expect(screen.getByText(READY)).toBeOnTheScreen();
    const tree = treeText();
    expect(tree.indexOf('Offline · 1 waiting to sync')).toBeLessThan(tree.indexOf(READY));
    // …and above the hero
    expect(tree.indexOf(READY)).toBeLessThan(tree.indexOf('kcal left'));
  });

  it('the banner is computed from local tables and never awaits the network', async () => {
    await seedLowWeek();
    await renderToday();
    // Shown on the first render (no findBy): every request hangs, and none was for check-ins
    expect(screen.getByText(SAFETY)).toBeOnTheScreen();
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.filter((u) => /check-ins/.test(u))).toEqual([]);
  });

  it('matches TodayMonday-cover: a 56 dp row at 360 dp; fontScale 2 wraps rather than clips', async () => {
    await seedLowWeek();
    setDims({ width: 360, fontScale: 2 });
    await renderToday();
    const banner = screen.getByTestId('checkin-banner');
    const style = StyleSheet.flatten(banner.props.style);
    expect(style.minHeight).toBeGreaterThanOrEqual(56);
    expect(style.height).toBeUndefined();
    expect(style.borderRadius).toBe(14);
    const title = screen.getByText(SAFETY);
    expect(title.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(title.props.style).height).toBeUndefined();
    expect(screen.getByTestId('checkin-banner-icon')).toBeOnTheScreen();
  });

  it('matches TodayMonday-inner: at 752 dp it heads the right column, under the sync slot', async () => {
    setDims({ width: 752, fontScale: 1 });
    await renderToday();
    expect(screen.getByTestId('today-wide')).toBeOnTheScreen();
    const tree = treeText();
    expect(tree.indexOf(READY)).toBeGreaterThan(-1);
    expect(tree.indexOf(READY)).toBeLessThan(tree.indexOf('What did you eat?'));
    setDims({ width: 752, fontScale: 2 });
    expect(screen.getByText(READY).props.numberOfLines).toBeUndefined();
  });

  describe('behind CHECKIN_UI_ENABLED (off on main until the sheet is done)', () => {
    it('with the flag off there is no banner', async () => {
      mockFlag.on = false;
      await renderToday();
      expect(screen.queryByTestId('checkin-banner')).toBeNull();
      expect(checkInBannerState(db, { today: '2026-11-30', profile: SAM })).toBeNull();
    });

    it('with the flag off /checkin goes back to Today', async () => {
      mockFlag.on = false;
      await renderRouter(routes, { initialUrl: '/checkin' });
      expect(await screen.findByTestId('today')).toBeOnTheScreen();
      expect(screen.queryByTestId('checkin')).toBeNull();
    });
  });
});
