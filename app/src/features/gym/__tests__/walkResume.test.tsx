/**
 * Walk Resume (QA #78 follow-up): a bonus walk in progress (kv `gym.walk`) shows as running.
 * Move's bonus card becomes "Resume walk · {min} min left"; an ended, unrated walk reads
 * "Rate your walk"; a stale draft (past its planned end plus WALK_STALE_GRACE_MS) is offered
 * as "Finish or discard" and is never resumed silently. The Today card mirrors the line,
 * read-only. A strength draft and a walk can both be open: each keeps its own card.
 */
import { Alert, AppState, StyleSheet, Vibration, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { useGymChoice } from '@/state/gymChoice';
import { copy, fmt } from '../copy';
import { listSessions, saveSession } from '../data';
import { createDraft, DRAFT_KEY, saveDraft } from '../draft';
import type { SlotId } from '../library';
import { TRIP_KEY } from '../gymToday';
import {
  createWalkDraft,
  endWalk,
  loadWalk,
  pauseWalk,
  planWalk,
  resumeWalk,
  skipBlock,
  saveWalkDraft,
  WALK_KEY,
  WALK_STALE_GRACE_MS,
  walkResumeState,
  type WalkDraft,
} from '../incline';
import { inclineFeedback } from '../inclineSchema';
import { InclineWalkScreen } from '../InclineWalkScreen';
import { MoveSummary, WALK_CARD_TICK_MS } from '../MoveSummary';
import { localToday, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import type { WorkoutSet } from '../schema';
import { TodayWorkoutCard } from '../TodayWorkoutCard';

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
const notif = jest.requireMock<{ scheduleNotificationAsync: jest.Mock }>('expo-notifications');
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

// Tuesday, Dec 15 2026, local noon.
const T0 = new Date(2026, 11, 15, 12).getTime();
const MIN = 60_000;
const COVER = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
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
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
});

afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const workingSet: WorkoutSet = { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };

/** `count` strength sessions: next is session count + 1 (13 is week 5). */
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

/** A 25-minute walk (the first walk) started at `at`. */
function walkAt(at: number): WalkDraft {
  return createWalkDraft({
    clientId: 'a0000000-0000-4000-8000-000000000001',
    sequenceNo: 13,
    gymClientId: null,
    plan: planWalk(db, { sequenceNo: 13, equipment: { treadmill: { maxInclinePct: 12 } } }),
    now: at,
  });
}

const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={COVER}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);

async function renderMove(props: { refreshKey?: unknown; onWalk?: () => void } = {}) {
  const onWalk = props.onWalk ?? jest.fn();
  const view = await render(wrap(<MoveSummary db={db} onStart={jest.fn()} onWalk={onWalk} refreshKey={props.refreshKey} />));
  return { view, onWalk };
}

