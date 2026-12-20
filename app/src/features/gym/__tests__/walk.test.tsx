/**
 * I2 on screen: the bonus incline walk. Move offers it from week 5; the walk screen asks the
 * pain question first, shows the plan (capped by a lower treadmill), runs a wall-clock timer
 * in gym mode (incline and speed at 88, time left at 56, the blocks strip and the Next line),
 * survives a remount and an unfold, then asks the rating. With no treadmill it is the
 * finisher, and the incline state doesn't move. Nothing here schedules a notification.
 */
import { Alert, StyleSheet, Vibration } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { createGym } from '@/features/gyms/data';
import type { EquipmentProfileValue } from '@/features/gyms/schema';
import { useGymChoice } from '@/state/gymChoice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { listSessions, nextSequenceNo, saveSession } from '../data';
import { createDraft, DRAFT_KEY, saveDraft } from '../draft';
import type { SlotId } from '../library';
import { TRIP_KEY } from '../gymToday';
import { loadWalk, WALK_KEY } from '../incline';
import { inclineFeedback } from '../inclineSchema';
import { InclineWalkScreen } from '../InclineWalkScreen';
import { MoveSummary } from '../MoveSummary';
import { localToday, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import type { WorkoutSet } from '../schema';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
let mockUuidN = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `c0000000-0000-4000-8000-${String(++mockUuidN).padStart(12, '0')}`),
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
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
const notif = jest.requireMock<{ scheduleNotificationAsync: jest.Mock; cancelScheduledNotificationAsync: jest.Mock }>('expo-notifications');
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
const countdown = jest.requireMock<{ showRestCountdown: jest.Mock; clearRestCountdown: jest.Mock }>('../restCountdown');

