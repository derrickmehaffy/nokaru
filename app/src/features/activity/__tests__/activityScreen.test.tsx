/**
 * Ad-hoc workout screens (1.4.0): the type tiles, the live screen (moving time, pause and resume,
 * hold to finish) and the summary, all from the kv draft, so a remount picks up where it was.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';

import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createMemoryDb } from '@/data/db.memory';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ActivityScreen, HOLD_MS } from '../ActivityScreen';
import { outbox } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { setHcForTests, type WindowTotals, type WorkoutRead } from '@/features/health/hc';
import { clearActivityDraft, finish, loadActivityDraft, saveActivityDraft, start } from '../timer';

const mockEnsurePermission = jest.fn(async () => true);
let mockShouldAsk = false;
const mockNotNow = jest.fn();
jest.mock('@/features/gym/notify', () => ({
  ensurePermission: () => mockEnsurePermission(),
  shouldAskNotifications: async () => mockShouldAsk,
  notificationsNotNow: () => mockNotNow(),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn() }) }));

let t = Date.parse('2026-12-02T15:00:00.000Z');
const advance = async (ms: number) => {
  t += ms;
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};
/** A full hold, then the finger lifts: the workout finishes on release. */
const holdToFinish = async () => {
  await fireEvent(screen.getByTestId('activity-finish'), 'pressIn');
  await fireEvent(screen.getByTestId('activity-finish'), 'longPress');
  await fireEvent(screen.getByTestId('activity-finish'), 'pressOut');
};
const renderIt = (onDone = jest.fn(), db = createMemoryDb()) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <ActivityScreen db={db} onDone={onDone} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  jest.useFakeTimers();
  t = Date.parse('2026-12-02T15:00:00.000Z');
  setClock(() => t);
  clearActivityDraft();
});
afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  clearActivityDraft();
});

describe('ad-hoc workout', () => {
  it('pick a walk, the time runs, pause holds it, resume goes on', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    await advance(65_000);
    expect(screen.getByTestId('activity-elapsed')).toHaveTextContent('1:05');
    await fireEvent.press(screen.getByTestId('activity-pause'));
    await advance(120_000);
    expect(screen.getByTestId('activity-elapsed')).toHaveTextContent('1:05');
    expect(screen.getByText('Paused')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('activity-resume'));
    await advance(10_000);
    expect(screen.getByTestId('activity-elapsed')).toHaveTextContent('1:15');
  });

  it('a tap on finish does nothing; a hold finishes and shows the summary', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await advance(30_000);
    await fireEvent.press(screen.getByTestId('activity-finish'));
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    await holdToFinish();
    expect(screen.getByTestId('activity-summary')).toBeOnTheScreen();
    expect(screen.getByTestId('activity-summary-time')).toHaveTextContent('0:30');
    expect(HOLD_MS).toBeGreaterThanOrEqual(1000);
  });

  it('TalkBack can finish with its activate action', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-ride'));
    await advance(5000);
    await fireEvent(screen.getByTestId('activity-finish'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(screen.getByTestId('activity-summary')).toBeOnTheScreen();
  });

  it('a fresh mount (fold, kill) comes back to the running workout with its time', async () => {
    saveActivityDraft(start('hike', 'c1', t));
    t += 125_000;
    await renderIt();
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    expect(screen.getByTestId('activity-elapsed')).toHaveTextContent('2:05');
  });

  it('Save queues the workout, forgets the draft and leaves the screen', async () => {
    const onDone = jest.fn();
    await renderIt(onDone);
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    await advance(20 * 60_000);
    await holdToFinish();
    await fireEvent.changeText(screen.getByTestId('activity-distance'), '1.2');
    await fireEvent.press(screen.getByTestId('activity-feel-ok'));
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => undefined);
    expect(onDone).toHaveBeenCalled();
    expect(loadActivityDraft()).toBeNull();
  });

  it('with the server’s sessionEffort: four effort chips replace the feel ones; the save carries the rating and its feel (P13)', async () => {
    useAppConfig.setState({ sessionEffort: true });
    const db = createMemoryDb();
    await renderIt(jest.fn(), db);
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await advance(20 * 60_000);
    await holdToFinish();
    expect(screen.getByText('How hard was it overall?')).toBeOnTheScreen();
    expect(screen.queryByTestId('activity-feel-ok')).toBeNull();
    expect(screen.getAllByRole('radio').map((r) => r.props.accessibilityLabel)).toEqual(['Easy', 'OK', 'Hard', 'Very hard']);
    await fireEvent.press(screen.getByTestId('activity-effort-veryHard'));
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => undefined);
    expect(db.select().from(outbox).all()[0].payload).toMatchObject({ effort: 9, feel: 'hard' });
    resetAppConfig();
  });

  it('without the flag: the feel chips as before, and no rating', async () => {
    const db = createMemoryDb();
    await renderIt(jest.fn(), db);
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    await advance(20 * 60_000);
    await holdToFinish();
    expect(screen.queryByText('How hard was it overall?')).toBeNull();
    await fireEvent.press(screen.getByTestId('activity-feel-ok'));
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => undefined);
    expect(db.select().from(outbox).all()[0].payload).toMatchObject({ effort: null, feel: 'ok' });
  });

  it('a bad distance says so and saves nothing', async () => {
    const onDone = jest.fn();
    await renderIt(onDone);
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await advance(60_000);
    await holdToFinish();
    await fireEvent.changeText(screen.getByTestId('activity-distance'), '0');
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => undefined);
    expect(screen.getByText('Enter a distance up to 1,000 km, or leave it empty.')).toBeOnTheScreen();
    expect(onDone).not.toHaveBeenCalled();
    expect(loadActivityDraft()).not.toBeNull();
  });

  it('discard asks first, then forgets the workout', async () => {
    const onDone = jest.fn();
    await renderIt(onDone);
    await fireEvent.press(screen.getByTestId('activity-type-yoga'));
    await holdToFinish();
    await fireEvent.press(screen.getByTestId('activity-discard'));
    expect(screen.getByTestId('activity-discard-confirm')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('activity-discard-ok'));
    expect(loadActivityDraft()).toBeNull();
    expect(onDone).toHaveBeenCalled();
  });
});

