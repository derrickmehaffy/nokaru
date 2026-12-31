import { AppState, Linking, Platform, Vibration, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { GymDayScreen, KEEP_AWAKE_TAG } from '../GymDayScreen';
import { MoveSummary } from '../MoveSummary';
import { trainingPlans } from '../trainingPlansSchema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { ReadinessGate } from '../ReadinessGate';
import { listSessions, saveSession } from '../data';
import { DRAFT_KEY } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { imageSearchUrl, machineSearchUrl } from '@/features/exercises/imageSearch';
import { clearStaleRestCountdown } from '../restAlerts';
import { foregroundBehavior, REST_KIND } from '../notify';
import { localToday, READINESS_KEY, resetReadinessCache, setReadiness } from '../readiness';
import type { WorkoutSet } from '../schema';
import V1_DRAFT from './fixtures/draft-v1.json';

/** Open a collapsed exercise (gym density A): tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  const row = screen.queryByTestId(`row-${slot}`);
  if (row) await fireEvent.press(row);
}


jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
const keepAwake = jest.requireMock<{ activateKeepAwakeAsync: jest.Mock; deactivateKeepAwake: jest.Mock }>(
  'expo-keep-awake',
);
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const notif = jest.requireMock<{
  getPermissionsAsync: jest.Mock;
  requestPermissionsAsync: jest.Mock;
  scheduleNotificationAsync: jest.Mock;
  cancelScheduledNotificationAsync: jest.Mock;
  getExactAlarmPermissionsAsync: jest.Mock;
  requestExactAlarmPermissionsAsync: jest.Mock;
  addNotificationReceivedListener: jest.Mock;
}>('expo-notifications');
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
const countdown = jest.requireMock<{ showRestCountdown: jest.Mock; clearRestCountdown: jest.Mock }>('../restCountdown');
// The session card's "Up next" (Research 38, item 2): the real title, the post spied
jest.mock('../sessionCard', () => ({ ...jest.requireActual('../sessionCard'), showUpNextCard: jest.fn() }));
const sessionCard = jest.requireMock<{ showUpNextCard: jest.Mock }>('../sessionCard');

const T0 = Date.parse('2026-11-29T18:00:00.000Z');

let appStateHandler: ((s: AppStateStatus) => void) | null = null;

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(READINESS_KEY);
  Storage.removeItemSync('gym.notifAsked');
  Storage.removeItemSync('gym.restNotifId');
  Storage.removeItemSync('gym.stopSignsSeen');
  Storage.removeItemSync(EXACT_ASK_KEY);
  countdown.showRestCountdown.mockClear();
  countdown.clearRestCountdown.mockClear();
  notif.getExactAlarmPermissionsAsync.mockClear();
  notif.requestExactAlarmPermissionsAsync.mockClear();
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

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };

function wrap(node: React.ReactElement) {
  return (
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>{node}</ThemeProvider>
    </SafeAreaProvider>
  );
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

const CLEARED = { tier: 'start' as const, date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } };

async function answer(map: Record<string, 'yes' | 'no'>) {
  for (const id of ['symptoms', 'disease', 'active', 'joint', 'other']) {
    await fireEvent.press(screen.getByTestId(`q-${id}-${map[id] ?? 'no'}`));
  }
  await fireEvent.press(screen.getByTestId('ready-submit'));
}


/** Swap now opens from the card's ⋯ menu (gym density E): ⋯, then Swap. */
async function openSwapMenu(slot: string) {
  await expand(slot);
  await fireEvent.press(screen.getByTestId(`more-${slot}`));
  await fireEvent.press(screen.getByTestId(`swap-open-${slot}`));
}

describe('ReadinessGate', () => {
  it('runs once: all no → result → full stop signs once → gym; never again after', async () => {
    const view = await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    expect(screen.getByTestId('learn-more')).toBeTruthy();
    expect(screen.queryByTestId('gym-content')).toBeNull();
    await answer({});
    expect(screen.getByTestId('ready-result-title').props.children).toBe("You're ready to start");
    expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
    await fireEvent.press(screen.getByTestId('ready-continue'));
    // The full list, once, as the last step of the check.
    expect(screen.getByTestId('stop-signs-panel')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('ready-finish'));
    expect(screen.getByTestId('gym-content')).toBeTruthy();
    await view.unmount();

    resetReadinessCache();
    await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    expect(screen.getByTestId('gym-content')).toBeTruthy();
    expect(screen.queryByTestId('ready-submit')).toBeNull();
    const stored = JSON.parse(Storage.getItemSync(READINESS_KEY)!);
    expect(stored).toMatchObject({ tier: 'start', cleared: false });
    expect(stored).not.toHaveProperty('answers');
  });

  it('submit waits for all five answers', async () => {
    await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    await fireEvent.press(screen.getByTestId('q-symptoms-no'));
    await fireEvent.press(screen.getByTestId('ready-submit'));
    expect(screen.queryByTestId('ready-result-title')).toBeNull();
  });

  it('refer: "start with walking" keeps the plan held; "I\'ve checked" opens it', async () => {
    const view = await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    await answer({ disease: 'yes' });
    expect(screen.getByTestId('ready-result-title').props.children).toBe('A quick check-up first is a good idea');
    await fireEvent.press(screen.getByTestId('ready-refer-walk'));
    expect(screen.getByTestId('ready-held')).toBeTruthy();
    expect(screen.queryByTestId('gym-content')).toBeNull();
    await view.unmount();

    resetReadinessCache();
    await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    expect(screen.getByTestId('ready-held')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('ready-held-checked'));
    // Confirming still shows the full stop signs before the plan opens.
    expect(screen.getByTestId('stop-signs-panel')).toBeTruthy();
    expect(screen.queryByTestId('gym-content')).toBeNull();
    await fireEvent.press(screen.getByTestId('ready-finish'));
    expect(screen.getByTestId('gym-content')).toBeTruthy();
    expect(JSON.parse(Storage.getItemSync(READINESS_KEY)!)).toMatchObject({ tier: 'refer', cleared: true });
  });

  it('hold needs the explicit "I\'ve checked with a doctor"', async () => {
    await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    await answer({ symptoms: 'yes', joint: 'yes' });
    expect(screen.getByTestId('ready-result-title').props.children).toBe('Check with a doctor first');
    expect(screen.queryByTestId('ready-continue')).toBeNull();
    expect(JSON.parse(Storage.getItemSync(READINESS_KEY)!)).toMatchObject({ tier: 'hold', cleared: false });
    await fireEvent.press(screen.getByTestId('ready-hold-checked'));
    await fireEvent.press(screen.getByTestId('ready-finish'));
    expect(screen.getByTestId('gym-content')).toBeTruthy();
  });

  it('the first time (no readiness record), the intro is about the first gym session', async () => {
    await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    expect(screen.getByTestId('ready-intro')).toHaveTextContent(copy['ready.intro']);
    expect(screen.queryByText(copy['readiness.intro.recheck'])).toBeNull();
  });

  it('a recheck (a readiness record exists): "A quick check on how you\'re feeling now."', async () => {
    // A held plan's "Quick readiness check" redo.
    setReadiness({ tier: 'hold', date: '2026-11-20', cleared: false, notes: { disease: false, joint: false } });
    const view = await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    await fireEvent.press(screen.getByTestId('ready-redo'));
    expect(screen.getByTestId('ready-intro')).toHaveTextContent(copy['readiness.intro.recheck']);
    await view.unmount();

    // The gym day's readiness link, with a cleared record.
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await fireEvent.press(screen.getByTestId('readiness-open'));
    expect(screen.getByTestId('ready-intro')).toHaveTextContent("A quick check on how you're feeling now.");
    expect(screen.queryByText(/before your first gym session/)).toBeNull();
  });

  it('shows the disease note for known disease while already active', async () => {
    await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    await answer({ disease: 'yes', active: 'yes' });
    expect(screen.getByTestId('ready-note-disease')).toBeTruthy();
  });
});

function GymText() {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return <Text testID="gym-content">gym</Text>;
}

describe('GymDayScreen', () => {
  beforeEach(() => {
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
  });

  it('first session: week 1 sets; one calm, labelled stop-signs button, no full list', async () => {
    const db = createDb('memory');
    await render(wrap(<GymDayScreen db={db} />));
    expect(screen.getByTestId('gym-header').props.children).toBe('Full body · Week 1 · Easy start');
    expect(screen.getByTestId('stop-signs-button')).toBeTruthy();
    expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
    // Leg press: warm-up set + 1 working set, with an optional 2nd.
    await expand('leg-press');
    expect(screen.getByTestId('set-leg-press-0')).toBeTruthy();
    await expand('leg-press');
    expect(screen.getByTestId('set-leg-press-1')).toBeTruthy();
    expect(screen.queryByTestId('set-leg-press-2')).toBeNull();
    await expand('leg-press');
    expect(screen.getByTestId('add-set-leg-press')).toBeTruthy();
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    await expand('leg-press');
    expect(screen.getByTestId('set-leg-press-2')).toBeTruthy();
    // Past the plan's sets, Add a set stays (owner feedback 2026-12-16), named for the next one
    expect(screen.getByTestId('add-set-leg-press')).toHaveTextContent(copy['lift.optional3rd'], { exact: false });
  });

  it('later weeks: 2 sets, optional 3rd; weight prefilled from last session', async () => {
    const db = createDb('memory');
    seed(db, 3, 92.5);
    await render(wrap(<GymDayScreen db={db} />));
    expect(screen.getByTestId('gym-header').props.children).toBe('Full body · Week 2');
    // chest press: opened first (Start now), so it is the first lift and has a warm-up (warm-up
    // ramp), then its 2 working sets.
    await expand('chest-press');
    expect(screen.getByTestId('set-chest-press-2')).toBeTruthy();
    expect(screen.queryByTestId('set-chest-press-3')).toBeNull();
    await expand('chest-press');
    expect(screen.getByTestId('add-set-chest-press')).toBeTruthy();
    // The shoulder press has no optional set in the plan, but Add a set is there (owner feedback 2026-12-16)
    await expand('shoulder-press');
    expect(screen.getByTestId('add-set-shoulder-press')).toBeTruthy();
    await expand('leg-press');
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('92.5');
    await expand('chest-press');
    expect(screen.getByTestId('weight-chest-press').props.value).toBe('');
  });

  it('stop signs are one tap away: the top bar\'s labelled button opens the sheet', async () => {
    const db = createDb('memory');
    seed(db, 1);
    await render(wrap(<GymDayScreen db={db} />));
    expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
    expect(screen.queryByTestId('stop-signs-row-open')).toBeNull();
    await fireEvent.press(screen.getByTestId('stop-signs-button'));
    expect(screen.getByTestId('stop-signs-panel')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('stop-signs-close'));
    expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
  });

  it('its readiness check (the "Quick readiness check" link) clears the status bar: its own SafeAreaProvider in the Modal', async () => {
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await fireEvent.press(screen.getByTestId('readiness-open'));
    const intro = screen.getByTestId('ready-intro');
    // Walk up from the check's text: a SafeAreaProvider sits between it and the Modal, so the
    // check reads the Modal window's insets, not the outer provider's.
    const chain: string[] = [];
    for (let n = intro.parent; n; n = n.parent) chain.push(typeof n.type === 'string' ? n.type : (n.type as { displayName?: string; name?: string }).displayName ?? (n.type as { name?: string }).name ?? '');
    const provider = chain.indexOf('RNCSafeAreaProvider');
    const modal = chain.findIndex((t) => /Modal/.test(t));
    expect(provider).toBeGreaterThanOrEqual(0);
    expect(modal).toBeGreaterThan(provider);
    expect(screen.getByTestId('readiness-modal-safe-area')).toContainElement(intro);
  });

  it('offers the re-check after a year', async () => {
    setReadiness({ ...CLEARED, date: '2025-11-01' });
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    expect(screen.getByTestId('recheck-due')).toBeTruthy();
  });

  it('ticking a set starts a 90 s rest that survives background → foreground and notifies', async () => {
    const db = createDb('memory');
    seed(db, 3);
    await render(wrap(<GymDayScreen db={db} />));
    await expand('chest-press');
    // Set 1 (the first lift's warm-up is row 0, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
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
    await expand('chest-press');
    // Set 1 (the first lift's warm-up is row 0, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
    await flush();
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('notif-1');
    expect(screen.queryByTestId('rest-panel')).toBeNull();

    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await flush();
    notif.cancelScheduledNotificationAsync.mockClear();
    await fireEvent.press(screen.getByTestId('finish-save'));
    // Sets are left: it asks in the app's own sheet (ConfirmSheet), and Finish there saves
    expect(screen.getByTestId('finish-confirm-panel')).toBeOnTheScreen();
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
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
    await expand('leg-press');
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '92.5');
    await expand('leg-press');
    // Set 1: at 92.5 lb leg press has two warm-ups (45 × 8 → 65 × 4, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-leg-press-2'));
    await fireEvent.press(screen.getByTestId('warmup-card-start'));
    await flush();
    await first.unmount();

    jest.setSystemTime(T0 + 60_000);
    await render(wrap(<GymDayScreen db={db} />));
    await expand('leg-press');
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('92.5');
    await expand('leg-press');
    expect(screen.getByTestId('toggle-leg-press-2').props.accessibilityState).toMatchObject({ checked: true });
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

    setReadiness(CLEARED);
    seed(db, 4);
    await render(wrap(<MoveSummary db={db} onStart={onStart} />));
    expect(screen.getByTestId('move-next').props.children).toBe('Next: Full body · Week 2');
    // Recent workouts: every saved session (up to 7), newest first
    expect(screen.getAllByTestId('move-recent-row')).toHaveLength(4);
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(onStart).toHaveBeenCalled();
  });

  it('with an active custom plan, the next card names the plan’s next day (QA 2 on #855)', async () => {
    const db = createDb('memory');
    setReadiness(CLEARED);
    useAppConfig.setState({ trainingPlans: true });
    const lift = { key: 'a-row', exerciseId: 'seated-row', sets: 2, optionalSets: 0, repMin: 8, repMax: 12, restSec: 90, warmup: false, progression: 'double' };
    db.insert(trainingPlans)
      .values({
        clientId: 'p1', documentId: 'plandoc1', updatedAt: new Date(T0).toISOString(), deletedAt: null, name: 'Example plan', source: 'scratch', templateId: null, weeks: 4,
        days: [{ key: 'a', name: 'Pull day', warmupMin: 5, finisherMin: 0, lifts: [lift] }], weekdays: null, lighterWeeks: [], weekSets: [], active: true, revision: 1,
      } as never)
      .run();
    await render(wrap(<MoveSummary db={db} onStart={jest.fn()} />));
    expect(screen.getByTestId('move-next').props.children).toBe('Next: Pull day · Week 1');
    resetAppConfig();
  });
});

