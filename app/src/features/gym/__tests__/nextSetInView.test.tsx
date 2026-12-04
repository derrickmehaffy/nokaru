/**
 * Task GD5: the next set and the weight field stay in view.
 *  1. When a rest starts and the next set's row would sit under the docked rest bar, the list
 *     scrolls by exactly the overlap. When the row is clear, or a finger is on the list, nothing
 *     moves (#158: a rest never moves the list on its own).
 *  2. A low weight field is brought above the keyboard (and the dock) when the keyboard opens.
 *  3. The weight field selects its text on focus, so "25" typed over "0" is 25; a 0 left alone stays 0.
 *
 * Jest has no layout engine: the layouts are fired by hand (the list's window and offset, the
 * card's y in the list, a row's box in the card, the dock's height) and the ScrollView's scrollTo
 * is the preset's mock.
 */
import { DeviceEventEmitter, Keyboard, ScrollView } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { DRAFT_KEY, loadDraft, toSessionInput } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { nextUndoneSet, revealBy } from '../reveal';
import { SETUP_SEEN_KEY } from '../setupSeen';
import { MUSIC_BUTTONS_KEY, setMusicButtons } from '../musicButtons';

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

// The preset's ScrollView mock: one scrollTo on its prototype, shared by every list.
const scrollTo = (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 1 });
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(SETUP_SEEN_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  scrollTo.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
});

async function openDay() {
  const m = mockDims.value;
  const metrics = {
    frame: { x: 0, y: 0, width: m.width, height: m.height },
    insets: { top: 24, left: 0, right: 0, bottom: 48 },
  };
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

const layout = async (testID: string, y: number, height: number) =>
  fireEvent(screen.getByTestId(testID), 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });

describe('revealBy', () => {
  const view = { offset: 100, height: 700, cover: 200 };
  it('is the overlap with the cover, and 0 when the row is clear', () => {
    // The window shows content 100–800; its bottom 200 is covered, so rows must end by 600.
    expect(revealBy(500, 64, view)).toBe(0);
    expect(revealBy(536, 64, view)).toBe(0);
    expect(revealBy(537, 64, view)).toBe(1);
    expect(revealBy(700, 64, view)).toBe(164);
    expect(revealBy(700, 64, view, 8)).toBe(172);
  });
  it("never pushes the row's own top past the top of the window", () => {
    expect(revealBy(150, 600, view)).toBe(50);
  });
});

describe('nextUndoneSet', () => {
  const sets = (...done: boolean[]) => done.map((d) => ({ done: d }));
  it('is the first undone set after the ticked one, else before it, else none', () => {
    expect(nextUndoneSet(sets(true, false, false), 0)).toBe(1);
    expect(nextUndoneSet(sets(true, true, false), 1)).toBe(2);
    expect(nextUndoneSet(sets(false, true, true), 2)).toBe(0);
    expect(nextUndoneSet(sets(true, true), 1)).toBeNull();
  });
});

