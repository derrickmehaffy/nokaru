/**
 * Add a set past the plan's sets (owner feedback 2026-12-16: "I cannot add more than 3 sets"):
 * the plan's sets stay its prescription, and Add a set goes on, each extra optional, up to
 * MAX_SETS_PER_LIFT for a lift and MAX_SETS for the session.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { LIVE_MAX_SETS_PER_EXERCISE, MAX_SETS, MAX_SETS_PER_LIFT, SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { fmt } from '../copy';
import { addLift, addWorkingSet, createDraft, DRAFT_KEY, loadDraft, saveDraft, setsLeft, toSessionInput, type GymDraft } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { GymDayScreen } from '../GymDayScreen';
import type { SlotId } from '../library';
import { ONE_PAGE_KEY, resetOnePageCache } from '../onePage';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 840, scale: 3, fontScale: 1 }),
}));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const DEADLIFT = 'barbell-deadlift';

const week2 = (): GymDraft =>
  createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000aa', sequenceNo: 4, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });

/** Every plan lift's working sets ticked: the plan part of the day is done. */
const planDone = (d: GymDraft): GymDraft => ({
  ...d,
  exercises: Object.fromEntries(
    Object.entries(d.exercises).map(([slot, x]) => [slot, { ...x, sets: x.sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T })) }]),
  ) as GymDraft['exercises'],
});

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  // Every row shows (the one-page cover is its own test below)
  Storage.setItemSync(ONE_PAGE_KEY, '0');
  // The setting is read once at start-up: re-read it for this test
  resetOnePageCache();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(EXACT_ASK_KEY);
  Storage.removeItemSync(ONE_PAGE_KEY);
  resetOnePageCache();
});

const openDay = async (canAddLift = true) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={db} canAddLift={canAddLift} />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );

const working = (sets: { warmup: boolean }[]) => sets.filter((s) => !s.warmup).length;
/** `n` more working sets on a plan slot, as Add a set makes them. */
const withMore = (d: GymDraft, slot: SlotId, n: number): GymDraft => {
  let x = d.exercises[slot];
  for (let i = 0; i < n; i++) x = addWorkingSet(x, 10);
  return { ...d, exercises: { ...d.exercises, [slot]: x } };
};
const open = async (id: string) => {
  const row = screen.queryByTestId(`row-${id}`);
  if (row) await fireEvent.press(row);
};

