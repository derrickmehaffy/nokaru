/**
 * The first open of a session's gym day at large text (PM ruling on #564): at 2.0 the card's head,
 * lines and weight row put the active set below the fold, so once the open card and its rows are
 * laid out the list scrolls the active set (and Set 1 under a warm-up row) into view, and the screen
 * reader's focus goes to that set's tick. Once per session; never at normal text; never once a
 * finger has touched the list; a jump, not an animation, under reduced motion.
 */
import { AccessibilityInfo, ScrollView } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { DRAFT_KEY, loadDraft } from '../draft';
import { GymDayScreen, resetFirstRevealForTests } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';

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

// The preset's ScrollView mock: one scrollTo on its prototype, shared by every list.
const scrollTo = (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;

let db: Db;
let focus: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 2 });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(SETUP_SEEN_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  resetFirstRevealForTests();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  scrollTo.mockClear();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
});

async function openDay() {
  const m = mockDims.value;
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 48 } };
  const view = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  // The reduced-motion answer arrives before anything is laid out
  await act(async () => undefined);
  return view;
}
const layout = async (testID: string, y: number, height: number) =>
  fireEvent(screen.getByTestId(testID), 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
/** The list shows 0–700; leg press's card at 400, its warm-up row at 600–700 and Set 1 at 710–810 in it. */
async function layOut() {
  await layout('gym-day-list', 0, 700);
  await layout('machine-leg-press', 400, 900);
  await layout('set-leg-press-0', 600, 100);
  await layout('set-leg-press-1', 710, 100);
}
const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });
/** The warm-up and Set 1 (card 1000–1210) must end 8 dp above the list's bottom (692): 518. */
const REVEAL = 1210 - (700 - 8);