describe('gate inside the gym day screen', () => {
  const held = { tier: 'hold' as const, date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } };

  it('rendered directly while held, it shows the held screen and no plan', async () => {
    setReadiness(held);
    const onExit = jest.fn();
    await render(wrap(<GymDayScreen db={createDb('memory')} onExit={onExit} />));
    expect(screen.getByTestId('ready-held')).toBeTruthy();
    expect(screen.queryByTestId('gym-day')).toBeNull();
    expect(screen.queryByTestId('machine-leg-press')).toBeNull();
    await fireEvent.press(screen.getByTestId('ready-held-back'));
    expect(onExit).toHaveBeenCalled();
  });

  it('refer held: shows the walking card', async () => {
    setReadiness({ ...held, tier: 'refer' });
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    expect(screen.getByTestId('walking-card')).toBeTruthy();
  });

  it('with no readiness yet, the check runs first and offers Back', async () => {
    const onExit = jest.fn();
    await render(wrap(<GymDayScreen db={createDb('memory')} onExit={onExit} />));
    expect(screen.getByTestId('ready-submit')).toBeTruthy();
    expect(screen.queryByTestId('gym-day')).toBeNull();
    await fireEvent.press(screen.getByTestId('ready-back'));
    expect(onExit).toHaveBeenCalled();
  });

  it('"Not now" on a hold result keeps the plan held', async () => {
    const view = await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await answer({ symptoms: 'yes' });
    await fireEvent.press(screen.getByTestId('ready-not-now'));
    expect(screen.getByTestId('ready-held')).toBeTruthy();
    expect(screen.queryByTestId('gym-day')).toBeNull();
    await view.unmount();
    resetReadinessCache();
    expect(JSON.parse(Storage.getItemSync(READINESS_KEY)!)).toMatchObject({ tier: 'hold', cleared: false });
  });

  it('shows the full stop-signs list once to anyone who has not seen it, then never again', async () => {
    setReadiness(CLEARED);
    const db = createDb('memory');
    const first = await render(wrap(<GymDayScreen db={db} />));
    expect(screen.getByTestId('stop-signs-panel')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('stop-signs-close'));
    expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
    await first.unmount();
    await render(wrap(<GymDayScreen db={db} />));
    expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
    expect(screen.getByTestId('stop-signs-button')).toBeTruthy();
  });
});

