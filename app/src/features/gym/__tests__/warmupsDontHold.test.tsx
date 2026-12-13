/**
 * Warm-ups never hold a lift (QA 2's UX audit, gym-day-2sets-done-fold): with both leg press working
 * sets ticked and its warm-ups left, the header said "Leg press · Warm-up set", the rest bar "Next:
 * Leg press", and Chest press stayed collapsed. A lift whose required working sets are done no longer
 * holds the session; while one is left, its warm-ups still come first. The counts say working sets,
 * with the warm-ups done said apart ("4 of 12 sets · 2 warm-ups").
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { activeSlot, createDraft, currentSlot, DRAFT_KEY, loadDraft, nextSlotAfter, saveDraft, setsLeft, type GymDraft } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { GymDayScreen } from '../GymDayScreen';
import type { SlotId } from '../library';
import { liveQueue } from '../live/snapshot';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { buildReview, totalsLine } from '../review';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
// The cover (360 dp, one column), at 1.0.
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 840, scale: 3, fontScale: 1 }),
}));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };

/** Session 4: plan week 2, two working sets per lift, each with its warm-up row first. */
const week2 = (): GymDraft =>
  createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000aa', sequenceNo: 4, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });

/** Ticks the rows of `slot` that `pick` chooses. */
const tickWhere = (d: GymDraft, slot: SlotId, pick: (s: GymDraft['exercises'][SlotId]['sets'][number]) => boolean): GymDraft => ({
  ...d,
  exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets: d.exercises[slot].sets.map((s) => (pick(s) ? { ...s, done: true } : s)) } },
});
const working = (d: GymDraft, slot: SlotId) => tickWhere(d, slot, (s) => !s.warmup);

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(EXACT_ASK_KEY);
});

const openDay = async () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={db} />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
const skipRest = async () => fireEvent(screen.getByTestId('rest-skip'), 'longPress');
/** The rows of `slot` in the stored draft: which are warm-ups, which working sets. */
const rows = (slot: SlotId) => loadDraft()!.exercises[slot].sets.map((s, i) => ({ i, warmup: s.warmup, done: s.done }));
const nowLine = () => screen.getByTestId('gym-now').props.children as string;

describe('warm-ups never hold a lift: the rules (draft.ts)', () => {
  it('both working sets done with the warm-up left: the lift is no longer current, and Next names the next lift', () => {
    const d = working(week2(), 'leg-press');
    expect(d.exercises['leg-press'].sets.some((s) => s.warmup && !s.done)).toBe(true);
    expect(currentSlot(d)).toBe('chest-press');
    expect(activeSlot(d)).toBe('chest-press');
    expect(nextSlotAfter(d, 'leg-press', 0)).toBe('chest-press');
  });

  it('a lift underway with its warm-up unticked stays current, and Next stays on it', () => {
    const d = tickWhere(week2(), 'leg-press', (s) => !s.warmup && s.setIndex === 1);
    expect(currentSlot(d)).toBe('leg-press');
    expect(nextSlotAfter(d, 'leg-press', 0)).toBe('leg-press');
  });

  it('the live queue: the unticked warm-ups of a finished lift drop out; an underway lift keeps its warm-up first', () => {
    const done = working(week2(), 'leg-press');
    const q = liveQueue(done);
    expect(q[0].slot).toBe('chest-press');
    expect(q.some((o) => o.slot === 'leg-press')).toBe(false);
    // Underway: the warm-up first (card order), then the working set left, then the next lift.
    const underway = tickWhere(week2(), 'leg-press', (s) => !s.warmup && s.setIndex === 1);
    const legRows = underway.exercises['leg-press'].sets;
    const head = liveQueue(underway).slice(0, legRows.filter((s) => !s.done).length + 1);
    expect(head.slice(0, -1).map((o) => o.slot)).toEqual(head.slice(0, -1).map(() => 'leg-press'));
    expect(legRows[head[0].row].warmup).toBe(true);
    expect(head[head.length - 1].slot).toBe('chest-press');
  });
});

