/**
 * A cold start (QA 1 on #395): the widget's "Log meal" (?action=meal) or the "Log food" shortcut
 * (?focus=log) launches the stopped app. Today mounts under the auth gate's cover while /api/me is
 * still loading; the box must not focus (and spend its one-shot) there, but once the gate opens,
 * exactly once. On Android the box then follows up until the keyboard shows (the window may not
 * have had focus yet), within a few tries, and never on a later fold, unfold or return.
 */
import { useEffect, useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { AppState, Keyboard, Platform, Pressable, Text } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import { AuthGate } from '@/auth/gate';
import { useAuth } from '@/auth/state';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { FOCUS_RETRIES, FOCUS_RETRY_MS, FOCUS_SETTLE_MS, LogBox } from '@/features/today/LogBox';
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

// /api/me never answers by itself: each test moves the auth status (loading → member) by hand.
jest.mock('@/auth/state', () => {
  const actual = jest.requireActual<typeof import('@/auth/state')>('@/auth/state');
  return { ...actual, refreshAuth: jest.fn(() => new Promise(() => undefined)) };
});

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

// eslint-disable-next-line @typescript-eslint/no-require-imports
const focusSpy = (require('@react-native/jest-preset/jest/MockNativeMethods') as { default: { focus: jest.Mock } }).default.focus;

// The AppState mock's listeners, by event, so a test can send 'change' and Android's window 'focus'.
type Listener = (arg?: unknown) => void;
const appListeners = new Map<string, Set<Listener>>();
function emitApp(type: string, arg?: unknown) {
  for (const l of [...(appListeners.get(type) ?? [])]) l(arg);
}

const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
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
        <AuthGate>
          <Stack screenOptions={{ headerShown: false }} />
        </AuthGate>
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

// While the gate covers Today its content is hidden from screen readers: query it anyway.
const hidden = { includeHiddenElements: true };
const box = () => screen.getByLabelText('What did you eat?', hidden);
const signIn = () => act(async () => useAuth.setState({ status: 'member' }));

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T10:00:00-08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  // A cold start: the gate is still asking /api/me
  useAuth.setState({ status: 'loading' });
  focusSpy.mockClear();
  setWidth(360);
  appListeners.clear();
  jest.mocked(AppState.addEventListener).mockImplementation(((type: string, l: Listener) => {
    const set = appListeners.get(type) ?? new Set<Listener>();
    set.add(l);
    appListeners.set(type, set);
    return { remove: () => set.delete(l) };
  }) as unknown as typeof AppState.addEventListener);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe.each([
  ['the widget\'s "Log meal"', '/today?action=meal'],
  ['the "Log food" shortcut', '/?focus=log'],
])('a cold start from %s', (_name, url) => {
  it('does not focus under the gate, then focuses once when it opens, never again', async () => {
    await renderRouter(routes, { initialUrl: url });
    await screen.findByTestId('today', hidden);
    // Today is mounted under the cover: no native autoFocus, no imperative focus yet
    expect(screen.getByTestId('auth-gate-cover')).toBeTruthy();
    expect(box()).toHaveProp('autoFocus', false);
    expect(focusSpy).not.toHaveBeenCalled();
    await signIn();
    expect(screen.queryByTestId('auth-gate-cover')).toBeNull();
    expect(focusSpy).toHaveBeenCalledTimes(1);
    // Unfold (the box remounts), fold back, a tab switch and back: no refocus
    await act(async () => setWidth(752));
    await screen.findByTestId('today-wide');
    await act(async () => setWidth(360));
    await act(async () => nav!.push('/progress'));
    await screen.findByText('Progress screen');
    await act(async () => nav!.back());
    await screen.findByTestId('today');
    expect(box()).toHaveProp('autoFocus', false);
    expect(focusSpy).toHaveBeenCalledTimes(1);
    // Never prefilled
    expect(useLogDraft.getState().text).toBe('');
  });

  it('waits for the app to be on show too', async () => {
    await renderRouter(routes, { initialUrl: url });
    await screen.findByTestId('today', hidden);
    await act(async () => emitApp('change', 'background'));
    await signIn();
    expect(focusSpy).not.toHaveBeenCalled();
    await act(async () => emitApp('change', 'active'));
    expect(focusSpy).toHaveBeenCalledTimes(1);
    await act(async () => emitApp('change', 'background'));
    await act(async () => emitApp('change', 'active'));
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });
});

it('a warm start (gate already open) still focuses right away', async () => {
  useAuth.setState({ status: 'member' });
  await renderRouter(routes, { initialUrl: '/today?action=meal' });
  await screen.findByTestId('today');
  expect(box()).toHaveProp('autoFocus', true);
  expect(focusSpy).toHaveBeenCalledTimes(1);
});

describe('on Android, the follow-up until the keyboard shows', () => {
  let keyboardUp = false;
  let onShown: (() => void) | null = null;
  let spies: jest.SpyInstance[] = [];
  const handled = jest.fn();
  // The box inside a route (its voice button needs the router); "ready" opens it, "hide" unmounts it
  function Harness() {
    const [ready, setReady] = useState(false);
    const [shown, setShown] = useState(true);
    return (
      <>
        <Pressable accessibilityRole="button" accessibilityLabel="ready" onPress={() => setReady(true)} />
        <Pressable accessibilityRole="button" accessibilityLabel="hide" onPress={() => setShown(false)} />
        {shown ? (
          <LogBox tz="America/Los_Angeles" onSend={jest.fn()} autoFocus focusReady={ready} onFocusHandled={handled} />
        ) : null}
      </>
    );
  }
  function Plain() {
    return (
      <ThemeProvider>
        <DbProvider db={db}>
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </ThemeProvider>
    );
  }
  /** Mounted not ready (nothing focuses), then the fake clock, then ready: the first focus. */
  async function openBox() {
    await renderRouter({ _layout: Plain, index: Harness }, { initialUrl: '/' });
    await screen.findByLabelText('What did you eat?');
    expect(focusSpy).not.toHaveBeenCalled();
    jest.useFakeTimers();
    await act(async () => fireEvent.press(screen.getByLabelText('ready')));
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(handled).toHaveBeenCalledTimes(1);
  }
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    keyboardUp = false;
    onShown = null;
    handled.mockClear();
    spies = [jest.spyOn(Keyboard, 'isVisible').mockImplementation(() => keyboardUp)];
    spies.push(jest.spyOn(Keyboard, 'addListener').mockImplementation(((type: string, l: () => void) => {
      if (type === 'keyboardDidShow') onShown = l;
      return { remove: () => (onShown === l ? (onShown = null) : undefined) };
    }) as unknown as typeof Keyboard.addListener));
  });
  afterEach(() => {
    jest.useRealTimers();
    // Only these spies (restoreAllMocks would also reset the module mocks above)
    for (const spy of spies) spy.mockRestore();
  });

  it('focuses again when the window gains focus and after a moment, at most FOCUS_RETRIES times', async () => {
    await openBox();
    await act(async () => emitApp('focus'));
    expect(focusSpy).toHaveBeenCalledTimes(2);
    await act(async () => jest.advanceTimersByTime(FOCUS_RETRY_MS + 50));
    expect(focusSpy).toHaveBeenCalledTimes(1 + FOCUS_RETRIES);
    await act(async () => emitApp('focus'));
    await act(async () => jest.advanceTimersByTime(FOCUS_SETTLE_MS));
    expect(focusSpy).toHaveBeenCalledTimes(1 + FOCUS_RETRIES);
    // The one-shot was reported once
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it('stops once the keyboard shows', async () => {
    await openBox();
    keyboardUp = true;
    await act(async () => onShown?.());
    await act(async () => emitApp('focus'));
    await act(async () => jest.advanceTimersByTime(FOCUS_SETTLE_MS));
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });

  it('stops after FOCUS_SETTLE_MS: a later window focus (back from another app) does not refocus', async () => {
    await openBox();
    await act(async () => jest.advanceTimersByTime(FOCUS_SETTLE_MS));
    const calls = focusSpy.mock.calls.length;
    await act(async () => emitApp('focus'));
    expect(focusSpy).toHaveBeenCalledTimes(calls);
  });

  it('an unmount (fold or unfold) ends the follow-ups', async () => {
    await openBox();
    await act(async () => fireEvent.press(screen.getByLabelText('hide')));
    expect(screen.queryByLabelText('What did you eat?')).toBeNull();
    await act(async () => emitApp('focus'));
    await act(async () => jest.advanceTimersByTime(FOCUS_SETTLE_MS));
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });
});
