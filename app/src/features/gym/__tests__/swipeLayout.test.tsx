/**
 * Workout layout Swipe (owner-approved design, 2026-12-16): a device setting under Settings › Gym,
 * Swipe by default since the owner's decision of 2026-12-18 (an explicit List stays). On the cover, Swipe shows one lift a page with a progress strip (one segment a
 * lift, then Wrap up), ‹ › at the bottom and a horizontal swipe to move. A done lift's page stays put
 * (no move when the rest ends) with a Next button; Do later moves the page to the end and shows the
 * next lift; Wrap up lists every lift (a tap goes back) with End workout. The inner screen keeps
 * its two panes. The voice "Go to it" line is in live/__tests__/swipeVoice.test.tsx.
 */
import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { NO_FLAGS, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { addLift, DRAFT_KEY, loadDraft, saveDraft, type GymDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';
import { isSwipe, swipeStep, SWIPE_DX } from '../swipePages';
import { resetWorkoutLayoutCache, setWorkoutLayout, workoutLayout, WORKOUT_LAYOUT_KEY } from '../workoutLayout';
import { WorkoutLayoutRow } from '../WorkoutLayoutRow';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const mockDims = {
  value: { width: 360, height: 840, scale: 3, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

const T = Date.parse('2026-11-29T18:00:00.000Z');
const COVER = { width: 360, height: 840 };
const INNER = { width: 752, height: 835 };

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 1 });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(SETUP_SEEN_KEY);
  Storage.removeItemSync(WORKOUT_LAYOUT_KEY);
  resetWorkoutLayoutCache();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(WORKOUT_LAYOUT_KEY);
  resetWorkoutLayoutCache();
});

const wrap = (node: React.ReactElement) => {
  const m = mockDims.value;
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 48 } };
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>{node}</ThemeProvider>
    </SafeAreaProvider>
  );
};
const openDay = async () => render(wrap(<GymDayScreen db={db} />));

/** A draft edited before the day opens (the screen reads it from kv). */
async function withDraft(edit: (d: GymDraft) => GymDraft) {
  const view = await openDay();
  await act(async () => view.unmount());
  saveDraft(edit(loadDraft()!));
}

const hidden = { includeHiddenElements: true } as const;
/** The lift cards on screen (each card has its weight row). */
const openSlots = () => screen.queryAllByTestId(/^weight-row-/).map((el) => String(el.props.testID).replace('weight-row-', ''));
const position = () => screen.getByTestId('swipe-position');
const segments = () => screen.getAllByTestId(/^swipe-seg-\d+$/);
/** Ticks every set of the open `slot`. */
async function tickAll(slot: string) {
  for (const t of screen.getAllByTestId(new RegExp(`^toggle-${slot}-\\d+$`))) await fireEvent.press(t);
}

