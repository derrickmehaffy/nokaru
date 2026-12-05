/**
 * The log box's link focus is one-shot (App 3's review of #395): the widget's "Log meal"
 * (?action=meal) and the "Log food" shortcut (?focus=log) focus it once per launch. Unfolding (360 →
 * 752 dp swaps Today's layout, so LogBox remounts) or switching tabs away and back never focuses it
 * again, so the keyboard doesn't pop up long after the tap.
 */
import { useEffect } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Text } from 'react-native';
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import TodayLink from '@/app/today';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// A reactive stand-in for useWindowDimensions so the width can change mid-test (fold/unfold).
const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setWidth(width: number) {
  mockDims.value = { ...mockDims.value, width };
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

// The TextInput mock's instance methods are one shared jest.fn each: count imperative focuses.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const focusSpy = (require('@react-native/jest-preset/jest/MockNativeMethods') as { default: { focus: jest.Mock } }).default.focus;

const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1994-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-01',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: 'America/Los_Angeles',
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
let nav: ReturnType<typeof useRouter> | null = null;
function GrabRouter() {
  const router = useRouter();
  useEffect(() => {
    nav = router;
  }, [router]);
  return null;
}
function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <GrabRouter />
        {/* A stack stands in for the tabs (bottom tabs need real safe-area metrics in tests): going
            to another screen and back blurs Today without unmounting it, as a tab switch does. */}
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = {
  _layout: Root,
  index: TodayScreen,
  today: TodayLink,
  progress: () => <Text>Progress screen</Text>,
};

const box = () => screen.getByLabelText('What did you eat?');
/** autoFocus of the box on screen now, and the imperative focuses so far. */
const focusState = () => ({ autoFocus: box().props.autoFocus as boolean, calls: focusSpy.mock.calls.length });

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T10:00:00-08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  focusSpy.mockClear();
  setWidth(360);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

async function unfoldAndFoldBack() {
  await act(async () => setWidth(752));
  await screen.findByTestId('today-wide');
  // The wide layout mounted a new log box: it starts unfocused
  expect(focusState()).toEqual({ autoFocus: false, calls: 1 });
  await act(async () => setWidth(360));
  expect(screen.queryByTestId('today-wide')).toBeNull();
  expect(focusState()).toEqual({ autoFocus: false, calls: 1 });
}

describe('the widget\'s "Log meal" focuses once', () => {
  it('?action=meal focuses the box once', async () => {
    await renderRouter(routes, { initialUrl: '/today?action=meal' });
    await screen.findByTestId('today');
    expect(focusState()).toEqual({ autoFocus: true, calls: 1 });
  });

  it('an unfold (360 → 752 dp remounts the box) and a fold back do not refocus', async () => {
    await renderRouter(routes, { initialUrl: '/today?action=meal' });
    await screen.findByTestId('today');
    await unfoldAndFoldBack();
  });

  it('a tab switch away and back does not refocus', async () => {
    await renderRouter(routes, { initialUrl: '/today?action=meal' });
    await screen.findByTestId('today');
    await act(async () => nav!.push('/progress'));
    await screen.findByText('Progress screen');
    await act(async () => nav!.back());
    await screen.findByTestId('today');
    expect(focusSpy).toHaveBeenCalledTimes(1);
    // And an unfold after that still doesn't
    await unfoldAndFoldBack();
  });
});

describe('the "Log food" shortcut (?focus=log) focuses once too', () => {
  it('focuses on launch, and not again on unfold, fold or a tab switch', async () => {
    await renderRouter(routes, { initialUrl: '/?focus=log' });
    await screen.findByTestId('today');
    expect(box()).toHaveProp('autoFocus', true);
    focusSpy.mockClear();
    await act(async () => setWidth(752));
    await screen.findByTestId('today-wide');
    expect(box()).toHaveProp('autoFocus', false);
    await act(async () => setWidth(360));
    expect(box()).toHaveProp('autoFocus', false);
    await act(async () => nav!.push('/progress'));
    await screen.findByText('Progress screen');
    await act(async () => nav!.back());
    await screen.findByTestId('today');
    expect(box()).toHaveProp('autoFocus', false);
    expect(focusSpy).not.toHaveBeenCalled();
  });
});

describe('the "Log food" shortcut while Today is already showing (QA 2, 1.7 smoke)', () => {
  /** A link to the open screen (`nokaru:///?focus=log` while Today shows): its params change in place. */
  const shortcut = () => act(async () => nav!.setParams({ focus: 'log' }));

  it('focuses the box once, in the same box (no remount), and the param is cleared', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    expect(focusState()).toEqual({ autoFocus: false, calls: 0 });
    await shortcut();
    // The box on screen is the one already there (mounted without autoFocus); it was focused once
    await waitFor(() => expect(focusState()).toEqual({ autoFocus: false, calls: 1 }));
    expect(screen).toHaveSearchParams({});
    // Re-renders (typing) never focus it again
    await act(async () => useLogDraft.getState().setText('soup'));
    await act(async () => useLogDraft.getState().setText('soup and bread'));
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });

  it('each new shortcut focuses again, once each, after a launch by the shortcut too', async () => {
    await renderRouter(routes, { initialUrl: '/?focus=log' });
    await screen.findByTestId('today');
    // The launch's focus (autoFocus on mount); the param is then cleared, so the next tap is new
    await waitFor(() => expect(screen).toHaveSearchParams({}));
    const before = focusSpy.mock.calls.length;
    await shortcut();
    await waitFor(() => expect(focusSpy).toHaveBeenCalledTimes(before + 1));
    await shortcut();
    await waitFor(() => expect(focusSpy).toHaveBeenCalledTimes(before + 2));
    // A tab switch away and back after that does not refocus
    await act(async () => nav!.push('/progress'));
    await screen.findByText('Progress screen');
    await act(async () => nav!.back());
    await screen.findByTestId('today');
    expect(focusSpy).toHaveBeenCalledTimes(before + 2);
  });
});
