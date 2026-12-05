/**
 * The core and stretch extra's ways in (gym-extras.md §1, option A):
 * - the gym day: one collapsed row after the finisher, labelled, with its sub-line; opening it never
 *   changes the draft, Finish's sets-left count, what a save would store (the review) or the live
 *   snapshot;
 * - Move: the same "Extra: core and stretch · about 8 min" label as the gym day's row, on a day with no gym session (none open, no strength
 *   session saved today), once the readiness check is cleared.
 */
import { AppState, PixelRatio, StyleSheet, Vibration, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { outbox } from '@/data/schema';
import { createGym } from '@/features/gyms/data';
import { useGymChoice } from '@/state/gymChoice';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { EXTRA_MINUTES } from '../extra';
import { saveSession } from '../data';
import { createDraft, DRAFT_KEY, loadDraft, saveDraft, toSessionInput } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { TRIP_KEY } from '../gymToday';
import { buildSnapshot } from '../live/snapshot';
import { extraOffered, MoveSummary } from '../MoveSummary';
import { profileToday } from '../profileDate';
import { READINESS_KEY, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import type { SlotId } from '../library';
import type { WorkoutSet } from '../schema';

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

// Noon UTC on Dec 15 2026; the profile is UTC, so "today" is the 15th whatever the phone's zone.
const T0 = Date.parse('2026-12-15T12:00:00.000Z');
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const workingSet: WorkoutSet = { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;

let db: Db;
let fontScale = 1;

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  setClock(() => Date.now());
  mockUuid = 0;
  fontScale = 1;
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
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => fontScale);
});

afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  useProfile.setState({ profile: null });
});

async function openGymDay(onOpenExtra?: () => void) {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <GymDayScreen db={db} keepAwake={false} onOpenExtra={onOpenExtra} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
}

describe('the gym day: the extra row after the finisher', () => {
  it('one collapsed row right after the finisher, before Finish; its words, sub-line, label and 56 dp', async () => {
    createGym(db, { name: 'Big box', preset: 'big-box', isDefault: true });
    await openGymDay(jest.fn());
    // In the list's tree order: the finisher, the extra, then Finish and save.
    const tree = JSON.stringify(screen.toJSON());
    const at = (id: string) => tree.indexOf(`"testID":"${id}"`);
    expect(at('finisher-card')).toBeGreaterThan(0);
    expect(at('extra-row')).toBeGreaterThan(at('finisher-card'));
    expect(at('finish-save')).toBeGreaterThan(at('extra-row'));
    expect(within(screen.getByTestId('gym-day-list')).getByTestId('extra-row')).toBeOnTheScreen();
    const row = screen.getByTestId('extra-row');
    expect(screen.getByTestId('extra-row-text')).toHaveTextContent('Extra: core and stretch · about 8 min');
    expect(screen.getByTestId('extra-row-sub')).toHaveTextContent("Optional. Doesn't count as a session.");
    expect(row.props.accessibilityRole).toBe('button');
    expect(row.props.accessibilityLabel).toBe("Extra: core and stretch, about 8 minutes. Optional. Doesn't count as a session.");
    expect(flat(row).minHeight).toBeGreaterThanOrEqual(56);
    // Collapsed: a chevron to its own screen, no moves, timers or buttons in the list.
    expect(within(row).getByText('chevron_right', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('extra-screen')).toBeNull();
    expect(screen.queryByTestId('extra-start')).toBeNull();
    // One line at 1.0.
    expect(screen.getByTestId('extra-row-text').props.numberOfLines).toBe(1);
  });

  it('at 2.0 the row wraps its words instead of cutting them', async () => {
    fontScale = 2;
    await openGymDay(jest.fn());
    expect(screen.getByTestId('extra-row-text').props.numberOfLines).toBeUndefined();
    expect(flat(screen.getByTestId('extra-row')).minHeight).toBeGreaterThanOrEqual(56);
  });

  it('no row when the host offers no extra', async () => {
    await openGymDay();
    expect(screen.queryByTestId('extra-row')).toBeNull();
  });

  it("opening it changes nothing: the draft, Finish's sets left, what a save stores, the live snapshot, the outbox", async () => {
    createGym(db, { name: 'Big box', preset: 'big-box', isDefault: true });
    const onOpenExtra = jest.fn();
    await openGymDay(onOpenExtra);
    // A set ticked, so the draft has something in it.
    await fireEvent.press(screen.getAllByTestId(/^toggle-leg-press-\d+$/)[0]);
    const before = Storage.getItemSync(DRAFT_KEY);
    const draft = loadDraft()!;
    const snapshotBefore = buildSnapshot(draft, { version: 1, units: 'lb', now: T0 });
    const sessionBefore = JSON.stringify(toSessionInput(draft, T0));
    const queued = db.select().from(outbox).all().length;
    await fireEvent.press(screen.getByTestId('finish-save'));
    // Finish asks in the app's own sheet (ConfirmSheet); Keep going closes it, nothing saved
    const finishBefore = screen.getByTestId('finish-confirm-title').props.children as string;
    expect(finishBefore).toMatch(/sets? left/);
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.no'] }));
    expect(screen.queryByTestId('finish-confirm-panel')).toBeNull();

    await fireEvent.press(screen.getByTestId('extra-row'));
    expect(onOpenExtra).toHaveBeenCalledTimes(1);
    expect(Storage.getItemSync(DRAFT_KEY)).toBe(before);
    const after = loadDraft()!;
    expect(buildSnapshot(after, { version: 1, units: 'lb', now: T0 })).toEqual(snapshotBefore);
    expect(JSON.stringify(toSessionInput(after, T0))).toBe(sessionBefore);
    expect(JSON.stringify(snapshotBefore)).not.toMatch(/extra|core|stretch/i);
    expect(sessionBefore).not.toMatch(/extra|core|stretch/i);
    expect(db.select().from(outbox).all().length).toBe(queued);
    await fireEvent.press(screen.getByTestId('finish-save'));
    expect(screen.getByTestId('finish-confirm-title').props.children).toBe(finishBefore);
  });
});

const moveWith = (onExtra?: () => void) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>
      <MoveSummary db={db} onStart={jest.fn()} onExtra={onExtra} />
    </ThemeProvider>
  </SafeAreaProvider>
);