describe('MoveSummary while held', () => {
  it('offers no Start; "I\'ve checked with my doctor" unlocks it directly', async () => {
    setReadiness({ tier: 'refer', date: '2026-01-01', cleared: false, notes: { disease: false, joint: false } });
    const onStart = jest.fn();
    await render(wrap(<MoveSummary db={createDb('memory')} onStart={onStart} />));
    expect(screen.getByTestId('move-held')).toBeTruthy();
    expect(screen.queryByTestId('move-start')).toBeNull();
    expect(screen.queryByText('Start')).toBeNull();
    expect(screen.getByTestId('walking-card')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('move-held-cleared'));
    expect(screen.getByTestId('move-start')).toBeTruthy();
    expect(onStart).not.toHaveBeenCalled();
    const stored = JSON.parse(Storage.getItemSync(READINESS_KEY)!);
    // The device-local date (T0 is already Nov 30 east of UTC+6).
    expect(stored).toMatchObject({ tier: 'refer', cleared: true, date: localToday(T0) });
  });
});

describe('swap sheet', () => {
  beforeEach(() => {
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
  });

  it('picking a swap shows its name and cue, prefills from its own history and saves swapId', async () => {
    const db = createDb('memory');
    saveSession(db, {
      clientId: 'b0000000-0000-4000-8000-000000000001',
      localDate: '2026-11-20',
      startedAt: '2026-11-20T18:00:00.000Z',
      endedAt: '2026-11-20T18:50:00.000Z',
      sequenceNo: 1,
      sets: [
        done('leg-press', 1, 90, 10),
        { ...done('leg-press', 1, 30, 12), swapId: 'goblet-squat' },
      ],
      cardio: [],
    });
    await render(wrap(<GymDayScreen db={db} />));
    await expand('leg-press');
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('90');
    await openSwapMenu('leg-press');
    expect(screen.getByTestId('swap-sheet-leg-press')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('swap-leg-press-goblet-squat'));
    await expand('leg-press');
    expect(screen.getByTestId('name-leg-press').props.children).toBe('Goblet squat to a bench');
    await expand('leg-press');
    expect(screen.getByTestId('swapped-leg-press')).toBeTruthy();
    // How to set up starts closed (task COVER): the swap's own cue is in it.
    await fireEvent.press(screen.getByTestId('howto-leg-press'));
    await expand('leg-press');
    expect(screen.getByText('Hold a dumbbell at your chest, feet a bit wider than hips.')).toBeTruthy();
    await expand('leg-press');
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('30');

    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await flush();
    await fireEvent.press(screen.getByTestId('finish-save'));
    // Sets are left: Finish in the app's own sheet (ConfirmSheet)
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
    const [row] = listSessions(db, 1);
    const legSets = row.sets.filter((x) => x.exerciseId === 'leg-press');
    expect(legSets.every((x) => x.swapId === 'goblet-squat')).toBe(true);
    // Summary counts working sets only (the warm-up set isn't counted).
    expect(screen.getByText('1 min · 1 set')).toBeTruthy();
  });

  it('each machine card has "What it looks like ↗", an image search that follows the swap', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    try {
      await render(wrap(<GymDayScreen db={createDb('memory')} />));
      for (const id of ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press']) {
        await expand(id);
        expect(screen.getByTestId(`look-${id}`)).toHaveTextContent('What it looks like ↗');
        // No picture box any more
        expect(screen.queryByTestId(`image-${id}`, { includeHiddenElements: true })).toBeNull();
      }
      await expand('leg-press');
      await fireEvent.press(screen.getByRole('link', { name: 'Search images of Leg press, opens browser' }));
      expect(open).toHaveBeenLastCalledWith(imageSearchUrl('leg-press'));
      await openSwapMenu('leg-press');
      await fireEvent.press(screen.getByTestId('swap-leg-press-goblet-squat'));
      await expand('leg-press');
      await fireEvent.press(screen.getByTestId('look-leg-press'));
      expect(open).toHaveBeenLastCalledWith(imageSearchUrl('goblet-squat'));
    } finally {
      open.mockRestore();
    }
  });

  it('a swap changes the link: it searches for what is done now (PM on #225)', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    try {
      await render(wrap(<GymDayScreen db={createDb('memory')} />));
      await expand('leg-press');
      expect(screen.getByRole('link', { name: 'Search images of Leg press, opens browser' })).toBeTruthy();
      await openSwapMenu('leg-press');
      await fireEvent.press(screen.getByTestId('swap-leg-press-goblet-squat'));
      await expand('leg-press');
      expect(screen.queryByRole('link', { name: 'Search images of Leg press, opens browser' })).toBeNull();
      await fireEvent.press(screen.getByRole('link', { name: /^Search images of Goblet squat/ }));
      expect(open).toHaveBeenLastCalledWith(imageSearchUrl('goblet-squat'));
    } finally {
      open.mockRestore();
    }
  });

  it("the warm-up and finisher cards link to their machine's image search when opened", async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    try {
      await render(wrap(<GymDayScreen db={createDb('memory')} />));
      // Collapsed: no link (the cover stays short); opened: the machine's search
      expect(screen.queryByTestId('warmup-card-look')).toBeNull();
      await fireEvent.press(screen.getByTestId('warmup-card-toggle'));
      expect(screen.getByTestId('warmup-card-look')).toHaveTextContent('What it looks like ↗');
      await fireEvent.press(screen.getByTestId('warmup-card-look'));
      expect(open).toHaveBeenLastCalledWith(machineSearchUrl('treadmill'));
      await fireEvent.press(screen.getByTestId('finisher-card-toggle'));
      expect(screen.getByTestId('finisher-card-look')).toBeTruthy();
    } finally {
      open.mockRestore();
    }
  });

  it('lists the swaps this gym can do', async () => {
    // No gym: the big-box plan, which has no resistance bands.
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await openSwapMenu('shoulder-press');
    for (const id of ['db-shoulder-press', 'high-incline-db-press', 'standing-db-press']) {
      expect(screen.getByTestId(`swap-shoulder-press-${id}`)).toBeTruthy();
    }
    // The current exercise isn't offered, and neither is what the gym can't do.
    expect(screen.queryByTestId('swap-shoulder-press-machine')).toBeNull();
    expect(screen.queryByTestId('swap-shoulder-press-band-overhead-press')).toBeNull();
    await fireEvent.press(screen.getByTestId('swap-close'));
    await openSwapMenu('lat-pulldown');
    expect(screen.getByTestId('swap-lat-pulldown-db-pullover')).toBeTruthy();
    expect(screen.queryByTestId('swap-lat-pulldown-band-pulldown')).toBeNull();
  });

  it('switching back to the machine restores the machine history', async () => {
    const db = createDb('memory');
    seed(db, 1, 95);
    await render(wrap(<GymDayScreen db={db} />));
    await openSwapMenu('leg-press');
    await fireEvent.press(screen.getByTestId('swap-leg-press-box-squat-bw'));
    await expand('leg-press');
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('');
    await openSwapMenu('leg-press');
    await fireEvent.press(screen.getByTestId('swap-leg-press-machine'));
    await expand('leg-press');
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('95');
  });
});