describe('Add a set past the plan’s sets', () => {
  it('the ceiling fits every layer: a lift at the ceiling with two warm-ups fits the live snapshot, and the session cap holds more than one lift', () => {
    expect(MAX_SETS_PER_LIFT + 2).toBeLessThanOrEqual(LIVE_MAX_SETS_PER_EXERCISE);
    expect(MAX_SETS_PER_LIFT).toBeLessThan(MAX_SETS);
  });

  it('a 3-set lift takes a 4th and 5th set, named for them, optional and saved; a reload keeps them', async () => {
    saveDraft(week2());
    await openDay();
    await open('leg-press');
    // Week 2: 2 sets and an optional 3rd, so the plan's most is 3
    expect(working(loadDraft()!.exercises['leg-press'].sets)).toBe(2);
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    expect(screen.getByTestId('add-set-leg-press')).toHaveTextContent(fmt('lift.optionalNth', { nth: '4th' }), { exact: false });
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    expect(screen.getByTestId('add-set-leg-press')).toHaveTextContent(fmt('lift.optionalNth', { nth: '5th' }), { exact: false });
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    const sets = loadDraft()!.exercises['leg-press'].sets;
    expect(working(sets)).toBe(5);
    // The extra rows are named as optional sets
    expect(screen.getByText(fmt('lift.optionalNth', { nth: '4th' }), { exact: false })).toBeTruthy();
    // Ticked, the 4th set saves like any set
    const fourth = sets.findIndex((s) => !s.warmup && s.setIndex === 4);
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${fourth}`));
    // The app closed and opened again
    await cleanup();
    // Reloaded: still five, the 4th ticked
    await openDay();
    await open('leg-press');
    const again = loadDraft()!.exercises['leg-press'].sets;
    expect(working(again)).toBe(5);
    expect(again[fourth].done).toBe(true);
    expect(screen.getByTestId(`toggle-leg-press-${fourth}`)).toBeTruthy();
    // The saved session has the five, each with its own setIndex
    const saved = toSessionInput(loadDraft()!, T).sets.filter((s) => s.exerciseId === 'leg-press' && !s.warmup);
    expect(saved).toHaveLength(5);
    expect(new Set(saved.map((s) => s.setIndex)).size).toBe(5);
    expect(saved.filter((s) => s.done)).toHaveLength(1);
  });

  it('an added lift takes a set past its plan too', async () => {
    saveDraft(addLift(planDone(week2()), DEADLIFT));
    await openDay();
    const before = working(loadDraft()!.added![0].sets);
    for (let i = 0; i < 3; i++) await fireEvent.press(screen.getByTestId(`add-set-${DEADLIFT}`));
    expect(working(loadDraft()!.added![0].sets)).toBe(before + 3);
    expect(screen.getByTestId(`add-set-${DEADLIFT}`)).toBeTruthy();
  });

  it(`at ${MAX_SETS_PER_LIFT} working sets, one more is refused, calmly, in words where the button was`, async () => {
    const d = week2();
    saveDraft(withMore(d, 'leg-press', MAX_SETS_PER_LIFT - working(d.exercises['leg-press'].sets)));
    await openDay();
    await open('leg-press');
    expect(screen.queryByTestId('add-set-leg-press')).toBeNull();
    expect(screen.getByTestId('add-set-refused-leg-press')).toHaveTextContent(fmt('lift.setsCeiling', { max: MAX_SETS_PER_LIFT }));
    // Another lift still adds
    await open('chest-press');
    expect(screen.getByTestId('add-set-chest-press')).toBeTruthy();
  });

  it(`a session already holding ${MAX_SETS} sets refuses one more, saying why`, async () => {
    let d = week2();
    const count = () => Object.values(d.exercises).reduce((n, x) => n + x.sets.length, 0);
    // Lifts filled one set at a time until the session holds 60, so one lift stays under its ceiling
    for (const slot of Object.keys(d.exercises) as SlotId[])
      while (count() < MAX_SETS && working(d.exercises[slot].sets) < MAX_SETS_PER_LIFT) d = withMore(d, slot, 1);
    const total = count();
    expect(total).toBeGreaterThanOrEqual(MAX_SETS);
    saveDraft(d);
    await openDay();
    const slot = (Object.keys(d.exercises) as SlotId[]).find((s) => working(d.exercises[s].sets) < MAX_SETS_PER_LIFT)!;
    expect(slot).toBeDefined();
    await open(slot);
    expect(screen.queryByTestId(`add-set-${slot}`)).toBeNull();
    expect(screen.getByTestId(`add-set-refused-${slot}`)).toHaveTextContent(fmt('lift.setsSessionFull', { max: MAX_SETS }));
  });

  it('a quick double tap at the ceiling adds nothing: addWorkingSet itself stops at the ceiling (Security on #809)', async () => {
    const d = week2();
    saveDraft(withMore(d, 'leg-press', MAX_SETS_PER_LIFT - 1 - working(d.exercises['leg-press'].sets)));
    await openDay();
    await open('leg-press');
    const button = screen.getByTestId('add-set-leg-press');
    // Both presses land before the card re-renders without the button
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(working(loadDraft()!.exercises['leg-press'].sets)).toBe(MAX_SETS_PER_LIFT);
    // And directly: never past it, however often
    let x = loadDraft()!.exercises['leg-press'];
    for (let i = 0; i < 5; i++) x = addWorkingSet(x, 10);
    expect(working(x.sets)).toBe(MAX_SETS_PER_LIFT);
  });

  it('extra sets stay optional: once done they never count as left, as the plan’s optional set', () => {
    const d = withMore(planDone(week2()), 'leg-press', 2);
    // Added and not done: shown as left (as an added optional 3rd is today)
    expect(setsLeft(d)).toBe(2);
    const done = { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], sets: d.exercises['leg-press'].sets.map((s) => ({ ...s, done: true })) } } };
    expect(setsLeft(done)).toBe(0);
  });
});