describe('the setting', () => {
  it('is Swipe by default (owner decision 2026-12-18): nothing stored shows the strip', async () => {
    expect(Storage.getItemSync(WORKOUT_LAYOUT_KEY)).toBeNull();
    expect(workoutLayout()).toBe('swipe');
    await openDay();
    expect(screen.getByTestId('gym-swipe')).toBeTruthy();
  });

  it('an explicit List stays List: the cover is the usual list, no strip', async () => {
    Storage.setItemSync(WORKOUT_LAYOUT_KEY, 'list');
    resetWorkoutLayoutCache();
    expect(workoutLayout()).toBe('list');
    await openDay();
    expect(screen.getByTestId('gym-column')).toBeTruthy();
    expect(screen.queryByTestId('gym-swipe')).toBeNull();
  });

  it('anything else stored reads as Swipe', () => {
    Storage.setItemSync(WORKOUT_LAYOUT_KEY, 'tiles');
    resetWorkoutLayoutCache();
    expect(workoutLayout()).toBe('swipe');
  });

  it('Settings › Gym › Workout layout: two radios, Swipe checked by default; a pick is stored on the device', async () => {
    await render(wrap(<WorkoutLayoutRow />));
    const list = screen.getByTestId('workout-layout-list');
    const swipe = screen.getByTestId('workout-layout-swipe');
    expect(list.props.accessibilityRole).toBe('radio');
    expect(list.props.accessibilityState).toEqual({ checked: false });
    expect(swipe.props.accessibilityState).toEqual({ checked: true });
    expect(swipe.props.accessibilityLabel).toBe(`${copy['settings.layout.swipe']}. ${copy['settings.layout.swipe.sub']}`);
    await fireEvent.press(swipe);
    expect(Storage.getItemSync(WORKOUT_LAYOUT_KEY)).toBe('swipe');
    expect(screen.getByTestId('workout-layout-swipe').props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(screen.getByTestId('workout-layout-list'));
    expect(Storage.getItemSync(WORKOUT_LAYOUT_KEY)).toBe('list');
  });

  it('switching mid-workout keeps the session: the ticked set stays, only the layout changes', async () => {
    setWorkoutLayout('list');
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await act(async () => setWorkoutLayout('swipe'));
    expect(screen.getByTestId('gym-swipe')).toBeTruthy();
    expect(openSlots()).toEqual(['leg-press']);
    expect(loadDraft()!.exercises['leg-press'].sets[0].done).toBe(true);
    await act(async () => setWorkoutLayout('list'));
    expect(screen.getByTestId('gym-column')).toBeTruthy();
    expect(loadDraft()!.exercises['leg-press'].sets[0].done).toBe(true);
  });
});

describe('Swipe on the cover', () => {
  beforeEach(() => setWorkoutLayout('swipe'));

  it("one lift a page: the strip (6 lifts, then Wrap up) says where you are, and only that lift's card shows", async () => {
    await openDay();
    expect(openSlots()).toEqual(['leg-press']);
    expect(position()).toHaveTextContent(fmt('swipe.position', { i: 1, n: 6 }), { exact: true });
    expect(position().props.accessibilityLabel).toBe('Leg press, lift 1 of 6');
    expect(segments()).toHaveLength(7);
    expect(segments()[1].props.accessibilityLabel).toBe('Lift 2 of 6, Chest press, not started');
    expect(segments()[6].props.accessibilityLabel).toBe(copy['swipe.segment.wrap.a11y']);
    expect(segments()[0].props.accessibilityState).toEqual({ selected: true });
    // The warm-up sits on the first page; no list rows, no Up next line
    expect(screen.getByTestId('warmup-card')).toBeTruthy();
    expect(screen.queryByTestId(/^machine-row-/)).toBeNull();
    expect(screen.queryByTestId('up-next')).toBeNull();
  });

  it('› and ‹ move a page, each a button naming where it goes; the new place takes the focus', async () => {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
    await openDay();
    expect(screen.queryByTestId('swipe-prev')).toBeNull();
    expect(screen.getByTestId('swipe-next').props.accessibilityLabel).toBe('Next: Chest press');
    // A long name wraps at large text, never clipped to "Seated leg cu.." (QA 2 on #818)
    expect(screen.getByTestId('swipe-next-name').props.numberOfLines).toBeUndefined();
    await fireEvent.press(screen.getByTestId('swipe-next'));
    expect(openSlots()).toEqual(['chest-press']);
    expect(position().props.accessibilityLabel).toBe('Chest press, lift 2 of 6');
    await act(async () => jest.advanceTimersByTime(200));
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    expect(screen.getByTestId('swipe-prev').props.accessibilityLabel).toBe('Previous: Leg press');
    await fireEvent.press(screen.getByTestId('swipe-prev'));
    expect(openSlots()).toEqual(['leg-press']);
  });

  it('the page takes swipes (its pan handlers), and a swipe means 24 dp sideways, twice as wide as tall; 60 dp turns it', async () => {
    await openDay();
    expect(screen.getByTestId('gym-day-list').parent!.props.onMoveShouldSetResponder).toBeDefined();
    expect(isSwipe(-30, 10)).toBe(true);
    expect(isSwipe(30, 20)).toBe(false);
    expect(isSwipe(-20, 0)).toBe(false);
    expect(swipeStep(-60)).toBe(1);
    expect(swipeStep(60)).toBe(-1);
    expect(swipeStep(-59)).toBe(0);
    expect(SWIPE_DX).toBe(60);
  });

  it('a segment is a button that jumps to its lift', async () => {
    await openDay();
    await fireEvent.press(segments()[3]);
    expect(openSlots()).toEqual(['lat-pulldown']);
    expect(segments()[3].props.accessibilityState).toEqual({ selected: true });
  });

  it("a done lift's page stays put through and after its rest; Next goes to the next lift with a set left", async () => {
    await openDay();
    await tickAll('leg-press');
    expect(screen.getByTestId('rest-dock')).toBeTruthy();
    // The rest ends (Skip): the list would move on; the page stays
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(screen.queryByTestId('rest-dock')).toBeNull();
    expect(openSlots()).toEqual(['leg-press']);
    expect(segments()[0].props.accessibilityLabel).toBe('Lift 1 of 6, Leg press, done');
    expect(screen.getByTestId('swipe-stays')).toHaveTextContent(copy['swipe.stays'], { exact: true });
    // You can still add a set there
    expect(screen.getByTestId(/^add-set-leg-press/)).toBeTruthy();
    expect(screen.getByTestId('swipe-next-lift').props.accessibilityLabel).toBe('Next: Chest press');
    await fireEvent.press(screen.getByTestId('swipe-next-lift'));
    expect(openSlots()).toEqual(['chest-press']);
  });

  it('segments show done, partly done and skipped; Next skips the lifts already done', async () => {
    await withDraft((d) => ({
      ...d,
      // Plan week 2: two working sets a lift are required
      sequenceNo: 4,
      exercises: {
        ...d.exercises,
        'chest-press': { ...d.exercises['chest-press'], sets: d.exercises['chest-press'].sets.map((s) => ({ ...s, done: true, doneAt: T })) },
        'seated-row': { ...d.exercises['seated-row'], skippedForSession: true },
        // Two working sets on lat pulldown, the first done
        'lat-pulldown': {
          ...d.exercises['lat-pulldown'],
          sets: [...d.exercises['lat-pulldown'].sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T })), { setIndex: 2, warmup: false, reps: 12, done: false }],
        },
      },
    }));
    await openDay();
    expect(segments()[1].props.accessibilityLabel).toBe('Lift 2 of 6, Chest press, done');
    expect(segments()[2].props.accessibilityLabel).toBe('Lift 3 of 6, Seated row, skipped');
    expect(screen.getByTestId('swipe-skipped', hidden)).toHaveTextContent(fmt('swipe.skipped', { k: 1 }), { exact: true });
    expect(screen.getByTestId('swipe-seg-state-skipped', hidden)).toBeTruthy();
    expect(segments()[3].props.accessibilityLabel).toBe('Lift 4 of 6, Lat pulldown, partly done');
    // By fill, and the one you're on by its ring (leg press)
    const states = screen.getAllByTestId(/^swipe-seg-state-/, hidden).map((el) => String(el.props.testID).replace('swipe-seg-state-', ''));
    expect(states).toEqual(['todo-on', 'done', 'skipped', 'partly', 'todo', 'todo', 'wrap']);
    // Chest press's page: done, so Next names the next lift with a set left after it
    await fireEvent.press(segments()[1]);
    expect(screen.getByTestId('swipe-next-lift').props.accessibilityLabel).toBe('Next: Lat pulldown');
  });

  it("an added lift gets its own page after the plan's; done, it stays put through its rest, and Next goes to Wrap up", async () => {
    await withDraft((d) =>
      addLift(
        {
          ...d,
          exercises: Object.fromEntries(
            Object.entries(d.exercises).map(([slot, x]) => [slot, { ...x, sets: x.sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T })) }]),
          ) as GymDraft['exercises'],
        },
        'barbell-deadlift',
      ),
    );
    await openDay();
    expect(segments()).toHaveLength(8);
    expect(position().props.accessibilityLabel).toMatch(/, lift 7 of 7$/);
    expect(screen.getByTestId('name-barbell-deadlift')).toBeTruthy();
    for (const t of screen.getAllByTestId(/^toggle-barbell-deadlift-\d+$/)) await fireEvent.press(t);
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    // Its card stays open (the list would close it once done)
    expect(screen.getAllByTestId(/^toggle-barbell-deadlift-\d+$/).length).toBeGreaterThan(0);
    expect(segments()[6].props.accessibilityLabel).toMatch(/^Lift 7 of 7, .*, done$/);
    expect(screen.getByTestId('swipe-next-lift').props.accessibilityLabel).toBe(`Next: ${copy['swipe.wrap']}`);
  });

  it('Do later moves the page to the end and shows the next lift', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    await fireEvent.press(screen.getByTestId('more-later-leg-press'));
    expect(openSlots()).toEqual(['chest-press']);
    expect(position().props.accessibilityLabel).toBe('Chest press, lift 1 of 6');
    expect(segments()[5].props.accessibilityLabel).toBe('Lift 6 of 6, Leg press, not started');
  });

  it('Wrap up: every lift with its sets, a tap goes back; Add a lift, the finisher, End workout', async () => {
    await openDay();
    await tickAll('leg-press');
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    await fireEvent.press(segments()[6]);
    expect(openSlots()).toEqual([]);
    expect(position()).toHaveTextContent(copy['swipe.wrap'], { exact: true });
    expect(screen.getByTestId('swipe-wrap-stats')).toHaveTextContent('1 set done · 5 sets left', { exact: true });
    const rows = screen.getAllByTestId(/^swipe-wrap-\d+$/);
    expect(rows).toHaveLength(6);
    expect(within(rows[0]).getByText('1 of 1')).toBeTruthy();
    expect(rows[1].props.accessibilityLabel).toBe('Chest press, 0 of 1. Go back to it');
    expect(screen.getByTestId('finisher-card')).toBeTruthy();
    expect(screen.getByTestId('finish-save')).toBeTruthy();
    expect(screen.queryByTestId('swipe-next')).toBeNull();
    await fireEvent.press(rows[1]);
    expect(openSlots()).toEqual(['chest-press']);
  });

  it('the inner screen keeps its two panes', async () => {
    setDims(INNER);
    await openDay();
    expect(screen.getByTestId('gym-panes')).toBeTruthy();
    expect(screen.queryByTestId('gym-swipe')).toBeNull();
  });

  it('supersets: a working set of a paired lift moves the page to its partner (a tap, #956)', async () => {
    useAppConfig.setState({ supersets: true });
    await withDraft((d) => ({ ...d, groups: [{ lifts: ['leg-press', 'chest-press'], restBetweenSec: 0, restAfterSec: 90 }] }));
    await openDay();
    expect(openSlots()).toEqual(['leg-press']);
    const first = loadDraft()!.exercises['leg-press'].sets.findIndex((x) => !x.warmup);
    // Warm-ups stay on their own lift's page
    for (let i = 0; i < first; i++) await fireEvent.press(screen.getByTestId(`toggle-leg-press-${i}`));
    expect(openSlots()).toEqual(['leg-press']);
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${first}`));
    expect(openSlots()).toEqual(['chest-press']);
    expect(screen.getByTestId('paired-chest-press')).toHaveTextContent('Paired with Leg press', { exact: true });
    useAppConfig.setState({ ...NO_FLAGS });
  });
});
