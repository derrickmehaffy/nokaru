import { Alert, AppState, Vibration, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { GymDayScreen } from '../GymDayScreen';
import { MoveSummary } from '../MoveSummary';
import { ReadinessGate } from '../ReadinessGate';
import { listSessions, saveSession } from '../data';
import { DRAFT_KEY } from '../draft';
import { READINESS_KEY, resetReadinessCache, setReadiness } from '../readiness';
import type { WorkoutSet } from '../schema';

jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const notif = jest.requireMock<{
  scheduleNotificationAsync: jest.Mock;
  cancelScheduledNotificationAsync: jest.Mock;
}>('expo-notifications');

const T0 = Date.parse('2026-11-29T18:00:00.000Z');

let appStateHandler: ((s: AppStateStatus) => void) | null = null;

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(READINESS_KEY);
  Storage.removeItemSync('gym.notifAsked');
  resetReadinessCache();
  notif.scheduleNotificationAsync.mockClear();
  notif.cancelScheduledNotificationAsync.mockClear();
  appStateHandler = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateHandler = handler as (s: AppStateStatus) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function wrap(node: React.ReactElement) {
  return <ThemeProvider>{node}</ThemeProvider>;
}

const done = (exerciseId: string, setIndex: number, weight: number, reps: number): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight,
  unit: 'lb',
  reps,
  done: true,
});

function seed(db: Db, count: number, legPress = 90) {
  for (let i = 1; i <= count; i++) {
    saveSession(db, {
      clientId: `b0000000-0000-4000-8000-00000000000${i}`,
      localDate: '2026-11-20',
      startedAt: `2026-11-2${i}T18:00:00.000Z`,
      endedAt: `2026-11-2${i}T18:50:00.000Z`,
      sequenceNo: i,
      sets: [done('leg-press', 1, legPress, 10)],
      cardio: [],
    });
  }
}

describe('ReadinessGate', () => {
  it('shows the readiness step once, then the gym content', async () => {
    const view = await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    expect(screen.getByTestId('parq-link')).toBeTruthy();
    expect(screen.queryByTestId('gym-content')).toBeNull();
    await fireEvent.press(screen.getByTestId('ready-all-no'));
    // Stop signs come before the first session.
    expect(screen.getByTestId('stop-signs-panel')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('ready-finish'));
    expect(screen.getByTestId('gym-content')).toBeTruthy();
    await view.unmount();

    resetReadinessCache();
    await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    expect(screen.getByTestId('gym-content')).toBeTruthy();
    expect(screen.queryByTestId('parq-link')).toBeNull();
  });

  it('"talk to a doctor" needs an explicit cleared confirm', async () => {
    const view = await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    await fireEvent.press(screen.getByTestId('ready-any-yes'));
    await fireEvent.press(screen.getByTestId('tier-refer'));
    expect(screen.getByTestId('tier-message')).toBeTruthy();
    expect(screen.queryByTestId('ready-continue')).toBeNull();
    await view.unmount();

    // Leaving without confirming keeps the plan on hold.
    resetReadinessCache();
    await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    expect(screen.getByTestId('ready-held')).toBeTruthy();
    expect(screen.queryByTestId('gym-content')).toBeNull();

    await fireEvent.press(screen.getByTestId('ready-redo'));
    await fireEvent.press(screen.getByTestId('ready-any-yes'));
    await fireEvent.press(screen.getByTestId('tier-hold'));
    await fireEvent.press(screen.getByTestId('ready-cleared'));
    expect(screen.queryByTestId('gym-content')).toBeNull();
    await fireEvent.press(screen.getByTestId('ready-cleared-confirm'));
    await fireEvent.press(screen.getByTestId('ready-finish'));
    expect(screen.getByTestId('gym-content')).toBeTruthy();
    expect(JSON.parse(Storage.getItemSync(READINESS_KEY)!)).toMatchObject({ tier: 'hold', cleared: true });
  });
});

function GymText() {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return <Text testID="gym-content">gym</Text>;
}