describe('hold to finish and the first-use ask', () => {
  it('a full hold arms it; the summary comes only when the finger lifts', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await advance(30_000);
    await fireEvent(screen.getByTestId('activity-finish'), 'pressIn');
    await fireEvent(screen.getByTestId('activity-finish'), 'longPress');
    // Still the live screen while the press is down (QA on #343: swapping mid-gesture ate the next tap)
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    expect(screen.getByText('Release to finish')).toBeOnTheScreen();
    expect(loadActivityDraft()?.endedAt).toBeNull();
    await fireEvent(screen.getByTestId('activity-finish'), 'pressOut');
    expect(screen.queryByTestId('activity-live')).toBeNull();
    expect(screen.getByTestId('activity-save')).toBeOnTheScreen();
    expect(loadActivityDraft()?.endedAt).not.toBeNull();
  });

  it('a press that lets go before the hold does not finish', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    await fireEvent(screen.getByTestId('activity-finish'), 'pressIn');
    await fireEvent(screen.getByTestId('activity-finish'), 'pressOut');
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    expect(screen.getByText('Hold to finish')).toBeOnTheScreen();
    expect(loadActivityDraft()?.endedAt).toBeNull();
  });

  it('after a hold, one tap on Save saves (no second tap needed)', async () => {
    const onDone = jest.fn();
    await renderIt(onDone);
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    await advance(90_000);
    await holdToFinish();
    await fireEvent.press(screen.getByTestId('activity-save'));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(loadActivityDraft()).toBeNull();
  });

  it('notifications denied: the workout still runs, finishes and saves', async () => {
    mockEnsurePermission.mockResolvedValueOnce(false);
    mockShouldAsk = true;
    const onDone = jest.fn();
    await renderIt(onDone);
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Continue' }));
    mockShouldAsk = false;
    await advance(65_000);
    expect(screen.getByTestId('activity-elapsed')).toHaveTextContent('1:05');
    await holdToFinish();
    await fireEvent.press(screen.getByTestId('activity-save'));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('starting a workout: one line on why first, and the system ask (shared, once-only) only from Continue', async () => {
    mockEnsurePermission.mockClear();
    mockShouldAsk = true;
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    expect(await screen.findByTestId('activity-notif-ask-why')).toHaveTextContent('Your workout timer can show on your lock screen while you move.');
    expect(mockEnsurePermission).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(mockEnsurePermission).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('activity-notif-ask')).toBeNull();
    mockShouldAsk = false;
  });

  it('Not now: nothing asked, and the line goes', async () => {
    mockEnsurePermission.mockClear();
    mockNotNow.mockClear();
    mockShouldAsk = true;
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Not now' }));
    expect(mockNotNow).toHaveBeenCalledTimes(1);
    expect(mockEnsurePermission).not.toHaveBeenCalled();
    expect(screen.queryByTestId('activity-notif-ask')).toBeNull();
    mockShouldAsk = false;
  });

  for (const reduce of [false, true]) {
    it(`closing the line ${reduce ? 'moves the timer and buttons at once with less motion' : 'folds the card away, then it is gone'} (QA 2 on #640, #654)`, async () => {
      const timing = jest.spyOn(Animated, 'timing');
      const calm = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduce);
      mockShouldAsk = true;
      await renderIt();
      await fireEvent.press(screen.getByTestId('activity-type-walk'));
      await screen.findByRole('button', { name: 'Not now' });
      await fireEvent(screen.getByTestId('activity-notif-ask-fold'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 140 } } });
      await fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
      expect(timing).toHaveBeenCalledTimes(reduce ? 0 : 1);
      if (!reduce) expect(timing.mock.calls[0][1]).toMatchObject({ toValue: 0, useNativeDriver: false });
      await waitFor(() => expect(screen.queryByTestId('activity-notif-ask')).toBeNull());
      mockShouldAsk = false;
      timing.mockRestore();
      calm.mockRestore();
    });
  }

  it('nothing to ask (granted, asked before or put off): no line at all', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    expect(screen.queryByTestId('activity-notif-ask')).toBeNull();
  });
});