describe('at 2.0, the first open', () => {
  it('scrolls the active set (the warm-up, with Set 1 under it) into view, once the rows are laid out', async () => {
    await openDay();
    await layout('gym-day-list', 0, 700);
    await layout('machine-leg-press', 400, 900);
    await layout('set-leg-press-0', 600, 100);
    // Not yet: Set 1's row isn't laid out
    expect(scrollTo).not.toHaveBeenCalled();
    await layout('set-leg-press-1', 710, 100);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: REVEAL, animated: true });
  });

  it("the screen reader's focus goes to the active set's tick, not the header", async () => {
    await openDay();
    focus.mockClear();
    await layOut();
    await advance(150);
    expect(focus).toHaveBeenCalledTimes(1);
    const [target, kind] = focus.mock.calls[0];
    expect(kind).toBe('focus');
    expect((target as unknown as { props: { testID?: string } }).props.testID).toBe('toggle-leg-press-0');
  });

  it('once only: a later layout, a remount (back from Move, a fold) or a second open of the session never scrolls again', async () => {
    const view = await openDay();
    await layOut();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    await layout('machine-leg-press', 400, 980);
    await layout('set-leg-press-1', 710, 120);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    await view.unmount();
    focus.mockClear();
    await openDay();
    await layOut();
    await advance(150);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(focus).not.toHaveBeenCalled();
  });

  it('not after the user has touched or scrolled the list', async () => {
    await openDay();
    await layout('gym-day-list', 0, 700);
    await fireEvent(screen.getByTestId('gym-day-list'), 'scrollBeginDrag');
    await fireEvent(screen.getByTestId('gym-day-list'), 'scrollEndDrag');
    await layout('machine-leg-press', 400, 900);
    await layout('set-leg-press-0', 600, 100);
    await layout('set-leg-press-1', 710, 100);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('a jump, not an animation, under reduced motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await openDay();
    await layOut();
    expect(scrollTo).toHaveBeenCalledWith({ y: REVEAL, animated: false });
  });

  it('nothing when the active set already shows', async () => {
    await openDay();
    await layout('gym-day-list', 0, 700);
    await layout('machine-leg-press', 100, 900);
    await layout('set-leg-press-0', 200, 100);
    await layout('set-leg-press-1', 310, 100);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('a resume with warm-ups done (QA 1 on #564: the warm-ups row is laid out under its first index)', () => {
  /** At 1.0, with no rows laid out (so no reveal is used up): a ramp (two warm-ups, then Set 1 at index 2), `n` warm-ups ticked, then left. */
  async function rampWith(n: number) {
    setDims({ ...COVER, fontScale: 1 });
    const view = await openDay();
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '100');
    for (let i = 0; i < n; i++) {
      await fireEvent.press(screen.getByTestId(`toggle-leg-press-${i}`));
      await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    }
    expect(loadDraft()!.exercises['leg-press'].sets.map((x) => x.done)).toEqual([...[0, 1].map((i) => i < n), false]);
    await view.unmount();
    scrollTo.mockClear();
    focus.mockClear();
    setDims({ ...COVER, fontScale: 2 });
  }
  /** The warm-ups row (index 0) at 600–700 and Set 1 (index 2) at 710–810, in the card at 400. */
  async function layOutRamp() {
    await layout('gym-day-list', 0, 700);
    await layout('machine-leg-press', 400, 900);
    await layout('set-leg-press-0', 600, 100);
    await layout('set-leg-press-2', 710, 100);
  }
  const target = () => (focus.mock.calls[0][0] as unknown as { props: { testID?: string } }).props.testID;

  it('warm-up 1 done, warm-up 2 active: the warm-ups row and Set 1 come up, and warm-up 2 takes the focus', async () => {
    await rampWith(1);
    await openDay();
    await layOutRamp();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: REVEAL, animated: true });
    await advance(150);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(target()).toBe('toggle-leg-press-1');
  });

  it('both warm-ups done, Set 1 active: Set 1 comes up and takes the focus', async () => {
    await rampWith(2);
    await openDay();
    await layOutRamp();
    // Set 1 (card 1110–1210) must end by 692
    expect(scrollTo).toHaveBeenCalledWith({ y: 1210 - 692, animated: true });
    await advance(150);
    expect(target()).toBe('toggle-leg-press-2');
  });

  it('a resume mid-rest (warm-up 1 just ticked): Set 1 comes up clear of the rest bar, once the bar is laid out', async () => {
    setDims({ ...COVER, fontScale: 1 });
    const view = await openDay();
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '100');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(loadDraft()!.rest).not.toBeNull();
    await view.unmount();
    scrollTo.mockClear();
    setDims({ ...COVER, fontScale: 2 });
    await openDay();
    await layOutRamp();
    // Not before the bar's height is known
    expect(scrollTo).not.toHaveBeenCalled();
    await layout('rest-dock', 0, 200);
    // The warm-ups row and Set 1 (1000–1210) must end 8 dp above the bar (700 − 200 − 8 = 492)
    expect(scrollTo).toHaveBeenCalledWith({ y: 1210 - 492, animated: true });
  });

  it("rows not laid out in time don't use up the session's one reveal: the next open still does it", async () => {
    await rampWith(1);
    const view = await openDay();
    await layout('gym-day-list', 0, 700);
    await layout('machine-leg-press', 400, 900);
    await advance(2500);
    await layout('set-leg-press-0', 600, 100);
    expect(scrollTo).not.toHaveBeenCalled();
    await view.unmount();
    await openDay();
    await layOutRamp();
    expect(scrollTo).toHaveBeenCalledWith({ y: REVEAL, animated: true });
  });

  it('a touch on the list does use it up: no reveal on the next open either', async () => {
    await rampWith(1);
    const view = await openDay();
    await layout('gym-day-list', 0, 700);
    await fireEvent(screen.getByTestId('gym-day-list'), 'touchStart');
    await fireEvent(screen.getByTestId('gym-day-list'), 'touchEnd');
    await view.unmount();
    await openDay();
    await layOutRamp();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('at 1.0, the first open (P11: the same reveal at every text size)', () => {
  beforeEach(() => setDims({ ...COVER, fontScale: 1 }));

  it('scrolls only as far as the fold: the warm-up and Set 1 end 8 dp above it, and what is above them stays', async () => {
    await openDay();
    focus.mockClear();
    // A first-visit card (or the recovery line above it) pushes the rows down: the warm-up at 1000,
    // Set 1 ending at 1210, so 518 dp of scroll clears the fold
    await layOut();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: REVEAL, animated: true });
    // Not snapped to the top: the warm-up's top (1000) lands at 482 in the 700 dp window, not 0
    expect(1000 - REVEAL).toBeGreaterThan(400);
    await advance(150);
    expect((focus.mock.calls[0][0] as unknown as { props: { testID?: string } }).props.testID).toBe('toggle-leg-press-0');
  });

  it('nothing moves when the active set already shows (the common case at 1.0)', async () => {
    await openDay();
    await layout('gym-day-list', 0, 700);
    await layout('machine-leg-press', 100, 900);
    await layout('set-leg-press-0', 200, 100);
    await layout('set-leg-press-1', 310, 100);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('once only at 1.0 too: a remount never scrolls again', async () => {
    const view = await openDay();
    await layOut();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    await view.unmount();
    scrollTo.mockClear();
    await openDay();
    await layOut();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