describe('Move: the extra on a day with no gym session', () => {
  it('the rule: cleared, no session open, no strength session saved today', () => {
    expect(extraOffered({ cleared: true, resuming: false, strengthToday: false })).toBe(true);
    expect(extraOffered({ cleared: true, resuming: true, strengthToday: false })).toBe(false);
    expect(extraOffered({ cleared: true, resuming: false, strengthToday: true })).toBe(false);
    expect(extraOffered({ cleared: false, resuming: false, strengthToday: false })).toBe(false);
  });

  it('nothing today: the same "about 8 min" label as the gym day\'s row, labelled, 56 dp; a tap opens it', async () => {
    const onExtra = jest.fn();
    await render(moveWith(onExtra));
    const entry = screen.getByTestId('move-extra');
    expect(entry).toHaveTextContent(/Extra: core and stretch · about 8 min/);
    expect(entry.props.accessibilityLabel).toBe(fmt('extra.row.a11y', { min: EXTRA_MINUTES }));
    expect(flat(entry).minHeight).toBeGreaterThanOrEqual(56);
    await fireEvent.press(entry);
    expect(onExtra).toHaveBeenCalledTimes(1);
  });

  it('a session open (Resume): no entry', async () => {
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
    await render(moveWith(jest.fn()));
    expect(screen.getByTestId('move-start')).toHaveTextContent(/Resume/);
    expect(screen.queryByTestId('move-extra')).toBeNull();
  });

  it('a strength session saved today: no entry; one saved yesterday: the entry', async () => {
    saveSession(db, {
      clientId: 'b0000000-0000-4000-8000-000000000001',
      localDate: profileToday(),
      startedAt: new Date(T0 - 60 * 60_000).toISOString(),
      endedAt: new Date(T0 - 10 * 60_000).toISOString(),
      sequenceNo: 1,
      sets: [workingSet],
      cardio: [],
    });
    const view = await render(moveWith(jest.fn()));
    expect(screen.queryByTestId('move-extra')).toBeNull();
    await view.unmount();

    db = createDb('memory');
    saveSession(db, {
      clientId: 'b0000000-0000-4000-8000-000000000002',
      localDate: '2026-12-14',
      startedAt: new Date(T0 - 86_400_000).toISOString(),
      endedAt: new Date(T0 - 86_400_000 + 50 * 60_000).toISOString(),
      sequenceNo: 1,
      sets: [workingSet],
      cardio: [],
    });
    await render(moveWith(jest.fn()));
    expect(screen.getByTestId('move-extra')).toBeOnTheScreen();
  });

  it('a bonus walk saved today (no sets) is not a gym session: the entry stays', async () => {
    saveSession(db, {
      clientId: 'd0000000-0000-4000-8000-000000000009',
      localDate: profileToday(),
      startedAt: new Date(T0 - 30 * 60_000).toISOString(),
      endedAt: new Date(T0 - 5 * 60_000).toISOString(),
      sequenceNo: 1,
      sets: [],
      cardio: [{ kind: 'incline_walk', minutes: 25, inclinePct: 4, speed: 3.1 }],
    });
    await render(moveWith(jest.fn()));
    expect(screen.getByTestId('move-extra')).toBeOnTheScreen();
  });

  it('held by the readiness check, or before it: no entry', async () => {
    setReadiness({ tier: 'refer', date: '2026-12-01', cleared: false, notes: { disease: false, joint: false } });
    const view = await render(moveWith(jest.fn()));
    expect(screen.queryByTestId('move-extra')).toBeNull();
    await view.unmount();
    Storage.removeItemSync(READINESS_KEY);
    resetReadinessCache();
    await render(moveWith(jest.fn()));
    expect(screen.queryByTestId('move-extra')).toBeNull();
  });

  it('no entry when the host offers no extra', async () => {
    await render(moveWith());
    expect(screen.queryByTestId('move-extra')).toBeNull();
  });
});
