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
import { DRAFT_KEY } from '../draft';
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

it('at 1.0 nothing changes: no scroll and no focus at first open', async () => {
  setDims({ ...COVER, fontScale: 1 });
  await openDay();
  focus.mockClear();
  await layOut();
  await advance(150);
  expect(scrollTo).not.toHaveBeenCalled();
  expect(focus).not.toHaveBeenCalled();
});