describe('weight input and notifications', () => {
  beforeEach(() => {
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
  });

  it('caps at 2000 and 2 decimals with an inline note; the stepper is comma-safe', async () => {
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await expand('chest-press');
    await fireEvent.changeText(screen.getByTestId('weight-chest-press'), '2500');
    await expand('chest-press');
    expect(screen.getByTestId('weight-chest-press').props.value).toBe('2000');
    await expand('chest-press');
    expect(screen.getByTestId('weight-cap-chest-press')).toBeTruthy();
    await expand('chest-press');
    await fireEvent.changeText(screen.getByTestId('weight-chest-press'), '92,5');
    await expand('chest-press');
    expect(screen.getByTestId('weight-chest-press').props.value).toBe('92.5');
    expect(screen.queryByTestId('weight-cap-chest-press')).toBeNull();
    // +5 from an off-grid 92.5 snaps up to the next plate (95), not 97.5 (owner's 1.2.1 feedback)
    await fireEvent.press(screen.getByLabelText('Chest press weight up 5 pounds'));
    await expand('chest-press');
    expect(screen.getByTestId('weight-chest-press').props.value).toBe('95');
  });

  it('two quick rests leave one notification: the first is cancelled', async () => {
    let n = 0;
    notif.scheduleNotificationAsync.mockImplementation(async () => `id-${++n}`);
    const db = createDb('memory');
    seed(db, 3);
    await render(wrap(<GymDayScreen db={db} />));
    await expand('chest-press');
    // Set 1 (the first lift's warm-up is row 0, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-2'));
    await flush();
    await flush();
    expect(notif.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
    expect(notif.cancelScheduledNotificationAsync).toHaveBeenCalledWith('id-1');
    expect(Storage.getItemSync('gym.restNotifId')).toBe('id-2');
    notif.scheduleNotificationAsync.mockImplementation(async () => 'notif-1');
  });

  it('the foreground handler hides only the rest-timer notification', () => {
    const ours = foregroundBehavior({ request: { content: { data: { kind: REST_KIND } } } });
    const other = foregroundBehavior({ request: { content: { data: { kind: 'something-else' } } } });
    expect(ours.shouldShowBanner).toBe(false);
    expect(other.shouldShowBanner).toBe(true);
    expect(other.shouldShowList).toBe(true);
  });
});

const URGENT = 'If you have chest pain or discomfort right now, or it comes on at rest, call emergency services.';

describe('hold: the emergency line', () => {
  const held = { tier: 'hold' as const, date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } };

  it('the copy is verbatim from the readiness research (Option C)', () => {
    expect(copy['ready.result.hold.urgent']).toBe(URGENT);
  });

  it('shows on the hold result', async () => {
    await render(wrap(<ReadinessGate><GymText /></ReadinessGate>));
    await answer({ symptoms: 'yes' });
    expect(screen.getByTestId('ready-hold-urgent')).toBeTruthy();
    expect(screen.getByText(URGENT)).toBeTruthy();
  });

  it('shows on the held gym screen, announced as an alert', async () => {
    setReadiness(held);
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    expect(screen.getByTestId('ready-held')).toBeTruthy();
    const line = screen.getByTestId('ready-hold-urgent');
    expect(line.props.accessibilityRole).toBe('alert');
    expect(screen.getByText(URGENT)).toBeTruthy();
  });

  it('shows on the held Move card', async () => {
    setReadiness(held);
    await render(wrap(<MoveSummary db={createDb('memory')} onStart={jest.fn()} />));
    expect(screen.getByTestId('move-held')).toBeTruthy();
    expect(screen.getByText(URGENT)).toBeTruthy();
  });

  it('is not shown for the refer tier', async () => {
    setReadiness({ ...held, tier: 'refer' });
    await render(wrap(<MoveSummary db={createDb('memory')} onStart={jest.fn()} />));
    expect(screen.queryByTestId('ready-hold-urgent')).toBeNull();
  });
});

