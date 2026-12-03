/**
 * The recovery hint on a gym day (P11, design §6, App 1's side): the line on Today's gym card when a
 * plan session is next and on the gym day above the first exercise, never inside the readiness
 * check; "Go lighter today" (setsFor's lighterWeek, today's draft only, reversible before the first
 * working set); "Why?" (App 2's sheet, mounted by the screen, outside the list and the card); and
 * "Not today" (hidden for the profile's date only).
 *
 * Dates: the profile is UTC and the clock is 02:00 UTC on Dec 2, which is still Dec 1 on a phone in
 * Los Angeles and already the afternoon of Dec 2 in Auckland. The hint's nights end on the
 * profile's Dec 2, so every case holds in each zone (run with TZ=America/Los_Angeles, UTC and
 * Pacific/Auckland).
 */
import { AppState, StyleSheet, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { recoveryCopy } from '@/features/health/recovery/hint';
import { minusDays, recoveryHintFor, type HrNight } from '@/features/health/recovery/rules';
import { RECOVERY_KEY, resetRecoveryStateForTests, setRecoveryState } from '@/features/health/recovery/store';
import { useGymChoice } from '@/state/gymChoice';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { clearGymAccountState } from '../accountState';
import { copy } from '../copy';
import { nextSequenceNo, saveSession } from '../data';
import { createDraft, DRAFT_KEY, hasDoneWorkingSet, lighterChanges, loadDraft, possibleSlots, saveDraft, setLighter, toSessionInput, type GymDraft } from '../draft';
import { GymDayScreen, initDraft } from '../GymDayScreen';
import { TRIP_KEY } from '../gymToday';
import type { SlotId } from '../library';
import { previewPlan, startInputs } from '../preview';
import { localToday, resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { recoveryLineShows, recoveryLineText, workingSetDoneOn } from '../RecoveryLine';
import { dismissToday, recoveryDayFor, RECOVERY_DAY_KEY, resetRecoveryDayCache, setLighterToday } from '../recoveryDay';
import { buildRepeatDraft } from '../repeat';
import type { WorkoutSet } from '../schema';
import { TodayWorkoutCard } from '../TodayWorkoutCard';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
let mockUuid = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `c0000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}`),
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

/** 02:00 UTC on Dec 2: the profile's (UTC) Dec 2; Dec 1 in Los Angeles, Dec 2 in Auckland. */
const T = Date.parse('2026-12-02T02:00:00.000Z');
const DAY_MS = 86_400_000;
const TODAY = '2026-12-02';
const TOMORROW = '2026-12-03';
const ZEPP = 'com.huami.watch.hmwatchmanager';
const COVER = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 48 } };
const CLEARED = { tier: 'start' as const, date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } };

/** 30 steady nights around 55, then the last three, ending on `end` (last night). */
function nights(last3: number[], end = TODAY): HrNight[] {
  return [...Array.from({ length: 30 }, (_, i) => 54 + (i % 3)), ...last3].map((v, i, all) => ({
    localDate: minusDays(end, all.length - 1 - i),
    restingBpm: v,
    restingOrigin: ZEPP,
    hrvLn: null,
    hrvOrigin: null,
  }));
}
const RAISED = [55, 60, 60];
const STEADY = [55, 56, 55];

let db: Db;

const workingSet: WorkoutSet = { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true };

