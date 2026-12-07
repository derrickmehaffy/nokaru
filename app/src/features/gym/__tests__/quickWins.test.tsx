/**
 * Task QW: gym quick wins for the cover screen.
 *  1. The finished lifts fold into one row above the open card ("3 done · Leg press, …"). A tap
 *     shows them, each its own row (re-openable as before); a second tap folds them. Only fully
 *     done lifts fold: a partly done, moved (later) or not-started lift keeps its row, and a skipped
 *     or not-possible lift keeps its own dimmed row where it was. The cover only.
 *  2. After Busy, ⋯ › Do later and Start now, the newly current card's top is brought into view
 *     (below the sticky header, above the rest bar), and the screen reader's focus goes to its title.
 *  3. Nothing jumps when a lift finishes, and a fresh session has nothing above the open card but the
 *     strip and the warm-up (Set 1 isn't pushed down).
 *
 * Jest has no layout engine: positions are checked through what decides them (restDock.test.tsx's
 * placement style), layouts are fired by hand, and scrollTo is the preset's mock (nextSetInView).
 */
import { AccessibilityInfo, PixelRatio, ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ICON_FAMILY } from '@/ui/Icon';
import { copy, fmt } from '../copy';
import { DRAFT_KEY, loadDraft, saveDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { cardTopTarget } from '../reveal';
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
const INNER = { width: 752, height: 835 };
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

const hidden = { includeHiddenElements: true } as const;

/** Ticks every set of the open `slot`, then skips the rest (the list advances). */
async function finish(slot: string) {
  for (const t of screen.getAllByTestId(new RegExp(`^toggle-${slot}-\\d+$`))) await fireEvent.press(t);
  await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
}

/** Which exercises are open (they render the weight row). */
const openSlots = () => screen.queryAllByTestId(/^weight-row-/).map((el) => String(el.props.testID).replace('weight-row-', ''));

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const listContent = () => (screen.getByTestId('gym-day-list').children as El[])[0];
/** The list's direct children, by testID (the cover's order on screen). */
const listIds = () => (listContent().children as El[]).filter((c) => typeof c === 'object').map((c) => String(c.props.testID));

const LAYOUT_KEYS = /^(position|top|bottom|left|right|inset|margin|padding|gap|rowGap|columnGap|flex|width|height|min|max|border.*Width|alignItems|alignSelf|alignContent|justifyContent|display|aspectRatio)/;
const layoutStyle = (el: El) => Object.fromEntries(Object.entries(flat(el)).filter(([k]) => LAYOUT_KEYS.test(k)));
const isAbsolute = (el: El) => flat(el).position === 'absolute';
const kind = (el: El) => (typeof el.type === 'string' ? el.type : 'composite');
const textOf = (el: El): string =>
  String(flat(el).fontFamily ?? '').startsWith(ICON_FAMILY) || el.props.numberOfLines === 1
    ? ''
    : ((el.children ?? []) as (El | string)[]).map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
/**
 * What decides where `testID` sits (restDock.test.tsx): each ancestor's layout style and every
 * in-flow element before it on the way up, with its words unless they're one line. `as` names the
 * target, so an old card and the new one in its place compare equal.
 */
function placement(testID: string) {
  const top = screen.getByTestId('gym-day');
  const levels: unknown[] = [];
  let el: El = screen.getByTestId(testID, hidden);
  let first = true;
  while (el !== top && el.parent) {
    const parent = el.parent as El;
    const siblings = (parent.children as (El | string)[]).filter((c): c is El => typeof c === 'object');
    const before = siblings.slice(0, siblings.indexOf(el)).filter((s) => !isAbsolute(s));
    levels.push({
      at: first ? 'target' : `${kind(el)}#${String(el.props.testID ?? '')}`,
      style: layoutStyle(el),
      before: before.map((s) => ({ kind: kind(s), id: s.props.testID, style: layoutStyle(s), text: textOf(s) })),
    });
    first = false;
    el = parent;
  }
  return levels;
}

describe('1. the finished lifts fold into one row (cover)', () => {
  it('a fresh session has no fold row: the open card follows the strip and the warm-up (Set 1 not pushed down)', async () => {
    await openDay();
    expect(screen.queryByTestId('fold-done')).toBeNull();
    const ids = listIds();
    expect(ids.slice(0, ids.indexOf('machine-leg-press'))).toEqual(['gym-strip', 'warmup-card']);
  });

  it('two lifts done: one row above the open card, "2 done · Leg press, Chest press", spoken as one label', async () => {
    await openDay();
    await finish('leg-press');
    // One lift done: the row is already there, in the finished lift's place.
    expect(listIds().slice(0, 4)).toEqual(['gym-strip', 'warmup-card', 'fold-done', 'machine-chest-press']);
    expect(screen.getByTestId('fold-done-text')).toHaveTextContent(fmt('lift.fold', { n: 1, names: 'Leg press' }), { exact: true });
    await finish('chest-press');
    expect(openSlots()).toEqual(['seated-row']);
    const fold = screen.getByTestId('fold-done');
    expect(listIds().slice(0, 4)).toEqual(['gym-strip', 'warmup-card', 'fold-done', 'machine-seated-row']);
    expect(screen.getByTestId('fold-done-text')).toHaveTextContent('2 done · Leg press, Chest press', { exact: true });
    // The finished lifts' own rows are folded away.
    expect(screen.queryByTestId('row-leg-press')).toBeNull();
    expect(screen.queryByTestId('row-chest-press')).toBeNull();
    // One stop for the screen reader, with the count, the names and what a tap does.
    expect(fold.props.accessibilityRole).toBe('button');
    expect(fold.props.accessibilityLabel).toBe('2 lifts done: Leg press, Chest press. Show them');
    expect(fold.props.accessibilityState).toMatchObject({ expanded: false });
    // Done is said by a filled check and the words, never colour alone. As tall as an exercise row.
    expect(within(fold).getByText('check_circle', hidden)).toBeOnTheScreen();
    expect(flat(fold).minHeight).toBe(64);
    expect(flat(screen.getByTestId('row-lat-pulldown')).minHeight).toBe(64);
    // One line at normal text (cut with an ellipsis); it wraps at words at large text.
    expect(screen.getByTestId('fold-done-text').props.numberOfLines).toBe(1);
    // No unit in what it says.
    expect(fold.props.accessibilityLabel).not.toMatch(/\b(lb|kg)\b/);
  });

  it('one lift: "1 lift done: Leg press. Show them"', async () => {
    await openDay();
    await finish('leg-press');
    expect(screen.getByTestId('fold-done').props.accessibilityLabel).toBe('1 lift done: Leg press. Show them');
  });

  it('a tap shows them, each its own row, re-openable as before; a second tap folds them again', async () => {
    await openDay();
    await finish('leg-press');
    await finish('chest-press');
    await fireEvent.press(screen.getByTestId('fold-done'));
    const fold = screen.getByTestId('fold-done');
    expect(fold.props.accessibilityState).toMatchObject({ expanded: true });
    expect(fold.props.accessibilityLabel).toBe('2 lifts done: Leg press, Chest press. Hide them');
    expect(within(fold).getByText('expand_less', hidden)).toBeOnTheScreen();
    // The rows follow the fold row, in the day's order, then the open card.
    expect(listIds().slice(2, 6)).toEqual(['fold-done', 'machine-leg-press', 'machine-chest-press', 'machine-seated-row']);
    expect(screen.getByTestId('row-leg-press').props.accessibilityLabel).toMatch(/^Leg press, 1 of 1/);
    // Re-opened for its optional set: it opens as a card in its place; current stays seated row.
    await fireEvent.press(screen.getByTestId('row-leg-press'));
    expect(openSlots()).toEqual(['leg-press']);
    expect(loadDraft()!.startNow).toBeUndefined();
    expect(screen.getByTestId('fold-done-text')).toHaveTextContent('1 done · Chest press', { exact: true });
    // Folded again: the rows go; the open card stays.
    await fireEvent.press(screen.getByTestId('fold-done'));
    expect(screen.getByTestId('fold-done').props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.queryByTestId('row-chest-press')).toBeNull();
    expect(openSlots()).toEqual(['leg-press']);
  });

  it('only fully done lifts fold: a partly done, a moved (later) and a skipped lift keep their own rows', async () => {
    const view = await openDay();
    await act(async () => view.unmount());
    const d = loadDraft()!;
    const all = (slot: keyof typeof d.exercises) => ({ ...d.exercises[slot], sets: d.exercises[slot].sets.map((s) => ({ ...s, done: true })) });
    // Leg press done; chest press part done (the warm-up only); lat pulldown skipped for the
    // session; seated leg curl done; shoulder press moved later (and not started).
    saveDraft({
      ...d,
      order: ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press'],
      exercises: {
        ...d.exercises,
        'leg-press': all('leg-press'),
        'chest-press': { ...d.exercises['chest-press'], sets: d.exercises['chest-press'].sets.map((s) => ({ ...s, done: s.warmup })) },
        'lat-pulldown': { ...d.exercises['lat-pulldown'], skippedForSession: true },
        'seated-leg-curl': all('seated-leg-curl'),
      },
    });
    await openDay();
    // Chest press still has its working set to do, so it's the open card; the fold sits above it.
    expect(openSlots()).toEqual(['chest-press']);
    expect(screen.getByTestId('fold-done-text')).toHaveTextContent('2 done · Leg press, Seated leg curl', { exact: true });
    const ids = listIds();
    expect(ids.indexOf('fold-done')).toBe(ids.indexOf('machine-chest-press') - 1);
    // Not folded: the next lift, the skipped one (its own dimmed row, where it was), the rest.
    expect(screen.getByTestId('row-seated-row')).toBeOnTheScreen();
    expect(screen.getByTestId('skipped-lat-pulldown')).toBeOnTheScreen();
    expect(screen.getByTestId('row-shoulder-press')).toBeOnTheScreen();
    // Busy on chest press: it moves later, part done, and keeps its own row (not folded).
    await fireEvent.press(screen.getByTestId('busy-later-chest-press'));
    expect(screen.getByTestId('row-chest-press')).toBeOnTheScreen();
    expect(screen.getByTestId('fold-done-text')).toHaveTextContent('2 done · Leg press, Seated leg curl', { exact: true });
  });

  it('a finished lift with only its optional set left folds once another card is open', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    // The card stays on leg press while its added set is left (as before); moving on folds it.
    expect(openSlots()).toEqual(['leg-press']);
    expect(screen.queryByTestId('fold-done')).toBeNull();
    await fireEvent.press(screen.getByTestId('row-chest-press'));
    expect(openSlots()).toEqual(['chest-press']);
    expect(screen.getByTestId('fold-done-text')).toHaveTextContent('1 done · Leg press', { exact: true });
  });

  it.each([
    ['inner 752', INNER, 1],
    ['cover 360 at 200%', COVER, 2],
  ] as const)('%s: the inner two panes keep every row; at large text the fold row wraps at words', async (_n, size, fs) => {
    setDims({ ...size, fontScale: fs });
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(fs);
    await openDay();
    await finish('leg-press');
    if (size.width >= 600) {
      expect(screen.queryByTestId('fold-done')).toBeNull();
      expect(screen.getByTestId('row-leg-press')).toBeOnTheScreen();
    } else {
      expect(screen.getByTestId('fold-done-text').props.numberOfLines).toBeUndefined();
    }
  });
});