describe('keep-awake', () => {
  beforeEach(() => {
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
    keepAwake.activateKeepAwakeAsync.mockClear();
    keepAwake.deactivateKeepAwake.mockClear();
  });

  it('is held while the gym day shows and released on unmount', async () => {
    const view = await render(wrap(<GymDayScreen db={createDb('memory')} />));
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith(KEEP_AWAKE_TAG);
    expect(keepAwake.deactivateKeepAwake).not.toHaveBeenCalled();
    await view.unmount();
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledWith(KEEP_AWAKE_TAG);
  });

  it('follows focus: released on blur, held again on focus', async () => {
    const db = createDb('memory');
    const view = await render(wrap(<GymDayScreen db={db} keepAwake />));
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledTimes(1);
    await view.rerender(wrap(<GymDayScreen db={db} keepAwake={false} />));
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledTimes(1);
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledTimes(1);
    await view.rerender(wrap(<GymDayScreen db={db} keepAwake />));
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledTimes(2);
  });

  it('is never held on the held (readiness) screen', async () => {
    setReadiness({ ...CLEARED, tier: 'hold' });
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    expect(keepAwake.activateKeepAwakeAsync).not.toHaveBeenCalled();
  });
});

describe('rest countdown notification (background only)', () => {
  async function startRestOnGymDay() {
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
    const db = createDb('memory');
    seed(db, 3);
    const view = await render(wrap(<GymDayScreen db={db} />));
    await expand('chest-press');
    // Set 1 (the first lift's warm-up is row 0, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
    await flush();
    return view;
  }

  it('background during rest shows the session card: the set next, counting to the rest end, under "Rest done"\'s tag', async () => {
    await startRestOnGymDay();
    expect(countdown.showRestCountdown).not.toHaveBeenCalled();
    await act(async () => appStateHandler?.('background'));
    expect(countdown.showRestCountdown).toHaveBeenCalledTimes(1);
    const [endAt, title, body, card] = countdown.showRestCountdown.mock.calls[0];
    expect(endAt).toBe(T0 + 90_000);
    // Set 1 was ticked before its warm-up: the next set offered (as Log as planned's) is the warm-up
    expect(title).toBe('Chest press · warm-up');
    expect(body).toBe('Rest');
    expect(`${title} ${body}`).not.toMatch(/\d:\d\d/);
    // The lock screen's public version names no lift; "Rest done" (same tag) replaces it at the end
    expect(card).toEqual({ publicTitle: 'Gym session · resting', tag: `gym-rest-${T0 + 90_000}` });
    expect(sessionCard.showUpNextCard).not.toHaveBeenCalled();
  });

  it('background between sets shows "Up next" (no countdown)', async () => {
    await startRestOnGymDay();
    await advance(90_250);
    countdown.showRestCountdown.mockClear();
    sessionCard.showUpNextCard.mockClear();
    await act(async () => appStateHandler?.('background'));
    expect(countdown.showRestCountdown).not.toHaveBeenCalled();
    expect(sessionCard.showUpNextCard).toHaveBeenCalledTimes(1);
  });

  it('return to the app (active) clears it', async () => {
    await startRestOnGymDay();
    await act(async () => appStateHandler?.('background'));
    countdown.clearRestCountdown.mockClear();
    await act(async () => appStateHandler?.('active'));
    expect(countdown.clearRestCountdown).toHaveBeenCalled();
  });

  it('rest end (the endAt timer) clears it', async () => {
    await startRestOnGymDay();
    countdown.clearRestCountdown.mockClear();
    await advance(90_250);
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(countdown.clearRestCountdown).toHaveBeenCalled();
  });

  it('"Rest done" delivered clears it', async () => {
    let received: ((n: unknown) => void) | undefined;
    notif.addNotificationReceivedListener.mockImplementation((h: (n: unknown) => void) => {
      received = h;
      return { remove: jest.fn() };
    });
    await startRestOnGymDay();
    await act(async () => appStateHandler?.('background'));
    countdown.clearRestCountdown.mockClear();
    await act(async () => received?.({ request: { content: { data: { kind: REST_KIND } } } }));
    expect(countdown.clearRestCountdown).toHaveBeenCalledTimes(1);
  });

  it('skip clears it', async () => {
    await startRestOnGymDay();
    countdown.clearRestCountdown.mockClear();
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(countdown.clearRestCountdown).toHaveBeenCalled();
  });

  it('finish clears it, and backgrounding on the summary shows nothing', async () => {
    await startRestOnGymDay();
    countdown.clearRestCountdown.mockClear();
    await fireEvent.press(screen.getByTestId('finish-save'));
    // Sets are left: Finish in the app's own sheet (ConfirmSheet)
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
    expect(screen.getByTestId('gym-summary')).toBeTruthy();
    expect(countdown.clearRestCountdown).toHaveBeenCalled();
    sessionCard.showUpNextCard.mockClear();
    await act(async () => appStateHandler?.('background'));
    expect(countdown.showRestCountdown).not.toHaveBeenCalled();
    expect(sessionCard.showUpNextCard).not.toHaveBeenCalled();
  });

  it('discard clears it', async () => {
    await startRestOnGymDay();
    countdown.clearRestCountdown.mockClear();
    await fireEvent.press(screen.getByTestId('discard'));
    // The sheet's Discard is press and hold (Hold to finish's pattern): a full hold, then release.
    await fireEvent(screen.getByTestId('discard-yes'), 'pressIn');
    await fireEvent(screen.getByTestId('discard-yes'), 'longPress');
    await fireEvent(screen.getByTestId('discard-yes'), 'pressOut');
    expect(countdown.clearRestCountdown).toHaveBeenCalled();
  });

  it('unmount of the gym day clears it', async () => {
    const view = await startRestOnGymDay();
    await act(async () => appStateHandler?.('background'));
    countdown.clearRestCountdown.mockClear();
    await view.unmount();
    expect(countdown.clearRestCountdown).toHaveBeenCalled();
  });

  it('background outside rest shows nothing', async () => {
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await act(async () => appStateHandler?.('background'));
    expect(countdown.showRestCountdown).not.toHaveBeenCalled();
    // ...and after a rest that already ended.
    await expand('chest-press');
    // Set 1 (the first lift's warm-up is row 0, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
    await advance(90_250);
    await act(async () => appStateHandler?.('active'));
    await act(async () => appStateHandler?.('background'));
    expect(countdown.showRestCountdown).not.toHaveBeenCalled();
  });
});

