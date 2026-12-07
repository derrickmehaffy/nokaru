/**
 * The desk break's way in (gym-extras.md §2): "Desk break · 2–5 min" in Move's start list on every
 * day. Unlike the core and stretch extra, neither an open session, a strength session saved today
 * nor the readiness check (missing or held) hides it: it's a walk. It sits under the extra's entry
 * (and the walk card), just above Recent sessions. 56 dp, labelled, wraps at 2.0.
 */
import { AppState, PixelRatio, StyleSheet, Vibration, type AppStateStatus } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { useGymChoice } from '@/state/gymChoice';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { saveSession } from '../data';
import { createDraft, DRAFT_KEY, saveDraft } from '../draft';
import { TRIP_KEY } from '../gymToday';
import { MoveSummary } from '../MoveSummary';
import { profileToday } from '../profileDate';
import { READINESS_KEY, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import type { SlotId } from '../library';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  setNotificationHandler: jest.fn(),
}));

const mockDims = { value: { width: 360, height: 840, scale: 3, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));

// Noon UTC on Dec 15 2026; the profile is UTC, so "today" is the 15th whatever the phone's zone.
const T0 = Date.parse('2026-12-15T12:00:00.000Z');
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  setClock(() => Date.now());
  mockDims.value = { width: 360, height: 840, scale: 3, fontScale: 1 };
  db = createDb('memory');
  useProfile.setState({ profile: { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile });
  for (const k of [DRAFT_KEY, TRIP_KEY, READINESS_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  useGymChoice.getState().clear();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(
    (_t, _h: (s: AppStateStatus) => void) => ({ remove: jest.fn() }) as unknown as ReturnType<typeof AppState.addEventListener>,
  );
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
});

afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  useProfile.setState({ profile: null });
});

const move = (onBreak?: () => void, onExtra?: () => void) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <MoveSummary db={db} onStart={jest.fn()} onExtra={onExtra} onBreak={onBreak} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );

const strength = { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb' as const, reps: 10, done: true };

describe('Move: the desk break entry', () => {
  it('"Desk break · 2–5 min": a button, labelled, 56 dp; a tap opens the break', async () => {
    const onBreak = jest.fn();
    await move(onBreak);
    const entry = screen.getByTestId('move-break');
    expect(entry).toHaveTextContent(/Desk break · 2–5 min/);
    expect(entry.props.accessibilityRole).toBe('button');
    expect(entry.props.accessibilityLabel).toBe('Desk break, 2 to 5 minutes. A short walk, then extras if you like.');
    expect(flat(entry).minHeight).toBeGreaterThanOrEqual(56);
    await fireEvent.press(entry);
    expect(onBreak).toHaveBeenCalledTimes(1);
  });

  it("under the extra's entry; with no workouts yet, no Recent workouts after it", async () => {
    await move(jest.fn(), jest.fn());
    const tree = JSON.stringify(screen.toJSON());
    const at = (needle: string) => tree.indexOf(needle);
    expect(at('"testID":"move-extra"')).toBeGreaterThan(0);
    expect(at('"testID":"move-break"')).toBeGreaterThan(at('"testID":"move-extra"'));
    // Recent workouts is left out entirely while there are none (owner request 2026-12-07)
    expect(at('Recent workouts')).toBe(-1);
  });

  it('no entry when the host offers no break', async () => {
    await move();
    expect(screen.queryByTestId('move-break')).toBeNull();
  });

  it('every day: before the readiness check, held, a session open, a strength session saved today', async () => {
    // Before the readiness check.
    Storage.removeItemSync(READINESS_KEY);
    resetReadinessCache();
    let view = await move(jest.fn());
    expect(screen.getByTestId('move-break')).toBeOnTheScreen();
    await view.unmount();
    // Held.
    setReadiness({ tier: 'hold', date: '2026-12-01', cleared: false, notes: { disease: false, joint: false } });
    view = await move(jest.fn(), jest.fn());
    expect(screen.getByTestId('move-held')).toBeOnTheScreen();
    expect(screen.queryByTestId('move-extra')).toBeNull();
    expect(screen.getByTestId('move-break')).toBeOnTheScreen();
    await view.unmount();
    // A session open (Resume).
    setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
    saveDraft(
      createDraft({
        clientId: 'c0000000-0000-4000-8000-0000000000aa',
        sequenceNo: 1,
        localDate: profileToday(),
        now: T0,
        gym: null,
        lastUsed: {} as Record<SlotId, string | null>,
        last: {},
      }),
    );
    view = await move(jest.fn(), jest.fn());
    expect(screen.getByTestId('move-start')).toHaveTextContent(/Resume/);
    expect(screen.queryByTestId('move-extra')).toBeNull();
    expect(screen.getByTestId('move-break')).toBeOnTheScreen();
    await view.unmount();
    Storage.removeItemSync(DRAFT_KEY);
    // A strength session saved today.
    saveSession(db, {
      clientId: 'b0000000-0000-4000-8000-000000000001',
      localDate: profileToday(),
      startedAt: new Date(T0 - 60 * 60_000).toISOString(),
      endedAt: new Date(T0 - 10 * 60_000).toISOString(),
      sequenceNo: 1,
      sets: [strength],
      cardio: [],
    });
    await move(jest.fn(), jest.fn());
    expect(screen.queryByTestId('move-extra')).toBeNull();
    expect(screen.getByTestId('move-break')).toBeOnTheScreen();
  });

  it.each([1, 2])('at %s× on the 360 dp cover: 56 dp, and the words wrap instead of being cut', async (fontScale) => {
    mockDims.value = { ...mockDims.value, fontScale };
    await move(jest.fn());
    const entry = screen.getByTestId('move-break');
    expect(flat(entry).minHeight).toBeGreaterThanOrEqual(56);
    expect(screen.getByText('Desk break · 2–5 min').props.numberOfLines).toBeUndefined();
  });
});