async function openWalk() {
  const view = await render(wrap(<InclineWalkScreen db={db} onDone={jest.fn()} keepAwake={false} />));
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

/** A walk card's words (its accessibility label: the text without the icon glyphs). */
const label = (id: string): string => screen.getByTestId(id).props.accessibilityLabel;

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

describe('walkResumeState (pure)', () => {
  it('none without a draft', () => {
    expect(walkResumeState(null, T0)).toBeNull();
  });

  it('running: the minutes left on the walk, rounded up; paused says so and stops counting', () => {
    strength(12);
    const d = walkAt(T0);
    expect(walkResumeState(d, T0 + 7 * MIN)).toEqual({ kind: 'running', leftMin: 18, paused: false });
    expect(walkResumeState(d, T0 + 7 * MIN + 30_000)).toEqual({ kind: 'running', leftMin: 18, paused: false });
    const p = pauseWalk(d, T0 + 10 * MIN);
    expect(walkResumeState(p, T0 + 40 * MIN)).toEqual({ kind: 'running', leftMin: 15, paused: true });
  });

  it('ended and unrated: rate it, with the minutes walked; time up while away is the same', () => {
    strength(12);
    const d = walkAt(T0);
    expect(walkResumeState(endWalk(d, T0 + 13 * MIN), T0 + 20 * MIN)).toEqual({ kind: 'rate', min: 13 });
    expect(walkResumeState(d, T0 + 30 * MIN)).toEqual({ kind: 'rate', min: 25 });
  });

  it('stale once past its end plus the grace: endedAt, else the pause, else the planned end (pauses and skips counted)', () => {
    strength(12);
    const d = walkAt(T0);
    const end = T0 + 25 * MIN;
    expect(WALK_STALE_GRACE_MS).toBe(90 * MIN);
    expect(walkResumeState(d, end + WALK_STALE_GRACE_MS)?.kind).toBe('rate');
    expect(walkResumeState(d, end + WALK_STALE_GRACE_MS + 1)).toEqual({ kind: 'stale', localDate: d.localDate });
    // A pause in progress: the grace runs from the pause.
    const paused = pauseWalk(d, T0 + 3 * MIN);
    expect(walkResumeState(paused, T0 + 3 * MIN + WALK_STALE_GRACE_MS)?.kind).toBe('running');
    expect(walkResumeState(paused, T0 + 3 * MIN + WALK_STALE_GRACE_MS + 1)?.kind).toBe('stale');
    // Finished pauses move the planned end later; skipped time moves it earlier.
    const pausedThenOn = resumeWalk(paused, T0 + 13 * MIN); // 10 min paused
    expect(walkResumeState(pausedThenOn, end + 10 * MIN + WALK_STALE_GRACE_MS)?.kind).toBe('rate');
    expect(walkResumeState(pausedThenOn, end + 10 * MIN + WALK_STALE_GRACE_MS + 1)?.kind).toBe('stale');
    const skipped = skipBlock(d, T0 + MIN); // the 5-min warm-up: 4 min skipped
    expect(walkResumeState(skipped, end - 4 * MIN + WALK_STALE_GRACE_MS)?.kind).toBe('rate');
    expect(walkResumeState(skipped, end - 4 * MIN + WALK_STALE_GRACE_MS + 1)?.kind).toBe('stale');
    // Ended early: the grace runs from the end.
    const ended = endWalk(d, T0 + 13 * MIN);
    expect(walkResumeState(ended, T0 + 13 * MIN + WALK_STALE_GRACE_MS)?.kind).toBe('rate');
    expect(walkResumeState(ended, T0 + 13 * MIN + WALK_STALE_GRACE_MS + 1)?.kind).toBe('stale');
  });

  it('zone independent: a walk across local midnight keeps running; the rule is elapsed time only', () => {
    strength(12);
    const late = new Date(2026, 11, 15, 23, 50).getTime();
    const d = walkAt(late);
    expect(walkResumeState(d, late + 15 * MIN)).toEqual({ kind: 'running', leftMin: 10, paused: false });
    expect(localToday(late + 15 * MIN)).not.toBe(d.localDate);
    // The same instants give the same answer whatever the zone (no local dates involved).
    expect(walkResumeState(d, late + 25 * MIN + WALK_STALE_GRACE_MS)?.kind).toBe('rate');
    expect(walkResumeState(d, late + 25 * MIN + WALK_STALE_GRACE_MS + 1)?.kind).toBe('stale');
  });
});

describe('Move: the walk in progress', () => {
  it('a running walk turns the bonus card into Resume walk, with the time left, ticking; it opens the running walk', async () => {
    strength(12);
    saveWalkDraft(walkAt(T0 - 7 * MIN));
    const { onWalk } = await renderMove();
    expect(screen.queryByTestId('move-bonus')).toBeNull();
    const card = screen.getByTestId('move-walk-resume');
    expect(card.props.accessibilityLabel).toBe('Resume walk · 18 minutes left');
    expect(card.props.accessibilityRole).toBe('button');
    await advance(WALK_CARD_TICK_MS * 4);
    expect(label('move-walk-resume')).toBe('Resume walk · 17 minutes left');
    await fireEvent.press(screen.getByTestId('move-walk-resume'));
    expect(onWalk).toHaveBeenCalled();
    // The walk screen picks up the same draft, running.
    await openWalk();
    expect(screen.getByTestId('walk-now')).toHaveTextContent('Now · Climb 1');
    expect(screen.queryByTestId('walk-start')).toBeNull();
  });

  it('a paused walk reads paused, and the minutes stand still', async () => {
    strength(12);
    saveWalkDraft(pauseWalk(walkAt(T0 - 7 * MIN), T0 - 2 * MIN));
    await renderMove();
    expect(label('move-walk-resume')).toBe('Resume walk · paused · 20 minutes left');
    await advance(5 * MIN);
    expect(label('move-walk-resume')).toBe('Resume walk · paused · 20 minutes left');
  });

  it('ended but unrated: Rate your walk, and the walk screen opens on the rating', async () => {
    strength(12);
    saveWalkDraft(endWalk(walkAt(T0 - 20 * MIN), T0 - 7 * MIN));
    await renderMove();
    expect(label('move-walk-resume')).toBe('Rate your walk · 13 minutes');
    await openWalk();
    expect(screen.getByTestId('walk-rate')).toBeTruthy();
  });

  it('after the rating saves, the normal bonus card is back (re-read on focus)', async () => {
    strength(12);
    saveWalkDraft(endWalk(walkAt(T0 - 20 * MIN), T0 - 7 * MIN));
    const { view } = await renderMove({ refreshKey: true });
    expect(screen.getByTestId('move-walk-resume')).toBeTruthy();
    await view.unmount();
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-rate-easy'));
    expect(loadWalk()).toBeNull();
    await renderMove({ refreshKey: false });
    expect(screen.queryByTestId('move-walk-resume')).toBeNull();
    expect(screen.getByTestId('move-bonus')).toBeTruthy();
  });

  it('a stale walk is offered as Finish or discard, never resumed silently; Discard clears it and saves nothing', async () => {
    strength(12);
    const yesterday = T0 - 20 * 3_600_000; // Dec 14, 4 pm
    saveWalkDraft(walkAt(yesterday));
    await renderMove();
    expect(label('move-walk-resume')).toBe('Unfinished walk from Dec 14 · Finish or discard');
    await openWalk();
    expect(screen.getByTestId('walk-stale')).toHaveTextContent(/Dec 14/);
    // Not resumed: no timer, no rating, nothing ended or saved behind the user's back.
    expect(screen.queryByTestId('walk-now')).toBeNull();
    expect(screen.queryByTestId('walk-rate')).toBeNull();
    await advance(5 * MIN);
    expect(loadWalk()?.endedAt).toBeNull();
    expect(listSessions(db, 5).filter((s) => s.sets.length === 0)).toEqual([]);
    expect(screen.getByTestId('walk-stale')).toHaveTextContent(fmt('cardio.stale', { date: 'Dec 14' }));
    await fireEvent.press(screen.getByTestId('walk-stale-discard'));
    // It asks first, in the app's own sheet (ConfirmSheet): Discard or Keep it
    const ask = within(screen.getByTestId('walk-stale-discard-confirm-panel'));
    expect(ask.getByText(copy['cardio.stale.discard.confirm'])).toBeOnTheScreen();
    expect(ask.getByRole('button', { name: 'Keep it' })).toBeOnTheScreen();
    expect(loadWalk()).not.toBeNull();
    await fireEvent.press(ask.getByRole('button', { name: copy['lift.discard.yes'] }));
    expect(screen.queryByTestId('walk-stale-discard-confirm-panel')).toBeNull();
    expect(loadWalk()).toBeNull();
    expect(listSessions(db, 5).filter((s) => s.sets.length === 0)).toEqual([]);
    expect(screen.getByTestId('walk-start')).toBeTruthy();
    await renderMove({ refreshKey: 1 });
    expect(screen.getByTestId('move-bonus')).toBeTruthy();
  });

  it('Keep it on the stale walk\'s discard sheet keeps the walk and its Finish or discard question (QA 1 on #668, M13)', async () => {
    strength(12);
    const yesterday = T0 - 20 * 3_600_000;
    saveWalkDraft(walkAt(yesterday));
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-stale-discard'));
    await fireEvent.press(within(screen.getByTestId('walk-stale-discard-confirm-panel')).getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByTestId('walk-stale-discard-confirm-panel')).toBeNull();
    expect(loadWalk()).not.toBeNull();
    expect(screen.getByTestId('walk-stale')).toHaveTextContent(/Dec 14/);
    expect(screen.getByTestId('walk-stale-finish')).toBeOnTheScreen();
    expect(screen.getByTestId('walk-stale-discard')).toBeOnTheScreen();
    expect(screen.queryByTestId('walk-start')).toBeNull();
  });

  it('Finish on a stale walk ends it where the clock stopped and asks the rating; a paused one at its pause', async () => {
    strength(12);
    const yesterday = T0 - 20 * 3_600_000;
    saveWalkDraft(pauseWalk(walkAt(yesterday), yesterday + 15 * MIN));
    await openWalk();
    await fireEvent.press(screen.getByTestId('walk-stale-finish'));
    expect(screen.getByTestId('walk-rate')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('walk-rate-moderate'));
    const [s] = listSessions(db, 1);
    expect(s.cardio).toEqual([expect.objectContaining({ kind: 'incline_walk', minutes: 15 })]);
    expect(s.localDate).toBe(localToday(yesterday));
    // The walk's real end (the pause), not the next day's save time.
    expect(s.endedAt).toBe(new Date(yesterday + 15 * MIN).toISOString());
    expect(db.select().from(inclineFeedback).all()).toHaveLength(1);
  });

  it('a stale walk under 5 minutes says it won\'t be saved; Discard leads and Clear clears it, saving nothing', async () => {
    strength(12);
    const yesterday = T0 - 20 * 3_600_000;
    saveWalkDraft(pauseWalk(walkAt(yesterday), yesterday + 3 * MIN));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await openWalk();
    expect(screen.getByTestId('walk-stale')).toHaveTextContent("This walk from Dec 14 was under 5 minutes, so it won't be saved.");
    const actions = screen.getByTestId('walk-stale-actions').props.children as React.ReactElement<{ testID: string }>[];
    expect(actions.map((a) => a.props.testID)).toEqual(['walk-stale-discard', 'walk-stale-finish']);
    expect(screen.getByTestId('walk-stale-finish')).toHaveTextContent('Clear');
    await fireEvent.press(screen.getByTestId('walk-stale-finish'));
    expect(alert).toHaveBeenCalledWith(copy['cardio.tooShort']);
    expect(loadWalk()).toBeNull();
    expect(listSessions(db, 5).filter((x) => x.sets.length === 0)).toEqual([]);
    expect(db.select().from(inclineFeedback).all()).toEqual([]);
  });

  it('a stale walk of about 8 minutes (under half) saves unrated, with no rating screen', async () => {
    strength(12);
    const yesterday = T0 - 20 * 3_600_000;
    saveWalkDraft(pauseWalk(walkAt(yesterday), yesterday + 8 * MIN));
    await openWalk();
    expect(screen.getByTestId('walk-stale')).toHaveTextContent(fmt('cardio.stale', { date: 'Dec 14' }));
    const actions = screen.getByTestId('walk-stale-actions').props.children as React.ReactElement<{ testID: string }>[];
    expect(actions.map((a) => a.props.testID)).toEqual(['walk-stale-finish', 'walk-stale-discard']);
    await fireEvent.press(screen.getByTestId('walk-stale-finish'));
    expect(screen.queryByTestId('walk-rate')).toBeNull();
    expect(screen.getByTestId('walk-saved')).toBeTruthy();
    const [s] = listSessions(db, 1);
    expect(s.cardio).toEqual([expect.objectContaining({ kind: 'incline_walk', minutes: 8 })]);
    expect(db.select().from(inclineFeedback).all()).toEqual([expect.objectContaining({ rating: null })]);
  });

  it('a running finisher left past its end plus the grace asks Finish or discard on return, and saves nothing', async () => {
    strength(12);
    const handlers: ((st: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
      if (type === 'change') handlers.push(handler as (st: AppStateStatus) => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    const fin = createWalkDraft({
      clientId: 'a0000000-0000-4000-8000-000000000002',
      sequenceNo: 13,
      gymClientId: null,
      plan: planWalk(db, { sequenceNo: 13, equipment: { dumbbells: { maxLb: 50 } } }),
      now: T0,
    });
    expect(fin.kind).toBe('finisher');
    saveWalkDraft(fin);
    await openWalk();
    expect(screen.getByTestId('walk-now')).toBeTruthy();
    // Backgrounded: no ticks, only the wall clock moves past the end (10 min) plus the grace.
    jest.setSystemTime(T0 + 10 * MIN + WALK_STALE_GRACE_MS + 1000);
    await act(async () => handlers.forEach((h) => h('active')));
    await advance(1000);
    expect(screen.getByTestId('walk-stale')).toBeTruthy();
    expect(listSessions(db, 5).filter((x) => x.sets.length === 0)).toEqual([]);
    expect(loadWalk()).not.toBeNull();
  });

  it('Finish on a stale, ended walk goes straight to its rating', async () => {
    strength(12);
    const yesterday = T0 - 20 * 3_600_000;
    saveWalkDraft(endWalk(walkAt(yesterday), yesterday + 20 * MIN));
    await openWalk();
    expect(screen.getByTestId('walk-stale')).toBeTruthy();
    expect(screen.getByTestId('walk-stale')).toHaveTextContent("This walk from Dec 14 wasn't rated. Rate it, or discard it.");
    await fireEvent.press(screen.getByTestId('walk-stale-finish'));
    expect(screen.getByTestId('walk-rate')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('walk-rate-easy'));
    expect(listSessions(db, 1)[0].endedAt).toBe(new Date(yesterday + 20 * MIN).toISOString());
  });

  it('the stale controls are gym-sized (56 dp)', async () => {
    strength(12);
    saveWalkDraft(walkAt(T0 - 20 * 3_600_000));
    await openWalk();
    for (const id of ['walk-stale-finish', 'walk-stale-discard']) {
      expect(StyleSheet.flatten(screen.getByTestId(id).props.style).minHeight).toBeGreaterThanOrEqual(56);
    }
  });

  it('a strength session open and a walk running: both cards, each correct (session in the main card, walk below)', async () => {
    strength(12);
    saveDraft(createDraft({ clientId: 'e0000000-0000-4000-8000-000000000001', sequenceNo: 13, localDate: localToday(T0), now: T0 - 30 * MIN, gym: null, lastUsed: {} as Record<SlotId, string | null>, last: {} }));
    saveWalkDraft(walkAt(T0 - 7 * MIN));
    await renderMove();
    expect(screen.getByTestId('move-start')).toHaveTextContent('Resume workout');
    expect(label('move-walk-resume')).toBe('Resume walk · 18 minutes left');
    // Nothing scheduled for the walk.
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('without a walk the bonus card is unchanged', async () => {
    strength(12);
    await renderMove();
    expect(screen.queryByTestId('move-walk-resume')).toBeNull();
    expect(label('move-bonus')).toBe('Optional: incline walk · about 25 minutes');
  });
});

describe('Today: the workout card mirrors the walk, read-only', () => {
  it('shows the walk line under the session line; the card still just opens Move', async () => {
    strength(12);
    saveDraft(createDraft({ clientId: 'e0000000-0000-4000-8000-000000000001', sequenceNo: 13, localDate: localToday(T0), now: T0 - 30 * MIN, gym: null, lastUsed: {} as Record<SlotId, string | null>, last: {} }));
    saveWalkDraft(walkAt(T0 - 7 * MIN));
    const onOpen = jest.fn();
    await render(wrap(<TodayWorkoutCard db={db} onOpen={onOpen} />));
    const card = screen.getByTestId('today-workout');
    expect(card).toHaveTextContent(/Resume workout/);
    expect(screen.getByTestId('today-walk')).toHaveTextContent('Resume walk · 18 min left');
    expect(screen.getByTestId('today-walk').props.accessibilityRole).toBeUndefined();
    expect(card.props.accessibilityLabel).toMatch(/Resume walk · 18 min left/);
    await advance(WALK_CARD_TICK_MS * 4);
    expect(screen.getByTestId('today-walk')).toHaveTextContent('Resume walk · 17 min left');
    await fireEvent.press(card);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('no walk line without a walk', async () => {
    strength(12);
    await render(wrap(<TodayWorkoutCard db={db} onOpen={jest.fn()} />));
    expect(screen.queryByTestId('today-walk')).toBeNull();
  });
});