describe('on-time rest alerts: never asked on a rest (Android)', () => {
  // The one-time Alarms & reminders ask is at Start now (gymDayStart.test.tsx); a rest never opens it.
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
  });

  it('notifications granted, Alarms & reminders never asked: the first rests open no sheet and ask nothing', async () => {
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await flush();
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await flush();
    expect(screen.getByTestId('rest-panel')).toBeTruthy();
    expect(screen.queryByText(copy['rest.exact.ask'])).toBeNull();
    expect(notif.requestExactAlarmPermissionsAsync).not.toHaveBeenCalled();
    expect(Storage.getItemSync(EXACT_ASK_KEY)).toBeNull();
    // "Rest done" is still scheduled as before.
    expect(notif.scheduleNotificationAsync).toHaveBeenCalled();
  });
});

describe('stale countdown (app swiped away mid-rest)', () => {
  it('gym-day mount clears a leftover countdown', async () => {
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    expect(countdown.clearRestCountdown).toHaveBeenCalled();
    expect(countdown.showRestCountdown).not.toHaveBeenCalled();
  });

  it('clears unless a rest is running and the app is in the background', () => {
    const running = { endAt: T0 + 60_000, durationMs: 90_000, nextLabel: 'Leg press' };
    const over = { ...running, endAt: T0 - 1 };
    expect(clearStaleRestCountdown('background', running, T0)).toBe(false);
    expect(countdown.clearRestCountdown).not.toHaveBeenCalled();
    expect(clearStaleRestCountdown('active', running, T0)).toBe(true);
    expect(clearStaleRestCountdown('background', over, T0)).toBe(true);
    expect(clearStaleRestCountdown('background', null, T0)).toBe(true);
    expect(clearStaleRestCountdown('active', null, T0)).toBe(true);
    expect(countdown.clearRestCountdown).toHaveBeenCalledTimes(4);
  });

  it('app launch reads the persisted draft: a backgrounded launch mid-rest keeps it', () => {
    const rest = { endAt: T0 + 60_000, durationMs: 90_000, nextLabel: 'Leg press' };
    // A phase 1 (v1) draft, as the APK stored it: it loads as v2 and keeps its rest.
    Storage.setItemSync(DRAFT_KEY, JSON.stringify({ ...V1_DRAFT, rest }));
    expect(clearStaleRestCountdown('background')).toBe(false);
    expect(clearStaleRestCountdown('active')).toBe(true);
  });
});

