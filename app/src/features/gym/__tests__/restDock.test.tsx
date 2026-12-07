/**
 * QA (data entry): starting or ending a rest never moves the list. The rest bar used to render
 * above the list, so every row jumped about 186 dp under the finger when a set was ticked, and a
 * tap meant for the next set unticked the last one. The bar is now docked at the bottom, out of
 * the list's flow, and the list keeps room for it under its last item at all times.
 *
 * Jest has no layout engine, so a row's on-screen position is checked through what decides it:
 * every ancestor's layout style and every in-flow element before it on the way up. If none of that
 * changes, the row can't move. The dock's own position (absolute, bottom 0) and the list's padding
 * (the same rested or not, so the end of the scroll doesn't move either) are checked directly. The
 * real positions were read on the emulator (task-GD4 report).
 */
import { PixelRatio, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ICON_FAMILY } from '@/ui/Icon';
import { DRAFT_KEY } from '../draft';
import { GymDayScreen, paneFooterEstimate, restDockEstimate } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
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
// A taskbar or gesture bar under the app: the dock sits above it.
const BOTTOM_INSET = 48;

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
    insets: { top: 24, left: 0, right: 0, bottom: BOTTOM_INSET },
  };
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
function descendants(el: El): El[] {
  const kids = ((el.children ?? []) as (El | string)[]).filter((c): c is El => typeof c === 'object');
  return kids.flatMap((c) => [c, ...descendants(c)]);
}
const isInside = (el: El, ancestor: El) => {
  for (let p: El | null = el; p; p = p.parent as El | null) if (p === ancestor) return true;
  return false;
};

/** The style keys that decide where something sits or how much room it takes. */
const LAYOUT_KEYS = /^(position|top|bottom|left|right|inset|margin|padding|gap|rowGap|columnGap|flex|width|height|min|max|border.*Width|alignItems|alignSelf|alignContent|justifyContent|display|aspectRatio)/;
function layoutStyle(el: El) {
  const s = flat(el);
  return Object.fromEntries(Object.entries(s).filter(([k]) => LAYOUT_KEYS.test(k)));
}
const isAbsolute = (el: El) => flat(el).position === 'absolute';
const name = (el: El) => (typeof el.type === 'string' ? el.type : 'composite');

/**
 * What decides `testID`'s position on screen, from the gym day down to it: each ancestor's layout
 * style, and every in-flow element before it at each level (its kind, testID and layout style;
 * absolutely placed ones take no room and are left out).
 */
function placement(testID: string) {
  const target = screen.getByTestId(testID, { includeHiddenElements: true });
  const top = screen.getByTestId('gym-day');
  const levels: unknown[] = [];
  let el: El = target;
  while (el !== top && el.parent) {
    const parent = el.parent as El;
    const siblings = (parent.children as (El | string)[]).filter((c): c is El => typeof c === 'object');
    const before = siblings.slice(0, siblings.indexOf(el)).filter((s) => !isAbsolute(s));
    levels.push({
      at: `${name(el)}#${String(el.props.testID ?? '')}`,
      style: layoutStyle(el),
      before: before.map((s) => ({ kind: name(s), id: s.props.testID, style: layoutStyle(s), text: textOf(s) })),
    });
    el = parent;
  }
  return levels;
}
/**
 * Words that take room (a sibling's height depends on them). Icons are left out: each is a glyph of
 * a fixed size (a check filling in, a chevron) whatever its name. So is one-line text (the header's
 * "Leg press · Set 1 of 1", task COVER): it is one line tall whatever it says. The countdown is in
 * the dock, never here.
 */
const textOf = (el: El): string =>
  String(flat(el).fontFamily ?? '').startsWith(ICON_FAMILY) || el.props.numberOfLines === 1
    ? ''
    : ((el.children ?? []) as (El | string)[]).map((c) => (typeof c === 'string' ? c : textOf(c))).join('');

/** The list's scroll content style: its padding decides where the scroll ends. */
const listContent = (wide: boolean) =>
  StyleSheet.flatten(screen.getByTestId(wide ? 'gym-pane-scroll' : 'gym-day-list').props.contentContainerStyle as never) as Record<string, unknown>;