describe.each([
  ['cover 360', COVER, false],
  ['inner 752', INNER, true],
] as const)('%s: the next set comes clear of the rest bar', (_n, size, wide) => {
  beforeEach(() => setDims({ ...size, fontScale: 1 }));
  const listId = wide ? 'gym-pane-scroll' : 'gym-day-list';
  const cardId = wide ? 'pane-machine-leg-press' : 'machine-leg-press';
  const dockId = wide ? 'gym-pane-footer' : 'rest-dock';

  /** The list shows content `offset`…`offset + 700`; leg press's card is at `cardY`, set 1 at 300 in it. */
  async function place(cardY: number, offset = 100) {
    await layout(listId, 0, 700);
    await fireEvent.scroll(screen.getByTestId(listId), { nativeEvent: { contentOffset: { x: 0, y: offset } } });
    await layout(cardId, cardY, 520);
    await layout('set-leg-press-0', 236, 64);
    await layout('set-leg-press-1', 300, 64);
  }

  it('scrolls by exactly the overlap when the next set would sit under the bar', async () => {
    await openDay();
    // Set 1 at 700–764 in the list; the bar (200) covers the window from 600: 164 under it.
    await place(400);
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(scrollTo).not.toHaveBeenCalled(); // waits for the dock's layout, with the bar in it
    await layout(dockId, 0, 200);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 264, animated: true });
  });

  it('with music buttons on, the taller dock: scrolls by the larger overlap, the row inside the dock', async () => {
    setMusicButtons(true);
    try {
      await openDay();
      // Set 1 at 700–764; the bar with its music row (260) covers the window from 540: 224 under it.
      await place(400);
      await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
      expect(scrollTo).not.toHaveBeenCalled();
      const dock = screen.getByTestId(dockId);
      for (let p = screen.getByTestId('rest-music') as typeof dock | null; p !== dock; p = p!.parent as typeof dock | null) expect(p).not.toBeNull();
      await layout(dockId, 0, 260);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenCalledWith({ y: 324, animated: true });
    } finally {
      setMusicButtons(false);
      Storage.removeItemSync(MUSIC_BUTTONS_KEY);
    }
  });

  it("doesn't scroll when the next set is already clear of the bar", async () => {
    await openDay();
    await place(100); // set 1 at 400–464, above 600
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await layout(dockId, 0, 200);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("doesn't scroll while a finger is on the list, nor later when it lifts", async () => {
    await openDay();
    await place(400);
    const list = screen.getByTestId(listId);
    await fireEvent(list, 'touchStart');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await layout(dockId, 0, 200);
    expect(scrollTo).not.toHaveBeenCalled();
    // Skipped, not deferred: lifting the finger and the dock laying out again move nothing.
    await fireEvent(list, 'touchEnd');
    await layout(dockId, 0, 210);
    expect(scrollTo).not.toHaveBeenCalled();
    // A drag counts as a finger down too.
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    await fireEvent(list, 'scrollBeginDrag');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await layout(dockId, 0, 200);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('a set ticked while the bar is up uses the bar as it was laid out', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    await place(100);
    await layout('set-leg-press-2', 500, 64); // 600–664: 64 under the bar
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await layout(dockId, 0, 200);
    expect(scrollTo).not.toHaveBeenCalled(); // set 1 at 400–464 is clear
    // The bar stays up, so the dock isn't laid out again: its last height is used.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    expect(scrollTo).toHaveBeenCalledWith({ y: 164, animated: true });
  });

  it('the last working set with a warm-up left: the leftover warm-up is never brought up (QA 1, M5)', async () => {
    await openDay();
    await fireEvent(screen.getByTestId(listId), 'touchStart');
    await fireEvent(screen.getByTestId(listId), 'touchEnd');
    // The warm-up (row 0) at 636–700 would sit under the bar: the old wrap-around would scroll to it.
    await place(400);
    expect(loadDraft()!.exercises['leg-press'].sets[0].warmup).toBe(true);
    // Set 1, leg press's only working set this week, ticked with its warm-up left.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await layout(dockId, 0, 200);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("the card's last set: nothing to bring up, so nothing moves", async () => {
    await openDay();
    // A real tap on a tick reaches the list's onTouchStart first, which ends the first-open reveal
    // (armed at every text size since P11); fireEvent.press doesn't, so the touch is sent here.
    await fireEvent(screen.getByTestId(listId), 'touchStart');
    await fireEvent(screen.getByTestId(listId), 'touchEnd');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await layout(dockId, 0, 200);
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    await place(400);
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await layout(dockId, 0, 200);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe.each([
  ['cover 360', COVER, false],
  ['inner 752', INNER, true],
] as const)('%s: a low weight field comes above the keyboard', (_n, size, wide) => {
  beforeEach(() => setDims({ ...size, fontScale: 1 }));
  const listId = wide ? 'gym-pane-scroll' : 'gym-day-list';
  const cardId = wide ? 'pane-machine-leg-press' : 'machine-leg-press';
  const dockId = wide ? 'gym-pane-footer' : 'rest-dock';

  const keyboardShow = async (height: number) =>
    act(async () => {
      DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height, screenX: 0, screenY: size.height - height, width: size.width } });
    });
  async function focusWeight(weightRowY: number, cardY = 300) {
    await layout(listId, 0, 700);
    await layout(cardId, cardY, 520);
    await layout('weight-row-leg-press', weightRowY, 56);
    await fireEvent.press(screen.getByTestId('weight-tap-leg-press'));
    await fireEvent(screen.getByTestId('weight-leg-press'), 'focus');
  }

  it('is scrolled to sit above the keyboard when it opens', async () => {
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
    await openDay();
    if (wide) await layout(dockId, 0, 150); // the footer (Finish and save), under the keyboard
    // The field at 550–606. Android's keyboard height (300) leaves out the navigation bar under it
    // (48), and the list ends above the bar (the frame pads it): the keyboard leaves 0–400 of the
    // list, less 8 dp of room.
    await focusWeight(250);
    expect(scrollTo).not.toHaveBeenCalled(); // the keyboard isn't up yet
    await keyboardShow(300);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 214, animated: true });
  });

  it('above the rest bar too, when the bar is taller than the keyboard', async () => {
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await layout(dockId, 0, 350);
    scrollTo.mockClear();
    await focusWeight(250);
    await keyboardShow(300);
    // The bar (350) is taller than the keyboard (300): 606 must end by 342.
    expect(scrollTo).toHaveBeenCalledWith({ y: 264, animated: true });
  });

  it("is checked again when Android's own scroll lands after ours, only just after the keyboard opens", async () => {
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
    await openDay();
    if (wide) await layout(dockId, 0, 150);
    await focusWeight(250);
    await keyboardShow(300);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 214, animated: true });
    // Android's scroll (short of the keyboard) replaces ours: the list stops at 190.
    const list = screen.getByTestId(listId);
    await fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 190 } } });
    await act(async () => {
      jest.advanceTimersByTime(150);
    });
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 214, animated: true });
    // Where it lands, the field is clear: nothing more.
    await fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 214 } } });
    await act(async () => {
      jest.advanceTimersByTime(150);
    });
    expect(scrollTo).toHaveBeenCalledTimes(2);
    // Later, the user's own scrolling while typing is left alone.
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    await act(async () => {
      jest.advanceTimersByTime(150);
    });
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('a field already clear of the keyboard stays put; focus with the keyboard up checks at once', async () => {
    await openDay();
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
    await focusWeight(20, 200); // 220–276, clear of 392
    await keyboardShow(300);
    expect(scrollTo).not.toHaveBeenCalled();
    // Blurred, the field is lower now, and focused again with the keyboard still up.
    await fireEvent(screen.getByTestId('weight-leg-press'), 'blur');
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
    await layout(cardId, 300, 520);
    await layout('weight-row-leg-press', 250, 56);
    await fireEvent.press(screen.getByTestId('weight-tap-leg-press'));
    await fireEvent(screen.getByTestId('weight-leg-press'), 'focus');
    expect(scrollTo).toHaveBeenCalledWith({ y: 214, animated: true });
  });
});