describe('GymDayScreen', () => {
  beforeEach(() => setReadiness({ tier: 'clear', cleared: false, at: '2026-11-29T00:00:00.000Z' }));

  it('first session: week 1 sets and stop signs shown up front', async () => {
    const db = createDb('memory');
    await render(wrap(<GymDayScreen db={db} />));
    expect(screen.getByTestId('gym-header').props.children).toBe('Session 1 · Week 1 · Easy start');
    expect(screen.getByTestId('first-session-stops')).toBeTruthy();
    // Leg press: warm-up set + 1 working set, with an optional 2nd.
    expect(screen.getByTestId('set-leg-press-0')).toBeTruthy();
    expect(screen.getByTestId('set-leg-press-1')).toBeTruthy();
    expect(screen.queryByTestId('set-leg-press-2')).toBeNull();
    expect(screen.getByTestId('add-set-leg-press')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    expect(screen.getByTestId('set-leg-press-2')).toBeTruthy();
    expect(screen.queryByTestId('add-set-leg-press')).toBeNull();
  });

  it('later weeks: 2 sets, optional 3rd; weight prefilled from last session', async () => {
    const db = createDb('memory');
    seed(db, 3, 92.5);
    await render(wrap(<GymDayScreen db={db} />));
    expect(screen.getByTestId('gym-header').props.children).toBe('Session 4 · Week 2');
    expect(screen.queryByTestId('first-session-stops')).toBeNull();
    // chest press: no warm-up set, 2 working sets.
    expect(screen.getByTestId('set-chest-press-1')).toBeTruthy();
    expect(screen.queryByTestId('set-chest-press-2')).toBeNull();
    expect(screen.getByTestId('add-set-chest-press')).toBeTruthy();
    expect(screen.queryByTestId('add-set-shoulder-press')).toBeNull();
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('92.5');
    expect(screen.getByTestId('weight-chest-press').props.value).toBe('');
  });

  it('stop signs are one tap away', async () => {
    const db = createDb('memory');
    seed(db, 1);
    await render(wrap(<GymDayScreen db={db} />));
    expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
    await fireEvent.press(screen.getByTestId('stop-signs-button'));
    expect(screen.getByTestId('stop-signs-panel')).toBeTruthy();
  });

  it('ticking a set starts a 90 s rest that survives background → foreground and notifies', async () => {
    const db = createDb('memory');
    seed(db, 3);
    await render(wrap(<GymDayScreen db={db} />));
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await flush();
    expect(screen.getByTestId('rest-remaining').props.children).toBe('1:30');
    expect(notif.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    const req = notif.scheduleNotificationAsync.mock.calls[0][0];
    expect(req.trigger.date.getTime()).toBe(T0 + 90_000);

    await advance(30_000);
    expect(screen.getByTestId('rest-remaining').props.children).toBe('1:00');

    // Background for 40 s (no ticks), then foreground: time is from the end stamp.
    await act(async () => appStateHandler?.('background'));
    jest.setSystemTime(T0 + 70_000);
    await act(async () => appStateHandler?.('active'));
    await flush();
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('notif-1');
    await advance(250);
    expect(screen.getByTestId('rest-remaining').props.children).toBe('0:20');

    await advance(20_000);
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(Vibration.vibrate).toHaveBeenCalled();
  });

  it('skip cancels the notification; finish saves a contract row and cancels', async () => {
    const db = createDb('memory');
    seed(db, 3);
    await render(wrap(<GymDayScreen db={db} />));
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await flush();
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('notif-1');
    expect(screen.queryByTestId('rest-panel')).toBeNull();

    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await flush();
    notif.cancelScheduledNotificationAsync.mockClear();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === 'Finish')?.onPress?.();
    });
    await fireEvent.press(screen.getByTestId('finish-save'));
    expect(alert).toHaveBeenCalled();
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('notif-1');
    expect(screen.getByTestId('gym-summary')).toBeTruthy();

    const [row] = listSessions(db, 1);
    expect(row.sequenceNo).toBe(4);
    expect(row.planWeek).toBe(2);
    expect(row.sets.length).toBeLessThanOrEqual(60);
    for (const s of row.sets) {
      expect(s.reps === null || (s.reps >= 0 && s.reps <= 50)).toBe(true);
    }
    expect(row.sets.find((s) => s.exerciseId === 'chest-press' && s.setIndex === 1)).toMatchObject({
      done: true,
      reps: 10,
    });
    expect(row.cardio.length).toBeLessThanOrEqual(4);
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
  });

  it('the draft survives a remount (app kill, fold/unfold)', async () => {
    const db = createDb('memory');
    const first = await render(wrap(<GymDayScreen db={db} />));
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '92.5');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await fireEvent.press(screen.getByTestId('warmup-card-start'));
    await flush();
    await first.unmount();

    jest.setSystemTime(T0 + 60_000);
    await render(wrap(<GymDayScreen db={db} />));
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('92.5');
    expect(screen.getByTestId('toggle-leg-press-1').props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId('warmup-card-remaining').props.children).toBe('4:00');
    expect(screen.getByTestId('rest-remaining').props.children).toBe('0:30');
  });
});

describe('MoveSummary', () => {
  it('asks for readiness first, then shows the next session and recent ones', async () => {
    const db = createDb('memory');
    const onStart = jest.fn();
    const view = await render(wrap(<MoveSummary db={db} onStart={onStart} />));
    expect(screen.getByText('Start with a quick readiness check')).toBeTruthy();
    await view.unmount();

    setReadiness({ tier: 'clear', cleared: false, at: '2026-11-29T00:00:00.000Z' });
    seed(db, 4);
    await render(wrap(<MoveSummary db={db} onStart={onStart} />));
    expect(screen.getByTestId('move-next').props.children).toBe('Next: Session 5 · Week 2 · Full body');
    expect(screen.getAllByTestId('move-recent-row')).toHaveLength(3);
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(onStart).toHaveBeenCalled();
  });
});