describe.each([
  ['cover 360', COVER, false],
  ['inner 752', INNER, true],
] as const)('%s: a rest never moves the list', (_n, size, wide) => {
  beforeEach(() => setDims({ ...size, fontScale: 1 }));

  // The next set's ✓ (QA's case), the next exercise, the set ticked, and End workout (at the end of
  // the list; at 600 dp and up, of the left one).
  const watched = ['toggle-leg-press-1', 'toggle-leg-press-0', 'row-chest-press', 'finish-save', 'finisher-card'];
  // The dock: the rest dock on the cover, the pane's footer at 752 (each only while resting).
  const dockId = wide ? 'gym-pane-footer' : 'rest-dock';
  // The frame pads the bottom inset (as #534's frames): the dock and its room don't count it.
  const estimateAt = (fs: number) => (wide ? paneFooterEstimate : restDockEstimate)(fs, 0);
  /** At 752, End workout is in the left list, not the footer; the footer is pinned to the pane's bottom. */
  const expectFinishPinned = () => {
    if (!wide) return;
    expect(isInside(screen.getByTestId('finish-save'), screen.getByTestId('gym-day-list'))).toBe(true);
    const footer = screen.queryByTestId('gym-pane-footer');
    if (!footer) return;
    expect(isInside(screen.getByTestId('finish-save'), footer)).toBe(false);
    expect(flat(footer)).toMatchObject({ position: 'absolute', bottom: 0 });
  };

  it('the bar is docked at the bottom, out of the list, above the bottom inset', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    const dock = screen.getByTestId(dockId);
    expect(isInside(screen.getByTestId('rest-panel'), dock)).toBe(true);
    expectFinishPinned();
    expect(flat(dock)).toMatchObject({ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: 8 });
    // Above the bottom inset: the frame pads it, so the dock's bottom is the bar's top.
    expect(flat(screen.getByTestId('gym-day')).paddingBottom).toBe(BOTTOM_INSET);
    // It is not in any scroll content, and it's the last thing in its container (drawn over the list).
    for (const id of ['gym-day-list', ...(wide ? ['gym-pane-scroll'] : [])]) expect(isInside(dock, screen.getByTestId(id))).toBe(false);
    const box = dock.parent as El;
    const kids = (box.children as El[]).filter((c) => typeof c === 'object');
    expect(kids[kids.length - 1]).toBe(dock);
    expect(box.props.testID).toBe(wide ? 'gym-pane' : 'gym-column');
    expect(flat(box)).toMatchObject({ flex: 1 });
  });

  it('ticking the set that starts a rest, the rest running out and a skip move nothing', async () => {
    await openDay();
    const at = () => Object.fromEntries(watched.map((id) => [id, placement(id)]));
    const pad = () => listContent(wide);

    // Starting: the placement of everything after the ticked toggle, before and after the tick.
    const before = at();
    const padBefore = pad();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    const resting = at();
    // The ticked toggle's own look changes (filled check); where it sits doesn't.
    expect(resting).toEqual(before);
    expect(pad()).toEqual(padBefore);
    expectFinishPinned();

    // Ending by running out.
    await advance(91_000);
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(at()).toEqual(resting);
    expect(pad()).toEqual(padBefore);

    // The last set: a rest starts again and nothing moves. (Its row's words in the inner list say
    // "1 of 1" now, not "set 1 of 1": that's the tick, on a one-line 64 dp row, so words are left
    // out of this comparison.)
    const noWords = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'text' ? undefined : v)));
    const beforeLast = at();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    expect(noWords(at())).toEqual(noWords(beforeLast));
    expect(pad()).toEqual(padBefore);
    // Ending it with a skip (hold) also advances to the next exercise, since leg press is done: that
    // is PR 2's advance (maintainVisibleContentPosition holds what's on screen), not the bar. The
    // list's end stays put.
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(pad()).toEqual(padBefore);
  });

  it('with music buttons on, the taller dock: a rest still moves nothing, and the room counts the row from the start', async () => {
    setMusicButtons(true);
    try {
      await openDay();
      const extra = wide ? 24 : 48;
      const tall = (wide ? paneFooterEstimate(1, 0, Infinity, true) : restDockEstimate(1, 0, true));
      expect(tall).toBeGreaterThanOrEqual(estimateAt(1) + 60);
      expect(listContent(wide).paddingBottom).toBe(tall + extra);
      const before = Object.fromEntries(watched.map((id) => [id, placement(id)]));
      await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
      expect(isInside(screen.getByTestId('rest-music'), screen.getByTestId(dockId))).toBe(true);
      expect(Object.fromEntries(watched.map((id) => [id, placement(id)]))).toEqual(before);
      expect(listContent(wide).paddingBottom).toBe(tall + extra);
      await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
      expect(Object.fromEntries(watched.map((id) => [id, placement(id)]))).toEqual(before);
      expect(listContent(wide).paddingBottom).toBe(tall + extra);
    } finally {
      setMusicButtons(false);
      Storage.removeItemSync(MUSIC_BUTTONS_KEY);
    }
  });

  it('a rest ending with a set left on the card moves nothing at all (skip)', async () => {
    await openDay();
    // Week 1 leg press: a warm-up set and one working set. Ticking the warm-up starts a rest and
    // the card stays open after it, so nothing but the bar comes or goes.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    const resting = Object.fromEntries(watched.map((id) => [id, placement(id)]));
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(Object.fromEntries(watched.map((id) => [id, placement(id)]))).toEqual(resting);
  });

  it('the room under the list is there at all times and only grows, so the scroll end never moves', async () => {
    await openDay();
    const extra = wide ? 24 : 48;
    const bottom = () => listContent(wide).paddingBottom;
    const estimate = estimateAt(1);
    // Not resting: already room for the bar (with the bottom inset) under the last item.
    if (wide) expect(screen.queryByTestId('rest-panel')).toBeNull();
    else expect(screen.queryByTestId('rest-dock')).toBeNull();
    expect(bottom()).toBe(estimate + extra);

    // The dock measures taller than the guess: the room grows to it (growing never moves a row).
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await fireEvent(screen.getByTestId(dockId), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: size.width, height: estimate + 100.4 } } });
    expect(bottom()).toBe(estimate + 101 + extra);
    // The rest ends: the room stays, so a list scrolled to its end isn't pulled back.
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(bottom()).toBe(estimate + 101 + extra);
    // A shorter measure later never shrinks it.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await fireEvent(screen.getByTestId(dockId), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: size.width, height: 80 } } });
    expect(bottom()).toBe(estimate + 101 + extra);
  });

  it('at 200% text the dock clips nothing, and the room grows with the text', async () => {
    setDims({ ...size, fontScale: 2 });
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
    await openDay();
    expect(estimateAt(2)).toBeGreaterThan(estimateAt(1));
    expect(listContent(wide).paddingBottom).toBe(estimateAt(2) + (wide ? 24 : 48));
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    const dock = screen.getByTestId(dockId);
    for (const v of [dock, ...descendants(dock)]) {
      const s = flat(v);
      expect({ id: v.props.testID, height: s.height, maxHeight: s.maxHeight, overflow: s.overflow, lines: v.props.numberOfLines }).toEqual({
        id: v.props.testID,
        height: undefined,
        maxHeight: undefined,
        overflow: undefined,
        // The cover's one-row bar cuts the next exercise's name with an ellipsis (task COVER).
        lines: v.props.testID === 'rest-next' ? 1 : undefined,
      });
    }
    expect(screen.getByTestId('rest-remaining').props.maxFontSizeMultiplier).toBe(1.6);
    // The cover's one-row bar shows the time at Title size; the inner pane keeps the 88 (task COVER).
    expect(flat(screen.getByTestId('rest-remaining')).fontSize).toBe(wide ? 88 : 18);
  });
});

