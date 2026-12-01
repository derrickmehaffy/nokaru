/**
 * (4c) Today's gym session row: once a session is saved on the profile's day, one row under
 * Today's gym card ("Today's gym session · 52 min · 3 sets"), opening App B's review from
 * elsewhere (no `?done=1`). End to end through the real Today and review routes.
 *
 * The profile is UTC. `npm run test:tz` also runs this file in America/Los_Angeles (00:05 UTC on
 * Dec 1 is still Nov 30 on the phone) and Pacific/Auckland (12:30 UTC on Nov 30 is Dec 1 there),
 * so a row keyed to the phone's date would fail the split cases.
 */
import { AppState, StyleSheet, type AppStateStatus } from 'react-native';
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile } from '@nokaru/shared';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import Today from '@/app/(tabs)/index';
import SessionReviewRoute from '@/app/history/session/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { fmt } from '../copy';
import { saveSession } from '../data';
import { clearDraft, DRAFT_KEY, loadDraft } from '../draft';
import { initDraft } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import type { WorkoutSet } from '../schema';

jest.mock('@/auth/client', () => ({
  getMe: jest.fn(() => Promise.reject(new Error('offline'))),
  signOut: jest.fn(async () => undefined),
}));
jest.mock('expo-localization', () => ({
  getLocales: () => [{ currencyCode: 'USD' }],
  getCalendars: () => [{ firstWeekday: 1, uses24hourClock: false }],
}));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
let mockUuid = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `c0000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}`),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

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

let db: Db;
let clockMs: number;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <SheetRoot>
          <Stack screenOptions={{ headerShown: false }} />
        </SheetRoot>
      </DbProvider>
    </ThemeProvider>
  );
}

const routes = {
  _layout: Root,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': Today,
  '(tabs)/move': Move,
  'history/session/[clientId]': SessionReviewRoute,
};

const MIN = 60_000;
/** Noon UTC on Nov 30: Nov 30 in the profile's zone (and in every test zone). */
const NOV30_NOON = Date.parse('2026-11-30T12:00:00.000Z');
/** 00:05 UTC on Dec 1: Dec 1 for the UTC profile, still Nov 30 in Los Angeles. */
const DEC1_0005Z = Date.parse('2026-12-01T00:05:00.000Z');
/** 12:30 UTC on Nov 30: Nov 30 for the UTC profile, already Dec 1 in Auckland. */
const NOV30_1230Z = Date.parse('2026-11-30T12:30:00.000Z');

const GYM = 'b4c00000-0000-4000-8000-000000000001';
const WALK = 'b4c00000-0000-4000-8000-000000000002';
const OLD = 'b4c00000-0000-4000-8000-000000000003';

const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  swapId: null,
  setIndex,
  warmup: false,
  weight: 90,
  unit: 'lb',
  reps: 10,
  done: true,
  ...o,
});

/** A saved strength session: 52 min, 3 working sets done (a warm-up and a not-done set don't count). */
function saveGym(clientId: string, localDate: string, startedAt: number, sequenceNo = 1) {
  saveSession(db, {
    clientId,
    localDate,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date(startedAt + 52 * MIN).toISOString(),
    sequenceNo,
    sets: [
      set('leg-press', 0, { warmup: true, weight: 45 }),
      set('leg-press', 1),
      set('leg-press', 2),
      set('chest-press', 1, { weight: 60 }),
      set('chest-press', 2, { weight: 60, reps: null, done: false }),
    ],
    cardio: [],
  });
}

/** A saved bonus incline walk (no sets): 25 min. */
function saveWalk(clientId: string, localDate: string, startedAt: number, sequenceNo = 1) {
  saveSession(db, {
    clientId,
    localDate,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date(startedAt + 25 * MIN).toISOString(),
    sequenceNo,
    sets: [],
    cardio: [{ kind: 'incline_walk', minutes: 25 }],
  });
}

/** The visible row text: a number and its unit are joined by a no-break space. */
const nb = (s: string) => s.replace(/(\d) /g, '$1\u00A0');
const row = () => screen.getByTestId('today-session-row');
const noRow = () => expect(screen.queryByTestId('today-session-row')).toBeNull();

async function openToday() {
  await renderRouter(routes, { initialUrl: '/' });
  expect(screen.getByTestId('today')).toBeOnTheScreen();
}

beforeEach(() => {
  mockUuid = 0;
  setDims({ width: 360, height: 840, fontScale: 1 });
  clockMs = NOV30_NOON;
  setClock(() => clockMs);
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile });
  Storage.removeItemSync(DRAFT_KEY);
  clearDraft();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-30', cleared: true, notes: { disease: false, joint: false } });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, _handler: (s: AppStateStatus) => void) => {
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  Storage.removeItemSync(DRAFT_KEY);
  useProfile.setState({ profile: null });
  jest.restoreAllMocks();
});