describe('3. nothing jumps when a lift finishes (cover)', () => {
  it('ticking the last set moves nothing; when the rest ends, the next card takes the old card\'s place under the same fold row', async () => {
    await openDay();
    await finish('leg-press');
    await finish('chest-press');
    const fold = placement('fold-done');
    const card = placement('machine-seated-row');
    // The last set of seated row: a rest starts, the card stays open, nothing moves.
    for (const t of screen.getAllByTestId(/^toggle-seated-row-\d+$/)) await fireEvent.press(t);
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    expect(placement('fold-done')).toEqual(fold);
    // The rest runs out: seated row joins the fold (its words are one line, so its height doesn't
    // change), and lat pulldown's card opens exactly where seated row's was.
    await act(async () => {
      jest.advanceTimersByTime(91_000);
    });
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(openSlots()).toEqual(['lat-pulldown']);
    expect(screen.getByTestId('fold-done-text')).toHaveTextContent('3 done · Leg press, Chest press, Seated row', { exact: true });
    expect(placement('fold-done')).toEqual(fold);
    expect(placement('machine-lat-pulldown')).toEqual(card);
    // The list keeps holding what's on screen (#158).
    expect(screen.getByTestId('gym-day-list').props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    expect(screen.getByTestId('fold-done').parent).toBe(listContent());
  });

  it('the first lift finishing: the fold row takes the finished row\'s place, as tall, one line', async () => {
    await openDay();
    await finish('leg-press');
    // Same box as an exercise row: min height, padding, radius.
    await fireEvent.press(screen.getByTestId('fold-done'));
    const fold = screen.getByTestId('fold-done');
    const legRow = screen.getByTestId('row-leg-press');
    for (const k of ['minHeight', 'paddingVertical', 'paddingLeft', 'paddingRight', 'gap', 'flexDirection', 'alignItems']) {
      expect([k, flat(fold)[k]]).toEqual([k, flat(legRow)[k]]);
    }
  });
});

describe('2. after Busy, Do later and Start now the new card\'s top comes into view', () => {
  const layout = async (testID: string, y: number, height: number) =>
    fireEvent(screen.getByTestId(testID), 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
  /** The list's window is 700 tall at `offset`. */
  async function place(offset: number) {
    await layout('gym-day-list', 0, 700);
    await fireEvent.scroll(screen.getByTestId('gym-day-list'), { nativeEvent: { contentOffset: { x: 0, y: offset } } });
  }

  it('cardTopTarget: null while the head shows between the window top and the cover; else the top, 8 under the window top', () => {
    const view = { offset: 400, height: 700, cover: 60 };
    expect(cardTopTarget(400, view, 64, 8)).toBeNull();
    expect(cardTopTarget(976, view, 64, 8)).toBeNull();
    expect(cardTopTarget(977, view, 64, 8)).toBe(969);
    expect(cardTopTarget(399, view, 64, 8)).toBe(391);
    expect(cardTopTarget(4, view, 64, 8)).toBe(0);
  });

  it('Busy, do later: the card that opens is scrolled to its top when it opens above the window', async () => {
    await openDay();
    await finish('leg-press');
    await place(900);
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId('busy-later-chest-press'));
    expect(openSlots()).toEqual(['seated-row']);
    // Nothing until the new card is laid out.
    expect(scrollTo).not.toHaveBeenCalled();
    await layout('machine-seated-row', 300, 600);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 292, animated: true });
    // A later layout of the same card (a set added) never scrolls again.
    await layout('machine-seated-row', 300, 680);
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('⋯ › Do later: the same; and the card below the window, above the rest bar, comes up', async () => {
    await openDay();
    await place(0);
    // Resting: the one-row bar covers the bottom 80 of the window.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await layout('rest-dock', 0, 80);
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    await fireEvent.press(screen.getByTestId('more-later-leg-press'));
    expect(openSlots()).toEqual(['chest-press']);
    // Its top at 600: the head (64) would end at 664, under the bar (620 and down).
    await layout('machine-chest-press', 600, 500);
    expect(scrollTo).toHaveBeenCalledWith({ y: 592, animated: true });
  });

  it('no scroll when the new card\'s top already shows, or with a finger on the list, or after the request expires', async () => {
    await openDay();
    await place(0);
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId('busy-later-leg-press'));
    await layout('machine-chest-press', 200, 500);
    expect(scrollTo).not.toHaveBeenCalled();

    // A finger down when it lays out: nothing.
    await fireEvent(screen.getByTestId('gym-day-list'), 'touchStart');
    await fireEvent.press(screen.getByTestId('busy-later-chest-press'));
    await layout('machine-seated-row', 900, 500);
    expect(scrollTo).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId('gym-day-list'), 'touchEnd');

    // Laid out more than a second later: dropped.
    await fireEvent.press(screen.getByTestId('busy-later-seated-row'));
    await act(async () => {
      jest.advanceTimersByTime(1_500);
    });
    await layout('machine-lat-pulldown', 1200, 500);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('Start now: the started card comes into view too', async () => {
    await openDay();
    await place(0);
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId('row-shoulder-press'));
    expect(openSlots()).toEqual(['shoulder-press']);
    await layout('machine-shoulder-press', 760, 500);
    expect(scrollTo).toHaveBeenCalledWith({ y: 752, animated: true });
  });

  const focusedId = (call: unknown[]) => (call[0] as { props: { testID?: string } }).props.testID;

  it('the screen reader\'s focus goes to the new card\'s title after Busy (100 ms), and after ⋯ › Do later once the menu has handed it back', async () => {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
    await openDay();
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    focus.mockClear();
    await fireEvent.press(screen.getByTestId('busy-later-leg-press'));
    await act(async () => {
      jest.advanceTimersByTime(150);
    });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus.mock.calls[0][1]).toBe('focus');
    expect(focusedId(focus.mock.calls[0])).toBe('name-chest-press');
    expect(screen.getByTestId('name-chest-press').props.accessibilityLabel).toBe(fmt('lift.card.current.a11y', { machine: 'Chest press' }));

    await fireEvent.press(screen.getByTestId('more-chest-press'));
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    focus.mockClear();
    await fireEvent.press(screen.getByTestId('more-later-chest-press'));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    // The last focus is the new card's title (after the menu's own return to ⋯).
    expect(focus.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(focusedId(focus.mock.calls.at(-1)!)).toBe('name-seated-row');
  });
});

describe('copy', () => {
  it('the new keys', () => {
    expect(copy['lift.fold']).toBe('{n} done · {names}');
    expect(copy['lift.fold.a11y.show']).toBe('{n} {liftWord} done: {names}. Show them');
    expect(copy['lift.fold.a11y.hide']).toBe('{n} {liftWord} done: {names}. Hide them');
  });
});