describe('the advance after a rest keeps what is on screen in place (PR 2)', () => {
  it('the cover list still holds its visible content when the open card collapses', async () => {
    await openDay();
    const list = screen.getByTestId('gym-day-list');
    expect(list.props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    // Nothing but the list is in the column's flow: the dock is absolute, so the bar going away
    // when the rest ends can't shift the list under the header.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    const column = screen.getByTestId('gym-column');
    const inFlow = (column.children as El[]).filter((c) => typeof c === 'object' && !isAbsolute(c));
    expect(inFlow).toHaveLength(1);
    expect(isInside(screen.getByTestId('gym-day-list'), inFlow[0])).toBe(true);
  });
});

describe('End workout on the inner screen (owner feedback 2026-12-07), however long the card', () => {
  it('at 752 with a long card: End workout in the top bar and the left list; the footer is the rest bar only, with constant room under the card', async () => {
    setDims({ ...INNER, fontScale: 1 });
    await openDay();
    // A long card: the setup open (first time), a warm-up set, and two optional sets added.
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    expect(screen.getAllByTestId(/^toggle-leg-press-\d+$/).length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByTestId('gym-pane-footer')).toBeNull();
    expect(flat(screen.getByTestId('gym-day')).paddingBottom).toBe(BOTTOM_INSET);
    expect(isInside(screen.getByTestId('end-workout'), screen.getByTestId('gym-topbar'))).toBe(true);
    expect(isInside(screen.getByTestId('finish-save'), screen.getByTestId('gym-day-list'))).toBe(true);
    // Discard and the readiness link follow it in the left list; one End workout there.
    expect(isInside(screen.getByTestId('discard'), screen.getByTestId('gym-day-list'))).toBe(true);
    expect(screen.getAllByTestId('finish-save')).toHaveLength(1);
    // The pane's scroll keeps room for the rest bar, rested or not.
    const room = listContent(true).paddingBottom;
    expect(room).toBe(paneFooterEstimate(1, 0) + 24);
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    const footer = screen.getByTestId('gym-pane-footer');
    expect(flat(footer)).toMatchObject({ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: 8 });
    expect(isInside(screen.getByTestId('rest-panel'), footer)).toBe(true);
    expect(isInside(footer, screen.getByTestId('gym-pane-scroll'))).toBe(false);
    expect(isInside(footer, screen.getByTestId('gym-pane'))).toBe(true);
    expect(isInside(screen.getByTestId('finish-save'), footer)).toBe(false);
    expect(listContent(true).paddingBottom).toBe(room);
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(listContent(true).paddingBottom).toBe(room);
    expect(screen.queryByTestId('gym-pane-footer')).toBeNull();
  });

  it('the cover keeps End workout at the end of the list', async () => {
    setDims({ ...COVER, fontScale: 1 });
    await openDay();
    expect(screen.queryByTestId('gym-pane-footer')).toBeNull();
    expect(isInside(screen.getByTestId('finish-save'), screen.getByTestId('gym-day-list'))).toBe(true);
  });
});