describe("Today's gym session row (4c)", () => {
  it('appears once a session is saved today, right under the gym card', async () => {
    await openToday();
    noRow();
    await act(async () => saveGym(GYM, '2026-11-30', NOV30_NOON - 2 * 60 * MIN));
    // useLive re-reads on the next tick after the write
    expect(await screen.findByTestId('today-session-row')).toBeOnTheScreen();
    expect(screen.getByTestId('today-session-row-text')).toHaveTextContent(nb("Today's gym session · 52 min · 3 sets"));
    // Right under the gym card: the next element in Today's column
    const card = screen.getByTestId('today-workout');
    const siblings = card.parent!.children as unknown as { props: { testID?: string } }[];
    const ids = siblings.map((n) => n.props.testID);
    expect(ids.indexOf('today-session-row')).toBe(ids.indexOf('today-workout') + 1);
  });

  it("isn't there for a session saved yesterday", async () => {
    saveGym(OLD, '2026-11-29', NOV30_NOON - 24 * 60 * MIN);
    await openToday();
    noRow();
  });

  it('with several sessions today, shows the latest one started (a walk reads as History formats it)', async () => {
    saveGym(GYM, '2026-11-30', NOV30_NOON - 4 * 60 * MIN);
    saveWalk(WALK, '2026-11-30', NOV30_NOON - 60 * MIN);
    await openToday();
    expect(screen.getAllByTestId('today-session-row')).toHaveLength(1);
    expect(screen.getByTestId('today-session-row-text')).toHaveTextContent(nb("Today's incline walk · 25 min"));
    expect(row().props.accessibilityLabel).toBe("Today's incline walk, 25 minutes");
  });

  it('follows the profile\'s day, not the phone\'s: 00:05 UTC on Dec 1 with a UTC profile', async () => {
    clockMs = DEC1_0005Z;
    // Nov 30 is the phone's day in Los Angeles; Dec 1 is the profile's.
    saveGym(OLD, '2026-11-30', DEC1_0005Z - 3 * 60 * MIN);
    await openToday();
    noRow();
    await act(async () => saveGym(GYM, '2026-12-01', DEC1_0005Z - MIN, 2));
    expect(await screen.findByTestId('today-session-row-text')).toHaveTextContent(nb("Today's gym session · 52 min · 3 sets"));
    await fireEvent.press(row());
    await screen.findByTestId('session-review');
    expect(screen).toHavePathname(`/history/session/${GYM}`);
  });

  it('follows the profile\'s day, not the phone\'s: 12:30 UTC on Nov 30 with a UTC profile', async () => {
    clockMs = NOV30_1230Z;
    // Dec 1 is the phone's day in Auckland; Nov 30 is the profile's.
    saveGym(GYM, '2026-11-30', NOV30_1230Z - 2 * 60 * MIN);
    await openToday();
    expect(row()).toBeOnTheScreen();
  });

  it("opens the session's review from elsewhere: no ?done=1, so Back and no Done", async () => {
    saveGym(GYM, '2026-11-30', NOV30_NOON - 2 * 60 * MIN);
    await openToday();
    await fireEvent.press(row());
    await screen.findByTestId('session-review');
    expect(screen).toHavePathname(`/history/session/${GYM}`);
    expect(screen).toHaveSearchParams({ clientId: GYM });
    expect(screen.queryByTestId('session-review-done')).toBeNull();
    expect(screen.getByLabelText('Back')).toBeOnTheScreen();
  });

  it('is hidden while a session is open (the gym card shows Resume instead)', async () => {
    saveGym(GYM, '2026-11-30', NOV30_NOON - 4 * 60 * MIN);
    const draft = initDraft(db);
    expect(loadDraft()?.sequenceNo).toBe(2);
    await openToday();
    noRow();
    expect(within(screen.getByTestId('today-workout')).getByText(fmt('move.resume', { n: draft.sequenceNo }))).toBeOnTheScreen();
  });

  it('is one spoken button with the units in words, and a hint', async () => {
    saveGym(GYM, '2026-11-30', NOV30_NOON - 2 * 60 * MIN);
    await openToday();
    expect(row().props.accessibilityRole).toBe('button');
    expect(row().props.accessibilityLabel).toBe("Today's gym session, 52 minutes, 3 sets");
    expect(row().props.accessibilityLabel).not.toMatch(/\bmin\b/);
    expect(row().props.accessibilityHint).toBe('Open the review of this gym session');
    // On a wrap, a number keeps its unit (the matcher above normalises spaces, so check the raw text)
    expect(screen.getByTestId('today-session-row-text').props.children).toBe("Today's gym session · 52\u00A0min · 3\u00A0sets");
    expect(screen.getByRole('button', { name: "Today's gym session, 52 minutes, 3 sets" })).toBeOnTheScreen();
  });

  it('wraps without clipping at 360 dp and 200% text, and stays at least 48 dp tall', async () => {
    setDims({ width: 360, fontScale: 2 });
    saveGym(GYM, '2026-11-30', NOV30_NOON - 2 * 60 * MIN);
    await openToday();
    const style = StyleSheet.flatten(row().props.style);
    expect(style.height).toBeUndefined();
    expect(style.minHeight).toBeGreaterThanOrEqual(48);
    for (const t of within(row()).getAllByText(/./)) {
      expect(t.props.numberOfLines).toBeUndefined();
      expect(t.props.adjustsFontSizeToFit).toBeUndefined();
    }
    expect(screen.getByTestId('today-session-row-text')).toHaveTextContent(nb("Today's gym session · 52 min · 3 sets"));
  });
});