describe('first-rest prompts never overlap (Android)', () => {
  // The notification permission is asked at Start (gymDayStart.test.tsx), never on a set tick (QA 2's
  // audit): the first rest only checks it, and the Alarms & reminders sheet opens only when granted.
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    setReadiness(CLEARED);
    Storage.setItemSync('gym.stopSignsSeen', '1');
    notif.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  });
  afterEach(() => {
    notif.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    notif.requestPermissionsAsync.mockResolvedValue({ granted: true });
  });

  it('granted (at Start): the first rest asks nothing, neither notifications nor Alarms & reminders', async () => {
    notif.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    notif.requestPermissionsAsync.mockClear();
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await expand('chest-press');
    // Set 1 (the first lift's warm-up is row 0, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
    await flush();
    await flush();
    expect(screen.queryByText(copy['rest.exact.ask'])).toBeNull();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(notif.requestExactAlarmPermissionsAsync).not.toHaveBeenCalled();
  });

  it('notifications not granted: a set tick asks nothing, no exact-alarm sheet, and that ask stays unanswered for later', async () => {
    notif.requestPermissionsAsync.mockClear();
    await render(wrap(<GymDayScreen db={createDb('memory')} />));
    await expand('chest-press');
    // Set 1 (the first lift's warm-up is row 0, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-chest-press-1'));
    await flush();
    await flush();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(screen.queryByText(copy['rest.exact.ask'])).toBeNull();
    expect(notif.getExactAlarmPermissionsAsync).not.toHaveBeenCalled();
    expect(Storage.getItemSync(EXACT_ASK_KEY)).toBeNull();
  });
});