/** `count` strength sessions before today: the next is session count + 1 (4 is week 2). */
function strength(count: number) {
  for (let i = 1; i <= count; i++) {
    saveSession(db, {
      clientId: `b0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      localDate: minusDays(TODAY, 20 - i),
      startedAt: new Date(T - (20 - i) * DAY_MS).toISOString(),
      endedAt: new Date(T - (20 - i) * DAY_MS + 50 * 60_000).toISOString(),
      sequenceNo: i,
      sets: [workingSet],
      cardio: [],
    });
  }
}

beforeEach(() => {
  mockUuid = 0;
  jest.useFakeTimers({ now: T });
  setClock(() => Date.now());
  db = createDb('memory');
  useProfile.setState({ profile: { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile });
  for (const k of [DRAFT_KEY, TRIP_KEY, RECOVERY_KEY, RECOVERY_DAY_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetRecoveryStateForTests();
  resetRecoveryDayCache();
  resetReadinessCache();
  setReadiness(CLEARED);
  useGymChoice.getState().clear();
  setRecoveryState({ on: true, granted: true, nights: nights(RAISED) });
  strength(3);
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, _h: (s: AppStateStatus) => void) => {
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
  useProfile.setState({ profile: null });
});

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const hostKids = (el: El) => (el.children as (El | string)[]).filter((c): c is El => typeof c === 'object');
const listIds = () => hostKids(hostKids(screen.getByTestId('gym-day-list'))[0]).map((c) => String(c.props.testID));
const within = (el: El, id: string): boolean => {
  for (let p: El | null = el.parent; p; p = p.parent) if (p.props.testID === id) return true;
  return false;
};
const working = (d: GymDraft, slot: SlotId) => d.exercises[slot].sets.filter((s) => !s.warmup).length;
const workingCounts = (d: GymDraft) => Object.fromEntries(possibleSlots(d).map((s) => [s, working(d, s)]));

const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={COVER}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);
async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}
async function openGymDay() {
  await render(wrap(<GymDayScreen db={db} keepAwake={false} />));
  await flush();
}
async function openCard(onRecoveryWhy = jest.fn()) {
  await render(wrap(<TodayWorkoutCard db={db} onOpen={jest.fn()} onPlan={jest.fn()} onRecoveryWhy={onRecoveryWhy} />));
  await flush();
  return onRecoveryWhy;
}
/** The next profile day: the clock moves on and the screens' minute check sees it. */
async function nextDay() {
  setClock(() => T + DAY_MS);
  await act(async () => {
    jest.advanceTimersByTime(60_000);
  });
}

it("the setup: the profile's day is Dec 2 whatever the phone's zone", () => {
  expect(startInputs(db).localDate).toBe(TODAY);
  if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/Los_Angeles') expect(localToday(T)).toBe('2026-12-01');
  if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Pacific/Auckland') expect(localToday(T)).toBe(TODAY);
  expect(nextSequenceNo(db)).toBe(4);
});

describe('when the line shows (recoveryLineShows, from recoveryHintFor fixtures)', () => {
  const opts = { medicationMode: false };
  const base = { notToday: false, workingSetDone: false, lighterChanges: true, startLight: false };

  it('raised nights: shown; steady nights, or nights ending another day: not', () => {
    const raised = recoveryHintFor(nights(RAISED), TODAY, opts);
    expect(recoveryLineShows({ ...base, hint: raised })).toEqual({ show: true, signal: 'restingHr', nights: 'sustained', origin: ZEPP });
    expect(recoveryLineShows({ ...base, hint: recoveryHintFor(nights(STEADY), TODAY, opts) })).toBeNull();
    // Last night is the profile's Dec 2: nights that end on Dec 1 have no value for it.
    expect(recoveryLineShows({ ...base, hint: recoveryHintFor(nights(RAISED, '2026-12-01'), TODAY, opts) })).toBeNull();
  });

  it('not after Not today, once a working set is done, or when lighter changes nothing', () => {
    const hint = recoveryHintFor(nights(RAISED), TODAY, opts);
    expect(recoveryLineShows({ ...base, hint, notToday: true })).toBeNull();
    expect(recoveryLineShows({ ...base, hint, workingSetDone: true })).toBeNull();
    expect(recoveryLineShows({ ...base, hint, lighterChanges: false })).toBeNull();
    // The readiness check said start light: one calm message a day, not two (PM).
    expect(recoveryLineShows({ ...base, hint, startLight: true })).toBeNull();
  });

  it('week 1 (one set each, the easy start) and a repeat are already as light as the plan goes', () => {
    const d = (seq: number) => createDraft({ clientId: 'x', sequenceNo: seq, localDate: TODAY, now: T, gym: null, lastUsed: {} as never, last: {} });
    expect(lighterChanges(d(1))).toBe(false);
    expect(lighterChanges(d(3))).toBe(false);
    expect(lighterChanges(d(4))).toBe(true);
    const repeat = buildRepeatDraft(db, { clientId: 'b0000000-0000-4000-8000-000000000003', fill: 'next' }, T)!;
    expect(repeat.repeat).toBeDefined();
    expect(lighterChanges(repeat)).toBe(false);
    expect(setLighter(repeat, true)).toBe(repeat);
  });

  it('the copy: words only, no numbers, no injury, strain, overtraining, readiness or score words', () => {
    const mine = ['recovery.lighter.on', 'recovery.lighter.undo', 'recovery.lighter.undo.a11y', 'recovery.lighter.a11y.hint', 'recovery.why.a11y.hint', 'recovery.notToday.a11y.hint'] as const;
    const all = mine.map((k) => copy[k]).join(' ').toLowerCase();
    expect(all).not.toMatch(/\d|injur|strain|overtrain|readiness|recovery score|score|illness|risk|abnormal|warning/);
    expect(recoveryLineText({ show: true, signal: 'restingHr', nights: 'sustained', origin: ZEPP }, false)).toBe(recoveryCopy.line.restingHr);
    expect(recoveryLineText({ show: true, signal: 'hrv', nights: 'sustained', origin: ZEPP }, true)).toBe(copy['recovery.lighter.on']);
  });
});

describe('Go lighter: today’s draft only, never the plan; reversible before the first working set', () => {
  it('setLighter takes a set off each lift and gives it back; nothing else changes', () => {
    const full = initDraft(db);
    expect(full.sequenceNo).toBe(4);
    const before = workingCounts(full);
    expect(Object.values(before).every((n) => n === 2)).toBe(true);
    const light = setLighter(full, true);
    expect(light.lighter).toBe(true);
    expect(Object.values(workingCounts(light)).every((n) => n === 1)).toBe(true);
    expect({ ...light, exercises: null, lighter: undefined }).toEqual({ ...full, exercises: null, lighter: undefined });
    const back = setLighter(light, false);
    expect(back.lighter).toBeUndefined();
    expect(workingCounts(back)).toEqual(before);
    // Never sent: the saved session has no such field.
    expect(JSON.stringify(toSessionInput(light, T))).not.toMatch(/lighter/);
  });

  it('not once a working set is done (a warm-up alone still allows it)', () => {
    const full = initDraft(db);
    const slot = possibleSlots(full)[0];
    const warm = full.exercises[slot].sets.findIndex((s) => s.warmup);
    const withWarmup: GymDraft = {
      ...full,
      exercises: { ...full.exercises, [slot]: { ...full.exercises[slot], sets: full.exercises[slot].sets.map((s, i) => (i === warm ? { ...s, done: true } : s)) } },
    };
    expect(hasDoneWorkingSet(withWarmup)).toBe(false);
    expect(setLighter(withWarmup, true).lighter).toBe(true);
    const first = full.exercises[slot].sets.findIndex((s) => !s.warmup);
    const started: GymDraft = {
      ...full,
      exercises: { ...full.exercises, [slot]: { ...full.exercises[slot], sets: full.exercises[slot].sets.map((s, i) => (i === first ? { ...s, done: true } : s)) } },
    };
    expect(setLighter(started, true)).toBe(started);
    expect(setLighter({ ...started, lighter: true }, false).lighter).toBe(true);
  });

  it('chosen on Today: the preview and the session started today are the lighter version; tomorrow is the full plan', () => {
    setLighterToday(TODAY, true);
    const preview = previewPlan(db, T);
    expect(preview.draft.lighter).toBe(true);
    expect(Object.values(workingCounts(preview.draft)).every((n) => n === 1)).toBe(true);
    const started = initDraft(db);
    expect(started.lighter).toBe(true);
    expect(nextSequenceNo(db)).toBe(4);
    // The next day's session (a new draft) is the plan's, whatever was chosen today.
    Storage.removeItemSync(DRAFT_KEY);
    expect(previewPlan(db, T + DAY_MS).draft.lighter).toBeUndefined();
  });

  it('a stored draft keeps only a real `true`', () => {
    const d = initDraft(db);
    Storage.setItemSync(DRAFT_KEY, JSON.stringify({ ...d, lighter: 'yes' }));
    expect(loadDraft()?.lighter).toBeUndefined();
    saveDraft(setLighter(d, true));
    expect(loadDraft()?.lighter).toBe(true);
  });
});

describe('Not today: for the profile’s date only', () => {
  it('stored by date; the next day it counts for nothing', () => {
    dismissToday(TODAY);
    expect(recoveryDayFor(TODAY)).toEqual({ lighter: false, notToday: true });
    expect(recoveryDayFor(TOMORROW)).toEqual({ lighter: false, notToday: false });
    resetRecoveryDayCache();
    expect(recoveryDayFor(TODAY).notToday).toBe(true);
  });

  it('an account wipe forgets it', () => {
    dismissToday(TODAY);
    setLighterToday(TODAY, true);
    clearGymAccountState();
    expect(recoveryDayFor(TODAY)).toEqual({ lighter: false, notToday: false });
    expect(Storage.getItemSync(RECOVERY_DAY_KEY)).toBeNull();
  });
});

describe('the gym day: above the first exercise', () => {
  it('right after the warm-up, before the first lift; one block of words and one row of 48 dp actions', async () => {
    await openGymDay();
    const ids = listIds();
    expect(ids.slice(0, 3)).toEqual(['gym-strip', 'warmup-card', 'recovery-line']);
    expect(ids[3]).toMatch(/^machine-/);
    expect(screen.getByTestId('recovery-line-text')).toHaveTextContent(recoveryCopy.line.restingHr, { exact: true });
    // As little height above Set 1 as it can: the words and one row of actions, nothing else.
    expect(hostKids(screen.getByTestId('recovery-line')).map((c) => c.props.testID)).toEqual(['recovery-line-text', 'recovery-actions']);
    expect(flat(screen.getByTestId('recovery-actions'))).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    for (const id of ['recovery-lighter', 'recovery-why', 'recovery-not-today']) {
      const s = flat(screen.getByTestId(id));
      expect([id, s.minHeight, s.minWidth]).toEqual([id, 48, 48]);
      expect(screen.getByTestId(id).props.accessibilityRole).toBe('button');
    }
  });

  it('steady nights, or the hint off: no line, and the list is as before', async () => {
    setRecoveryState({ nights: nights(STEADY) });
    await openGymDay();
    expect(screen.queryByTestId('recovery-line')).toBeNull();
    expect(listIds()[2]).toMatch(/^machine-/);
  });

  it('Go lighter: the open draft drops a set per lift, the plan stays; Undo brings it back', async () => {
    await openGymDay();
    const before = workingCounts(loadDraft()!);
    await fireEvent.press(screen.getByTestId('recovery-lighter'));
    const light = loadDraft()!;
    expect(light.lighter).toBe(true);
    expect(Object.values(workingCounts(light)).every((n) => n === 1)).toBe(true);
    expect(recoveryDayFor(TODAY).lighter).toBe(true);
    expect(nextSequenceNo(db)).toBe(4);
    expect(screen.getByTestId('recovery-line-text')).toHaveTextContent(copy['recovery.lighter.on'], { exact: true });
    await fireEvent.press(screen.getByTestId('recovery-undo'));
    expect(loadDraft()!.lighter).toBeUndefined();
    expect(workingCounts(loadDraft()!)).toEqual(before);
    expect(recoveryDayFor(TODAY).lighter).toBe(false);
  });

  it('after Go lighter, no optional set: no "+ set" on any card, and Undo brings it back (QA 1 on #582)', async () => {
    await openGymDay();
    const slot = possibleSlots(loadDraft()!)[0];
    expect(screen.getByTestId(`add-set-${slot}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('recovery-lighter'));
    expect(screen.queryByTestId(`add-set-${slot}`)).toBeNull();
    expect(screen.queryByText(copy['lift.optional2nd'], { exact: false })).toBeNull();
    expect(screen.queryByText(copy['lift.optional3rd'], { exact: false })).toBeNull();
    await fireEvent.press(screen.getByTestId('recovery-undo'));
    expect(screen.getByTestId(`add-set-${slot}`)).toBeTruthy();
  });

  it('gone once a working set is ticked', async () => {
    await openGymDay();
    const d = loadDraft()!;
    const slot = possibleSlots(d)[0];
    const first = d.exercises[slot].sets.findIndex((s) => !s.warmup);
    await fireEvent.press(screen.getByTestId(`toggle-${slot}-${first}`));
    expect(hasDoneWorkingSet(loadDraft()!)).toBe(true);
    expect(screen.queryByTestId('recovery-line')).toBeNull();
  });

  it('Why? opens the sheet, mounted by the screen: not in the list or the line', async () => {
    await openGymDay();
    expect(screen.queryByText(recoveryCopy.sheetTitle)).toBeNull();
    await fireEvent.press(screen.getByTestId('recovery-why'));
    const sheet = screen.getByTestId('recovery-sheet-panel');
    expect(screen.getByText(/from Zepp with your last month/)).toBeOnTheScreen();
    expect(within(sheet, 'gym-day-list')).toBe(false);
    expect(within(sheet, 'recovery-line')).toBe(false);
    expect(within(sheet, 'gym-day')).toBe(true);
    await fireEvent.press(screen.getByText(recoveryCopy.close));
    expect(screen.queryByText(/from Zepp with your last month/)).toBeNull();
  });

  it('Not today hides it for the day', async () => {
    await openGymDay();
    await fireEvent.press(screen.getByTestId('recovery-not-today'));
    expect(screen.queryByTestId('recovery-line')).toBeNull();
    expect(recoveryDayFor(TODAY).notToday).toBe(true);
  });

  it('never inside the readiness check: not before it is answered', async () => {
    resetReadinessCache();
    setReadiness(null);
    await openGymDay();
    expect(screen.queryByTestId('gym-day')).toBeNull();
    expect(screen.queryByTestId('recovery-line')).toBeNull();
    expect(screen.queryByText(recoveryCopy.line.restingHr)).toBeNull();
  });

  it('not on a repeat, nor in week 1', async () => {
    saveDraft(buildRepeatDraft(db, { clientId: 'b0000000-0000-4000-8000-000000000003', fill: 'next' }, T)!);
    await openGymDay();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(screen.queryByTestId('recovery-line')).toBeNull();
  });

  it('not when the readiness check said start light (the hold), nor in a session started under it', async () => {
    resetReadinessCache();
    setReadiness({ tier: 'caution', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
    await openGymDay();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(loadDraft()!.holdIncrease).toBe(true);
    expect(screen.queryByTestId('recovery-line')).toBeNull();
  });

  it('a session started under the hold stays without it after a clear recheck', async () => {
    saveDraft({ ...initDraft(db), holdIncrease: true });
    await openGymDay();
    expect(screen.getByTestId('gym-day')).toBeOnTheScreen();
    expect(screen.queryByTestId('recovery-line')).toBeNull();
  });

  it('not in week 1 (the easy start)', async () => {
    db = createDb('memory');
    await openGymDay();
    expect(loadDraft()!.sequenceNo).toBe(1);
    expect(screen.queryByTestId('recovery-line')).toBeNull();
  });
});

describe("Today's gym card: when a plan session is next", () => {
  it('the line and its actions are on the card, and it speaks them', async () => {
    await openCard();
    const line = screen.getByTestId('recovery-line');
    expect(within(line, 'today-workout')).toBe(true);
    expect(screen.getByTestId('today-workout').props.accessibilityLabel).toContain(recoveryCopy.line.restingHr);
    for (const id of ['recovery-lighter', 'recovery-why', 'recovery-not-today']) expect(flat(screen.getByTestId(id)).minHeight).toBeGreaterThanOrEqual(48);
  });

  it('Go lighter: the preview is the lighter session (shorter), Undo the full one; the card stays', async () => {
    await openCard();
    const full = screen.getByTestId('today-next-line').props.children as string;
    await fireEvent.press(screen.getByTestId('recovery-lighter'));
    expect(recoveryDayFor(TODAY).lighter).toBe(true);
    expect(screen.getByTestId('today-next-line').props.children).not.toBe(full);
    expect(screen.getByTestId('recovery-line-text')).toHaveTextContent(copy['recovery.lighter.on'], { exact: true });
    await fireEvent.press(screen.getByTestId('recovery-undo'));
    expect(screen.getByTestId('today-next-line').props.children).toBe(full);
    expect(loadDraft()).toBeNull();
  });

  it('Why? asks the screen for its sheet (the card mounts none)', async () => {
    const onWhy = await openCard();
    await fireEvent.press(screen.getByTestId('recovery-why'));
    expect(onWhy).toHaveBeenCalledWith({ show: true, signal: 'restingHr', nights: 'sustained', origin: ZEPP });
    expect(screen.queryByTestId('recovery-sheet-panel')).toBeNull();
  });

  it('Not today: gone for the day, back the next day', async () => {
    await openCard();
    await fireEvent.press(screen.getByTestId('recovery-not-today'));
    expect(screen.queryByTestId('recovery-line')).toBeNull();
    await act(async () => setRecoveryState({ nights: nights(RAISED, TOMORROW) }));
    expect(screen.queryByTestId('recovery-line')).toBeNull();
    await nextDay();
    expect(screen.getByTestId('recovery-line')).toBeOnTheScreen();
  });

  it('not once a working set is done today (a session saved earlier today)', async () => {
    saveSession(db, {
      clientId: 'b0000000-0000-4000-8000-000000000099',
      localDate: TODAY,
      startedAt: new Date(T - 60 * 60_000).toISOString(),
      endedAt: new Date(T - 10 * 60_000).toISOString(),
      sequenceNo: 4,
      sets: [workingSet],
      cardio: [],
    });
    expect(workingSetDoneOn(db, TODAY)).toBe(true);
    await openCard();
    expect(screen.getByTestId('today-workout')).toBeOnTheScreen();
    expect(screen.queryByTestId('recovery-line')).toBeNull();
  });

  it('not in week 1 (the easy start): the plan session is next, the line is not', async () => {
    db = createDb('memory');
    await openCard();
    expect(screen.getByTestId('today-next-title')).toBeOnTheScreen();
    expect(screen.queryByTestId('recovery-line')).toBeNull();
  });

  it('not when the readiness check said start light (caution, or a joint note on refer)', async () => {
    for (const r of [
      { tier: 'caution' as const, date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } },
      { tier: 'refer' as const, date: '2026-11-29', cleared: true, notes: { disease: false, joint: true } },
    ]) {
      resetReadinessCache();
      setReadiness(r);
      const view = await render(wrap(<TodayWorkoutCard db={db} onOpen={jest.fn()} onPlan={jest.fn()} onRecoveryWhy={jest.fn()} />));
      await flush();
      expect(screen.getByTestId('today-next-title')).toBeOnTheScreen();
      expect(screen.queryByTestId('recovery-line')).toBeNull();
      await view.unmount();
    }
  });

  it('not while the readiness check is unanswered (the card opens Move, no plan)', async () => {
    resetReadinessCache();
    setReadiness(null);
    await openCard();
    expect(screen.getByTestId('today-workout')).toBeOnTheScreen();
    expect(screen.queryByTestId('recovery-line')).toBeNull();
  });
});