describe('Health Connect numbers on the summary', () => {
  const ZEPP = 'com.huami.watch.hmwatchmanager';
  const hcWith = (t: Partial<WindowTotals>) =>
    setHcForTests({
      hcStatus: async () => 'available',
      grantedWorkoutReads: async () => new Set<WorkoutRead>(['HeartRate', 'ActiveCaloriesBurned', 'Distance']),
      workoutWindowTotals: async () => ({ avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [], ...t }),
    });
  afterEach(() => setHcForTests(null));

  it('shows the window’s numbers and their app, and the save carries them', async () => {
    hcWith({ avgHr: 131.2, maxHr: 150, activeKcal: 212.6, origins: [ZEPP] });
    saveActivityDraft(finish(start('run', '0b9d1c2e-3f4a-4b5c-8d6e-7f8091a2b3c4', t - 1_800_000), t));
    const db = createMemoryDb();
    const onDone = jest.fn();
    await renderIt(onDone, db);
    await act(async () => {
      await Promise.resolve();
    });
    expect(await screen.findByText('Avg 131 bpm · max 150 · 213 kcal')).toBeOnTheScreen();
    expect(screen.getByText('from Zepp')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => undefined);
    expect(onDone).toHaveBeenCalled();
    const [op] = db.select().from(outbox).all();
    expect(op.payload.enrichment).toMatchObject({
      avgHr: 131,
      maxHr: 150,
      activeKcal: 212.6,
      from: [ZEPP],
    });
  });

  it('nothing granted yet: one line on why on the summary, and Health Connect’s sheet only from Continue', async () => {
    const request = jest.fn(async () => new Set<WorkoutRead>(['HeartRate']));
    setHcForTests({
      hcStatus: async () => 'available',
      grantedWorkoutReads: async () => new Set<WorkoutRead>(),
      requestWorkoutReads: request,
      workoutWindowTotals: async () => ({ avgHr: null, maxHr: null, activeKcal: null, totalKcal: null, distanceM: null, origins: [] }),
    });
    saveActivityDraft(finish(start('walk', '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b', t - 1_800_000), t));
    await renderIt();
    expect(await screen.findByTestId('workout-reads-ask-why')).toHaveTextContent('Nokaru can add heart rate, calories and distance from Health Connect to your workouts.');
    expect(request).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await act(async () => undefined);
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('workout-reads-ask')).toBeNull();
  });

  it('a watch that writes only a total: labelled as including resting, saved as totalKcal', async () => {
    hcWith({ avgHr: 131.2, totalKcal: 311.6, origins: [ZEPP] });
    saveActivityDraft(finish(start('run', '2d1f3e40-5b6c-4d7e-8f90-a1b2c3d4e5f6', t - 1_800_000), t));
    const db = createMemoryDb();
    await renderIt(jest.fn(), db);
    await act(async () => {
      await Promise.resolve();
    });
    expect(await screen.findByText('Avg 131 bpm · 312 kcal total, includes resting')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => undefined);
    const [op] = db.select().from(outbox).all();
    expect(op.payload.enrichment).toMatchObject({ activeKcal: null, totalKcal: 311.6 });
  });

  it('read but nothing there yet: "Waiting for strap data", and the save still works', async () => {
    hcWith({});
    saveActivityDraft(finish(start('walk', '1c0e2d3f-4a5b-4c6d-9e7f-8091a2b3c4d5', t - 600_000), t));
    const onDone = jest.fn();
    await renderIt(onDone);
    expect(await screen.findByTestId('activity-enrichment-waiting')).toHaveTextContent('Waiting for strap data');
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => undefined);
    expect(onDone).toHaveBeenCalled();
  });

  it('no Health Connect reads granted: no line at all', async () => {
    setHcForTests({ hcStatus: async () => 'unavailable', grantedWorkoutReads: async () => new Set() });
    saveActivityDraft(finish(start('walk', 'c7', t - 600_000), t));
    await renderIt();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId('activity-enrichment')).toBeNull();
    expect(screen.queryByTestId('activity-enrichment-waiting')).toBeNull();
  });
});