describe('warm-ups never hold a lift: the gym day', () => {
  it('both working sets ticked, warm-ups left: Next, then the header and the open card move to the next lift', async () => {
    saveDraft(week2());
    await openDay();
    const warmIdx = rows('leg-press').filter((r) => r.warmup).map((r) => r.i);
    expect(warmIdx.length).toBeGreaterThan(0);
    for (const r of rows('leg-press').filter((x) => !x.warmup)) await fireEvent.press(screen.getByTestId(`toggle-leg-press-${r.i}`));
    // The rest bar names the next lift, never the warm-up left behind.
    expect(screen.getByTestId('rest-panel')).toHaveTextContent(new RegExp(fmt('rest.bar.next', { exercise: 'Chest press' })));
    // Through the rest the card stays (no yank), and its line says the lift is done, not "Warm-up set".
    expect(nowLine()).toBe(fmt('gym.now.done', { machine: 'Leg press' }));
    await skipRest();
    expect(screen.queryByTestId('weight-chest-press')).not.toBeNull();
    expect(screen.queryByTestId('weight-leg-press')).toBeNull();
    expect(nowLine().startsWith('Chest press · ')).toBe(true);
    // The warm-up left unticked is still there and still saved as not done.
    expect(rows('leg-press').filter((r) => r.warmup && !r.done).length).toBe(warmIdx.length);
  });

  it('a lift underway with its warm-up unticked stays current, and the header moves on to the next working set (deep dive #2)', async () => {
    saveDraft(week2());
    await openDay();
    // Before any set: the warm-up is next
    expect(nowLine()).toBe(fmt('gym.now.warmupSet', { machine: 'Leg press' }));
    const first = rows('leg-press').find((r) => !r.warmup)!;
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${first.i}`));
    expect(screen.getByTestId('rest-panel')).toHaveTextContent(new RegExp(fmt('rest.bar.next', { exercise: 'Leg press' })));
    await skipRest();
    expect(screen.queryByTestId('weight-leg-press')).not.toBeNull();
    // Set 1 ticked with the warm-up skipped: "Set 2 of 2", never "Warm-up set" again
    expect(nowLine()).toBe(fmt('gym.now.set', { machine: 'Leg press', n: 2, sets: 2 }));
  });
});

describe('counts: working sets, warm-ups apart', () => {
  it('Finish early counts working sets left only', async () => {
    saveDraft(working(week2(), 'leg-press'));
    await openDay();
    await fireEvent.press(screen.getByTestId('finish-save'));
    const left = setsLeft(loadDraft()!);
    // Five lifts of two working sets left; the warm-ups left (one per lift at least) aren't in it.
    expect(left).toBe(10);
    // It asks in the app's own sheet (ConfirmSheet)
    expect(within(screen.getByTestId('finish-confirm-panel')).getByText(fmt('lift.finish.confirm', { n: left, setsWord: 'sets' }))).toBeOnTheScreen();
  });

  it("the saved summary says the warm-ups done after the working sets, and nothing when there were none", async () => {
    const warm = tickWhere(working(week2(), 'leg-press'), 'leg-press', () => true);
    const n = warm.exercises['leg-press'].sets.filter((s) => s.warmup).length;
    saveDraft(warm);
    await openDay();
    await fireEvent.press(screen.getByTestId('finish-save'));
    // Sets are left: Finish in the app's own sheet (ConfirmSheet)
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
    await act(async () => undefined);
    const word = n === 1 ? 'warm‑up' : 'warm‑ups';
    expect(screen.getByTestId('gym-summary')).toHaveTextContent(new RegExp(`2 sets · ${n} ${word}`));
  });

  it("the review's totals: working sets only, then the warm-ups done", () => {
    const set = (exerciseId: string, setIndex: number, warmup: boolean, isDone: boolean) => ({
      exerciseId,
      setIndex,
      warmup,
      weight: 50,
      unit: 'lb' as const,
      reps: isDone ? 10 : null,
      done: isDone,
    });
    const row = {
      clientId: 'c0000000-0000-4000-8000-0000000000bb',
      localDate: '2026-11-29',
      sequenceNo: 4,
      startedAt: '2026-11-29T18:00:00.000Z',
      endedAt: '2026-11-29T18:40:00.000Z',
      cardio: [],
      sets: [
        set('leg-press', 0, true, true),
        set('leg-press', 1, false, true),
        set('leg-press', 2, false, true),
        set('chest-press', 0, true, true),
        set('chest-press', 1, false, true),
        set('chest-press', 2, false, true),
        set('seated-row', 0, true, false),
        set('seated-row', 1, false, false),
        set('seated-row', 2, false, false),
      ],
    };
    const r = buildReview(row);
    expect(r.totals.setsDone).toBe(4);
    expect(r.totals.setsTotal).toBe(6);
    expect(totalsLine(r)).toContain('4 of 6 sets · 2 warm‑ups');
    // No warm-up done: nothing said about them.
    const none = buildReview({ ...row, sets: row.sets.map((s) => (s.warmup ? { ...s, done: false, reps: null } : s)) });
    expect(totalsLine(none)).toContain('4 of 6 sets');
    expect(totalsLine(none)).not.toContain('warm');
  });
});