describe('typing over the weight', () => {
  const workingWeight = () => {
    const d = loadDraft();
    if (!d) throw new Error('no draft');
    return toSessionInput(d, T).sets.find((s) => s.exerciseId === 'leg-press' && !s.warmup)?.weight;
  };

  it('selects the text on focus: "25" over "0" is 25, and a 0 left alone stays 0', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('weight-tap-leg-press'));
    const field = () => screen.getByTestId('weight-leg-press');
    expect(field().props.selectTextOnFocus).toBe(true);
    // A deliberate 0 (an assisted machine): set, left, focused again and left without typing.
    await fireEvent(field(), 'focus');
    await fireEvent.changeText(field(), '0');
    await fireEvent(field(), 'blur');
    await fireEvent.press(screen.getByTestId('weight-tap-leg-press'));
    expect(field().props.selectTextOnFocus).toBe(true);
    await fireEvent(field(), 'focus');
    await fireEvent(field(), 'blur');
    expect(field().props.value).toBe('0');
    expect(workingWeight()).toBe(0);
    // Typing with all of "0" selected replaces it.
    await fireEvent.press(screen.getByTestId('weight-tap-leg-press'));
    await fireEvent(field(), 'focus');
    await fireEvent.changeText(field(), '25');
    await fireEvent(field(), 'blur');
    expect(field().props.value).toBe('25');
    expect(workingWeight()).toBe(25);
  });
});