// Tuesday, Dec 15 2026, local noon.
const T0 = new Date(2026, 11, 15, 12).getTime();
const MIN = 60_000;
const COVER = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const INNER = { frame: { x: 0, y: 0, width: 752, height: 835 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const TREADMILL_6: EquipmentProfileValue = { dumbbells: { maxLb: 50 }, treadmill: { maxInclinePct: 6 } };
const CLEARED = { tier: 'start' as const, date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } };

let db: Db;

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  setClock(() => Date.now());
  db = createDb('memory');
  for (const k of [DRAFT_KEY, TRIP_KEY, WALK_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  useGymChoice.getState().clear();
  resetReadinessCache();
  setReadiness(CLEARED);
  notif.scheduleNotificationAsync.mockClear();
  countdown.showRestCountdown.mockClear();
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
});

afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const workingSet: WorkoutSet = { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };

function strength(count: number) {
  for (let i = 1; i <= count; i++) {
    saveSession(db, {
      clientId: `b0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      localDate: '2026-11-20',
      startedAt: new Date(T0 - (40 - i) * 86_400_000).toISOString(),
      endedAt: new Date(T0 - (40 - i) * 86_400_000 + 50 * MIN).toISOString(),
      sequenceNo: i,
      sets: [workingSet],
      cardio: [],
    });
  }
}

function feedback(row: Partial<typeof inclineFeedback.$inferInsert>) {
  db.insert(inclineFeedback)
    .values({
      sessionClientId: 'd0000000-0000-4000-8000-000000000001',
      planWeek: 5,
      action: 'hold',
      durationMin: 25,
      peakInclinePct: 4,
      lastChange: null,
      rating: 'easy',
      painOverADay: false,
      recordedAt: new Date(T0 - 2 * 86_400_000).toISOString(),
      localDate: localToday(T0 - 2 * 86_400_000),
      ...row,
    })
    .run();
}

async function openWalk(metrics = COVER, onDone = jest.fn()) {
  const view = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <InclineWalkScreen db={db} onDone={onDone} keepAwake={false} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

const textOf = (id: string) => {
  const c = screen.getByTestId(id).props.children;
  return Array.isArray(c) ? c.join('') : String(c);
};
const fontSize = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style).fontSize;

describe('Move offers the bonus walk', () => {
  const wrap = (node: React.ReactElement) => (
    <SafeAreaProvider initialMetrics={COVER}>
      <ThemeProvider>{node}</ThemeProvider>
    </SafeAreaProvider>
  );

  it('before week 5 the bonus walk isn\'t offered; from week 5 it is, with its minutes', async () => {
    strength(11); // next: session 12, week 4
    const onWalk = jest.fn();
    const view = await render(wrap(<MoveSummary db={db} onStart={jest.fn()} onWalk={onWalk} />));
    expect(screen.queryByTestId('move-bonus')).toBeNull();
    await view.unmount();
    strength(12); // next: session 13, week 5
    await render(wrap(<MoveSummary db={db} onStart={jest.fn()} onWalk={onWalk} />));
    expect(screen.getByTestId('move-bonus')).toHaveTextContent(/Optional: incline walk · ~25 min/);
    await fireEvent.press(screen.getByTestId('move-bonus'));
    expect(onWalk).toHaveBeenCalled();
  });

  it('QA #78: at a gym with no treadmill the card offers the finisher, not incline-walk minutes', async () => {
    strength(12);
    createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
    await render(wrap(<MoveSummary db={db} onStart={jest.fn()} onWalk={jest.fn()} />));
    expect(screen.getByTestId('move-bonus')).toHaveTextContent(/Optional: easy finisher · 10 min/);
    expect(screen.getByTestId('move-bonus')).not.toHaveTextContent(/incline walk/);
  });

  it('QA #78: a session open at a treadmill gym, default gym without one: card and walk both use the session\'s gym', async () => {
    strength(12);
    const cx = createGym(db, { name: 'CX big-box', preset: 'big-box' });
    createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
    saveDraft(createDraft({ clientId: 'e0000000-0000-4000-8000-000000000001', sequenceNo: 13, localDate: localToday(T0), now: T0, gym: cx, lastUsed: {} as Record<SlotId, string | null>, last: {} }));
    const view = await render(wrap(<MoveSummary db={db} onStart={jest.fn()} onWalk={jest.fn()} />));
    expect(screen.getByTestId('move-bonus')).toHaveTextContent(/Optional: incline walk · ~25 min/);
    await view.unmount();
    await openWalk();
    expect(screen.queryByTestId('walk-unavailable')).toBeNull();
    expect(screen.getByTestId('walk-plan')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('walk-start'));
    expect(loadWalk()?.gymClientId).toBe(cx.clientId);
  });

  it('a saved walk shows in Recent sessions as a bonus walk, not as "0 sets"', async () => {
    strength(12);
    saveSession(db, {
      clientId: 'd0000000-0000-4000-8000-000000000009',
      localDate: '2026-12-15',
      startedAt: new Date(T0).toISOString(),
      endedAt: new Date(T0 + 25 * MIN).toISOString(),
      sequenceNo: 13,
      sets: [],
      cardio: [{ kind: 'incline_walk', minutes: 25, inclinePct: 4, speed: 3.1 }],
    });
    await render(wrap(<MoveSummary db={db} onStart={jest.fn()} onWalk={jest.fn()} />));
    expect(screen.getAllByTestId('move-recent-row')[0]).toHaveTextContent(/Bonus walk · Dec 15 · 25 min/);
    expect(screen.getByTestId('move-next')).toHaveTextContent('Next: Full body · Week 5');
  });
});

describe('the walk screen', () => {
  it('the first walk: 25 min at up to 4 %, the blocks strip and the rail note, then Start', async () => {
    strength(12);
    await openWalk();
    expect(screen.getByTestId('walk-title')).toHaveTextContent('Rolling incline walk');
    // What it looks like: the incline walk's image search (PM on #225)
    expect(screen.getByRole('link', { name: 'Search images of Rolling incline walk, opens browser' })).toHaveTextContent('What it looks like ↗');
    expect(screen.getByTestId('walk-plan')).toHaveTextContent('25 min · up to 4 %');
    expect(screen.queryByTestId('walk-pain')).toBeNull();
    expect(screen.queryByTestId('walk-capped')).toBeNull();
    expect(screen.getAllByTestId(/^walk-block-\d$/).map((b) => b.props.accessibilityLabel)).toEqual([
      'Warm-up, 5 minutes, 1 %',
      'Climb 1, 10 minutes, 3 %',
      'Climb 2, 5 minutes, 4 %',
      'Cool-down, 5 minutes, 0 %',
    ]);
    expect(screen.getByText(copy['cardio.rail'])).toBeTruthy();
    expect(screen.getByTestId('walk-start')).toHaveTextContent('Start 25:00');
  });

  it('the walk timer shows incline and speed at 88, time left at 56, the blocks strip and the Next line', async () => {
    strength(12);
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(7 * MIN + 18_000);
    expect(screen.getByTestId('walk-now')).toHaveTextContent('Now · Climb 1');
    expect(textOf('walk-incline')).toBe('3 %');
    expect(fontSize('walk-incline')).toBe(88);
    expect(textOf('walk-speed')).toBe('3.1');
    expect(fontSize('walk-speed')).toBe(88);
    expect(textOf('walk-left')).toBe('7:42');
    expect(fontSize('walk-left')).toBe(56);
    expect(screen.getByTestId('walk-progress')).toHaveTextContent('7:18 / 25:00');
    expect(screen.getByTestId('walk-next')).toHaveTextContent('Next · Climb 2 · 5 min');
    expect(screen.getByTestId('walk-next-values')).toHaveTextContent('4% · 3.1 mph');
    expect(screen.getAllByTestId(/^walk-block-\d$/)).toHaveLength(4);
    expect(screen.getByTestId('walk-block-0').props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.getByTestId('walk-block-1').props.accessibilityState).toMatchObject({ selected: true });
    // Gym mode: the controls are 56 dp or more.
    for (const id of ['walk-pause', 'walk-skip', 'walk-end']) {
      expect(StyleSheet.flatten(screen.getByTestId(id).props.style).minHeight).toBeGreaterThanOrEqual(56);
    }
    // A block change buzzed (wall clock, foreground only); nothing was scheduled.
    expect(Vibration.vibrate).toHaveBeenCalledWith([0, 400, 200, 400]);
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(countdown.showRestCountdown).not.toHaveBeenCalled();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
  });

  it('the walk survives a remount and an unfold mid-block', async () => {
    strength(12);
    const cover = await openWalk(COVER);
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(6 * MIN);
    await cover.unmount();
    // Backgrounded or killed: no ticks while away, only the wall clock moves.
    jest.setSystemTime(T0 + 7 * MIN + 18_000);
    await openWalk(INNER);
    expect(screen.getByTestId('walk-now')).toHaveTextContent('Now · Climb 1');
    expect(textOf('walk-left')).toBe('7:42');
    // Inner: numbers on the top half, controls on the bottom (tabletop).
    expect(screen.getByTestId('walk-top')).toBeTruthy();
    expect(screen.getByTestId('walk-bottom')).toBeTruthy();
  });

  it('Pause stops the clock; Resume carries on; Skip block (long-press) moves to the next block', async () => {
    strength(12);
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(2 * MIN);
    await fireEvent.press(screen.getByTestId('walk-pause'));
    expect(screen.getByTestId('walk-pause')).toHaveTextContent('Resume');
    await advance(3 * MIN);
    expect(textOf('walk-left')).toBe('3:00');
    await fireEvent.press(screen.getByTestId('walk-pause'));
    await advance(MIN);
    expect(textOf('walk-left')).toBe('2:00');
    await fireEvent.press(screen.getByTestId('walk-skip'));
    expect(screen.getByTestId('walk-now')).toHaveTextContent('Now · Warm-up');
    await fireEvent(screen.getByTestId('walk-skip'), 'longPress');
    expect(screen.getByTestId('walk-now')).toHaveTextContent('Now · Climb 1');
    expect(textOf('walk-left')).toBe('10:00');
  });

  it('rating chips Easy, Moderate, Hard and Very hard: a tap saves the session and the device-only row', async () => {
    strength(12);
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(25 * MIN + 1000);
    expect(screen.getByTestId('walk-rate')).toHaveTextContent(copy['cardio.rate.ask']);
    (['easy', 'moderate', 'hard', 'veryHard'] as const).forEach((r, i) =>
      expect(screen.getByTestId(`walk-rate-${r}`)).toHaveTextContent(['Easy', 'Moderate', 'Hard', 'Very hard'][i]),
    );
    expect(StyleSheet.flatten(screen.getByTestId('walk-rate-hard').props.style).minHeight).toBeGreaterThanOrEqual(56);
    await fireEvent.press(screen.getByTestId('walk-rate-moderate'));
    expect(screen.getByTestId('walk-saved')).toHaveTextContent('Walk saved');
    expect(screen.getByText('Done · 25 min')).toBeTruthy();
    const [s] = listSessions(db, 1);
    expect(s).toMatchObject({ sequenceNo: 13, sets: [], cardio: [{ kind: 'incline_walk', minutes: 25, inclinePct: 4, speed: 3.1 }] });
    expect(db.select().from(inclineFeedback).all()).toEqual([expect.objectContaining({ sessionClientId: s.clientId, rating: 'moderate', painOverADay: null })]);
    expect(nextSequenceNo(db)).toBe(13);
    expect(loadWalk()).toBeNull();
  });

  it('End early and save goes to the rating with the minutes walked', async () => {
    strength(12);
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(13 * MIN);
    await fireEvent.press(screen.getByTestId('walk-end'));
    await advance(5 * MIN);
    await fireEvent.press(screen.getByTestId('walk-rate-easy'));
    expect(listSessions(db, 1)[0].cardio).toEqual([{ kind: 'incline_walk', minutes: 13, inclinePct: 4, speed: 3.1 }]);
  });

  it('the pain question at the next walk comes first, in neutral words, and updates the previous row', async () => {
    strength(15); // week 6
    feedback({ rating: 'easy', painOverADay: null });
    await openWalk();
    expect(screen.getByTestId('walk-pain')).toHaveTextContent('Did anything hurt for more than a day after your last walk?');
    expect(screen.queryByTestId('walk-start')).toBeNull();
    await fireEvent.press(screen.getByTestId('walk-pain-yes'));
    expect(db.select().from(inclineFeedback).get()?.painOverADay).toBe(true);
    expect(screen.queryByTestId('walk-pain')).toBeNull();
    // A painful walk repeats: the same 25 min and 4 %.
    expect(screen.getByTestId('walk-plan')).toHaveTextContent('25 min · up to 4 %');
  });

  it('answered No, an easy walk progresses by 5 min', async () => {
    strength(15);
    feedback({ rating: 'easy', painOverADay: null });
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-pain-no'));
    expect(screen.getByTestId('walk-plan')).toHaveTextContent('30 min · up to 4 %');
  });

  it('a treadmill capped at 6 % shows cardio.incline.capped and walks at 6 %', async () => {
    strength(21);
    createGym(db, { name: 'Hotel', preset: null, equipment: TREADMILL_6, isDefault: true });
    // A hard walk with no change to undo: a repeat, so the time holds and the line says so.
    feedback({ durationMin: 35, peakInclinePct: 7, lastChange: null, rating: 'hard', painOverADay: false, planWeek: 7 });
    await openWalk();
    expect(screen.getByTestId('walk-capped')).toHaveTextContent('This treadmill tops out at 6 %. Same time, 6 % today.');
    expect(screen.getByTestId('walk-plan')).toHaveTextContent('35 min · up to 6 %');
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(10 * MIN);
    expect(textOf('walk-incline')).toBe('6 %');
  });

  it('at 45 minutes the plan says only the incline goes up', async () => {
    strength(30);
    feedback({ durationMin: 45, peakInclinePct: 6, lastChange: 'incline', rating: 'easy', planWeek: 9 });
    await openWalk();
    expect(screen.getByTestId('walk-plan')).toHaveTextContent('45 min · up to 7 %');
    expect(screen.getByTestId('walk-cap45')).toHaveTextContent(copy['cardio.cap']);
  });

  it('QA #78: End early before 5 minutes saves nothing, says so, and returns to the start', async () => {
    strength(12);
    createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(2 * MIN);
    await fireEvent.press(screen.getByTestId('walk-end'));
    expect(alert).toHaveBeenCalledWith(copy['cardio.tooShort']);
    expect(listSessions(db, 5).filter((x) => x.sets.length === 0)).toHaveLength(0);
    expect(loadWalk()).toBeNull();
    expect(screen.getByTestId('walk-start')).toBeTruthy();
    alert.mockRestore();
  });

  it('no treadmill: the finisher with cardio.incline.unavailable; no incline_walk block and no feedback row', async () => {
    strength(12);
    createGym(db, { name: 'Home', preset: 'bodyweight', isDefault: true });
    await openWalk();
    expect(screen.getByTestId('walk-unavailable')).toHaveTextContent(copy['cardio.incline.unavailable']);
    expect(screen.getByTestId('walk-finisher-title')).toHaveTextContent('Finisher · 10:00');
    expect(screen.getByText('Brisk walk, marching or seated marching')).toBeTruthy();
    expect(screen.queryByTestId('walk-plan')).toBeNull();
    expect(screen.getByTestId('walk-start')).toHaveTextContent('Start 10:00');
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(4 * MIN);
    expect(textOf('walk-left')).toBe('6:00');
    expect(screen.queryByTestId('walk-incline')).toBeNull();
    await advance(6 * MIN + 1000);
    // No rating for the finisher: it saves at the end.
    expect(screen.queryByTestId('walk-rate')).toBeNull();
    expect(screen.getByTestId('walk-saved')).toBeTruthy();
    expect(listSessions(db, 1)[0].cardio).toEqual([{ kind: 'finisher', minutes: 10, inclinePct: null, speed: null }]);
    expect(db.select().from(inclineFeedback).all()).toEqual([]);
  });

  it('the pain question waits for the next day: same day no ask and the next walk holds; the next day it asks', async () => {
    strength(12);
    const first = await openWalk();
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(25 * MIN + 1000);
    await fireEvent.press(screen.getByTestId('walk-rate-easy'));
    await first.unmount();
    // Later the same day: nothing asked, and the unanswered walk doesn't count, so it holds.
    jest.setSystemTime(T0 + 3 * 3_600_000);
    const again = await openWalk();
    expect(screen.queryByTestId('walk-pain')).toBeNull();
    expect(screen.getByTestId('walk-plan')).toHaveTextContent('25 min · up to 4 %');
    await again.unmount();
    // The next day: the question comes first.
    jest.setSystemTime(T0 + 24 * 3_600_000);
    await openWalk();
    expect(screen.getByTestId('walk-pain')).toBeTruthy();
  });

  it('a walk ended under half its planned minutes saves with no rating (a hold) and skips the rating screen', async () => {
    strength(12);
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(12 * MIN);
    await fireEvent.press(screen.getByTestId('walk-end'));
    expect(screen.queryByTestId('walk-rate')).toBeNull();
    expect(screen.getByTestId('walk-saved')).toBeTruthy();
    expect(listSessions(db, 1)[0].cardio[0]).toMatchObject({ kind: 'incline_walk', minutes: 12 });
    expect(db.select().from(inclineFeedback).get()).toMatchObject({ rating: null, painOverADay: null });
  });

  it('before week 5 (a deep link), the walk screen leaves at once and saves nothing', async () => {
    strength(6); // week 3
    const onDone = jest.fn();
    await openWalk(COVER, onDone);
    expect(onDone).toHaveBeenCalled();
    expect(screen.queryByTestId('walk-start')).toBeNull();
    expect(screen.queryByTestId('walk-plan')).toBeNull();
    expect(db.select().from(inclineFeedback).all()).toEqual([]);
    expect(loadWalk()).toBeNull();
  });

  it('the capped line says "Same time" only when the time holds; a duration step uses the plain line', async () => {
    strength(21);
    createGym(db, { name: 'Hotel', preset: null, equipment: TREADMILL_6, isDefault: true });
    // An easy 30-minute walk at 7 %: the step is +5 min, so the time changes.
    feedback({ durationMin: 30, peakInclinePct: 7, lastChange: 'incline', rating: 'easy', painOverADay: false, planWeek: 7 });
    await openWalk();
    expect(screen.getByTestId('walk-plan')).toHaveTextContent('35 min · up to 6 %');
    expect(screen.getByTestId('walk-capped')).toHaveTextContent('6 % today, the most this treadmill goes');
    expect(screen.getByTestId('walk-capped')).not.toHaveTextContent(/Same time/);
  });

  it('at 45 minutes with the incline at this treadmill\'s cap, "only the incline goes up" is hidden', async () => {
    strength(30);
    createGym(db, { name: 'Hotel', preset: null, equipment: TREADMILL_6, isDefault: true });
    feedback({ durationMin: 45, peakInclinePct: 6, lastChange: 'duration', rating: 'easy', planWeek: 9 });
    await openWalk();
    expect(screen.getByTestId('walk-plan')).toHaveTextContent('45 min · up to 6 %');
    expect(screen.queryByTestId('walk-cap45')).toBeNull();
  });

  it('a no-treadmill finisher reads as a bonus finisher in Recent sessions', async () => {
    strength(12);
    saveSession(db, {
      clientId: 'd0000000-0000-4000-8000-000000000008',
      localDate: '2026-12-15',
      startedAt: new Date(T0).toISOString(),
      endedAt: new Date(T0 + 10 * MIN).toISOString(),
      sequenceNo: 13,
      sets: [],
      cardio: [{ kind: 'finisher', minutes: 10, inclinePct: null, speed: null }],
    });
    await render(
      <SafeAreaProvider initialMetrics={COVER}>
        <ThemeProvider>
          <MoveSummary db={db} onStart={jest.fn()} onWalk={jest.fn()} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    expect(screen.getAllByTestId('move-recent-row')[0]).toHaveTextContent(/Bonus finisher · Dec 15 · 10 min/);
  });

  describe('"next time" after the rating (copy deck), from the next walk\'s own plan', () => {
    async function walkAndRate(rating: 'easy' | 'hard') {
      await openWalk();
      await fireEvent.press(screen.getByTestId('walk-start'));
      await advance(31 * MIN);
      await fireEvent.press(screen.getByTestId(`walk-rate-${rating}`));
    }

    it('up: an easy first walk says +5 min next time', async () => {
      strength(12);
      await walkAndRate('easy');
      expect(screen.getByTestId('walk-next-time')).toHaveTextContent('Next time: +5 min');
    });

    it('up after a duration step: +1% on the steepest part', async () => {
      strength(15);
      // Last week's walk went unrated after a +5 min step: this one holds at 30 min with that step as its last change.
      feedback({ durationMin: 30, peakInclinePct: 4, lastChange: 'duration', rating: null, painOverADay: null, planWeek: 5 });
      await walkAndRate('easy');
      expect(screen.getByTestId('walk-next-time')).toHaveTextContent('Next time: +1% on the steepest part');
    });

    it('hold: a hard walk with no change to undo says same as today', async () => {
      strength(12);
      await walkAndRate('hard');
      expect(screen.getByTestId('walk-next-time')).toHaveTextContent('Next time: same as today');
    });

    it('back: a hard walk after a +5 min step says back to last week\'s version', async () => {
      strength(15);
      feedback({ durationMin: 30, peakInclinePct: 4, lastChange: 'duration', rating: null, painOverADay: null, planWeek: 5 });
      await walkAndRate('hard');
      expect(screen.getByTestId('walk-next-time')).toHaveTextContent("Next time: back to last week's version");
    });

    it('a walk ended early and unrated says same as today', async () => {
      strength(12);
      await openWalk();
      await fireEvent.press(screen.getByTestId('walk-start'));
      await advance(5 * MIN);
      await fireEvent.press(screen.getByTestId('walk-end'));
      expect(screen.getByTestId('walk-next-time')).toHaveTextContent('Next time: same as today');
    });
  });

  it('10 s before a block change the deck\'s heads-up shows: "Next: 3% at 3.1 mph in 10 s"', async () => {
    strength(12);
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(4 * MIN + 50_000);
    expect(screen.getByTestId('walk-next-soon')).toHaveTextContent('Next: 3% at 3.1 mph in 10 s');
    await advance(5_000);
    expect(screen.getByTestId('walk-next-soon')).toHaveTextContent('Next: 3% at 3.1 mph in 5 s');
    await advance(10_000);
    expect(screen.queryByTestId('walk-next-soon')).toBeNull();
  });

  it('cover, 3-button navigation: Start, End early and the rating sit above the navigation bar', async () => {
    // The frame pads the bottom inset, so the scroll stops above the bar (a tap under it goes Home).
    const NAV_BAR = 48;
    const navBar = { ...COVER, insets: { ...COVER.insets, bottom: NAV_BAR } };
    const padBottom = () => StyleSheet.flatten(screen.getByTestId('walk-screen').props.style).paddingBottom;
    strength(12);
    await openWalk(navBar);
    expect(padBottom()).toBe(NAV_BAR);
    expect(screen.getByTestId('walk-screen')).toContainElement(screen.getByTestId('walk-start'));
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(13 * MIN); // over half the plan, so End early asks the rating
    expect(padBottom()).toBe(NAV_BAR);
    expect(screen.getByTestId('walk-screen')).toContainElement(screen.getByTestId('walk-end'));
    await fireEvent.press(screen.getByTestId('walk-end'));
    expect(padBottom()).toBe(NAV_BAR);
    expect(screen.getByTestId('walk-screen')).toContainElement(screen.getByTestId('walk-rate'));
  });

  it('cover, 3-button navigation: the saved screen\'s Done sits above the navigation bar (QA)', async () => {
    // The saved frame pads the bottom inset too (#534), so its scroll stops above the bar.
    const NAV_BAR = 48;
    const navBar = { ...COVER, insets: { ...COVER.insets, bottom: NAV_BAR } };
    strength(12);
    await openWalk(navBar);
    await fireEvent.press(screen.getByTestId('walk-start'));
    await advance(25 * MIN + 1000);
    await fireEvent.press(screen.getByTestId('walk-rate-moderate'));
    expect(screen.getByTestId('walk-saved')).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId('walk-screen').props.style).paddingBottom).toBe(NAV_BAR);
    expect(screen.getByTestId('walk-screen')).toContainElement(screen.getByTestId('walk-done'));
  });

  it('copy: the bonus card and the pain answers are the plan\'s words', () => {
    expect(fmt('gym.today.bonus', { min: 30 })).toBe('Optional: incline walk · ~30 min');
    expect([copy['cardio.pain.yes'], copy['cardio.pain.no']]).toEqual(['Yes', 'No']);
  });
});
