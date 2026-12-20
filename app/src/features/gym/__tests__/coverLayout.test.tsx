/**
 * Task COVER: the gym day's fit and hierarchy, on the 360 dp cover first, and two panes on the inner
 * screen whatever its Display size.
 *
 * Root cause of the inner screen's single column: two panes needed a window at least 600 dp wide,
 * and a larger Display size shrinks the inner screen's width in dp (752 at the default, 564 at the
 * emulator's "Larger"). Two panes now apply whenever both fit: the list pane gives up width first.
 *
 * Jest has no layout engine: what decides a row or a line is checked through its styles and props
 * (numberOfLines, flex basis, position), as in restDock.test.tsx. The real sizes were read on the
 * emulator (task-COVER report).
 */
import { PixelRatio, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { EXERCISE_LIBRARY } from '@nokaru/shared';

import { DRAFT_KEY, loadDraft, saveDraft } from '../draft';
import { CARD_PANE_MIN_DP, GymDayScreen, LIST_PANE_DP, LIST_PANE_MIN_DP, paneLayout, restDockEstimate, TWO_PANE_MIN_DP } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { markSetupSeen, SETUP_SEEN_KEY } from '../setupSeen';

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
/** The emulator's inner screen at Display size "Larger" (2256 px at 640 dpi). */
const INNER_LARGER = { width: 564, height: 626 };
const BOTTOM_INSET = 48;

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 1 });
  // The rows that read the font scale outside the window hook (PixelRatio) follow the same value.
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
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

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const isInside = (el: El, ancestor: El) => {
  for (let p: El | null = el; p; p = p.parent as El | null) if (p === ancestor) return true;
  return false;
};
function descendants(el: El): El[] {
  const kids = ((el.children ?? []) as (El | string)[]).filter((c): c is El => typeof c === 'object');
  return kids.flatMap((c) => [c, ...descendants(c)]);
}
const textOf = (el: El): string =>
  ((el.children ?? []) as (El | string)[]).map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
const listPadding = () =>
  (StyleSheet.flatten(screen.getByTestId('gym-day-list').props.contentContainerStyle as never) as Record<string, unknown>).paddingBottom;
const layout = (testID: string, height: number) =>
  act(async () => {
    fireEvent(screen.getByTestId(testID), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
  });

describe('two panes whenever both fit (the root cause)', () => {
  it('the breakpoint is both panes at their narrowest, not a fixed 600 dp', () => {
    expect(TWO_PANE_MIN_DP).toBe(LIST_PANE_MIN_DP + CARD_PANE_MIN_DP + 36);
    expect(paneLayout(752)).toEqual({ wide: true, listWidth: LIST_PANE_DP });
    // Display size "Larger" on the emulator's inner screen: still two panes, the list narrower.
    expect(paneLayout(564)).toEqual({ wide: true, listWidth: 564 - 36 - CARD_PANE_MIN_DP });
    // PM: the content-based cutoff (556 dp) holds either side: 540 dp is one column
    expect(TWO_PANE_MIN_DP).toBe(556);
    expect(paneLayout(556).wide).toBe(true);
    expect(paneLayout(540).wide).toBe(false);
    expect(paneLayout(360).wide).toBe(false);
    expect(paneLayout(TWO_PANE_MIN_DP).wide).toBe(true);
    expect(paneLayout(TWO_PANE_MIN_DP - 1).wide).toBe(false);
    // QA 2's folded screen (1080 px at 390 dpi) and the cover stay one column.
    expect(paneLayout(443).wide).toBe(false);
    expect(paneLayout(360).wide).toBe(false);
  });

  it.each([
    ['752 dp, 1×', INNER, 1],
    ['752 dp, 2×', INNER, 2],
    ['564 dp (Display size Larger), 1×', INNER_LARGER, 1],
    ['564 dp (Display size Larger), 2×', INNER_LARGER, 2],
  ] as const)('%s: two panes, the card pane at least 320 dp', async (_n, size, fontScale) => {
    setDims({ ...size, fontScale });
    await openDay();
    expect(screen.getByTestId('gym-panes')).toBeOnTheScreen();
    expect(screen.queryByTestId('gym-column')).toBeNull();
    const list = flat(screen.getByTestId('gym-day-list'));
    expect(list.width).toBe(paneLayout(size.width).listWidth);
    expect(size.width - 36 - (list.width as number)).toBeGreaterThanOrEqual(CARD_PANE_MIN_DP);
    expect(screen.getByTestId('pane-machine-leg-press')).toBeOnTheScreen();
    // Narrower than full width: the one-row rest bar in the pane's footer, and the list's rows in
    // their large-text layout (the Start now cue an icon, the warm-up words over its buttons).
    const narrow = size.width < INNER.width;
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(isInside(screen.getByTestId('rest-panel'), screen.getByTestId('gym-pane-footer'))).toBe(true);
    expect(flat(screen.getByTestId('rest-remaining')).fontSize).toBe(narrow ? 18 : 88);
    expect(screen.queryAllByText(copy['lift.row.start']).length > 0).toBe(!narrow && fontScale <= 1.3);
    if (narrow) expect(flat(screen.getByTestId('warmup-card-toggle')).width).toBe('100%');
  });
});

describe.each([
  ['1×', 1],
  ['2×', 2],
] as const)('cover 360 at %s', (_n, fontScale) => {
  beforeEach(() => setDims({ ...COVER, fontScale }));

  it('a slim top bar: the title on at most two lines, never cut on one (deep dive #6), the labelled stop-signs button inside it (the one fixed entry), nothing floating over the list', async () => {
    await openDay();
    const header = screen.getByTestId('gym-header');
    expect(header.props.numberOfLines).toBe(2);
    // At large text the title has the bar's whole width, the buttons under it (on the device, beside
    // them it was "Session 1 · Wee.." on two lines); at 1× it shares the row
    expect(flat(header).width).toBe(fontScale > 1.3 ? '100%' : undefined);
    expect(flat(header).flex).toBe(fontScale > 1.3 ? undefined : 1);
    const bar = screen.getByTestId('gym-topbar');
    expect(flat(bar).flexWrap).toBe(fontScale > 1.3 ? 'wrap' : undefined);
    expect(isInside(header, bar)).toBe(true);
    expect(isInside(screen.getByTestId('stop-signs-button'), bar)).toBe(true);
    // Labelled on screen, not a bare shield (deep dive), and no second entry in the strip
    expect(within(screen.getByTestId('stop-signs-button')).getByText(copy['stop.open'])).toBeOnTheScreen();
    expect(screen.queryByTestId('stop-signs-row-open', { includeHiddenElements: true })).toBeNull();
    // The only absolutely placed thing in the gym day is the rest dock (at the bottom, not resting
    // now: none at all).
    const absolute = descendants(screen.getByTestId('gym-day')).filter((el) => flat(el).position === 'absolute');
    expect(absolute).toEqual([]);
    // The session line and the gym are in the list's strip, not under the title.
    expect(isInside(screen.getByTestId('gym-header-sub'), screen.getByTestId('gym-strip'))).toBe(true);
    expect(isInside(screen.getByTestId('gym-strip'), screen.getByTestId('gym-day-list'))).toBe(true);
  });

  it('at first open the frame clears the navigation bar: the list ("Up next" with it) ends above the bar, as #534', async () => {
    await openDay();
    // The frame pads the bottom inset, so the list (a flex child) stops above the bar; before, it ran
    // under it and the "Up next" row sat there at the first scroll, where a tap goes Home.
    expect(flat(screen.getByTestId('gym-day')).paddingBottom).toBe(BOTTOM_INSET);
    expect(isInside(screen.getByTestId('gym-day-list'), screen.getByTestId('gym-column'))).toBe(true);
    expect(flat(screen.getByTestId('gym-column')).position).toBeUndefined();
    // The inset is counted once: not again in the list's own room.
    expect(listPadding()).toBe(restDockEstimate(fontScale, 0) + 48);
  });

  it('Set 1 first, then the links: at large text How to set up and What it looks like follow the sets', async () => {
    await openDay();
    const order = descendants(screen.getByTestId('machine-leg-press'))
      .map((el) => el.props.testID as string | undefined)
      .filter((id): id is string => !!id && /^(card-links|weight-row|set|add-set)-leg-press(-\d+)?$/.test(id));
    const links = order.indexOf('card-links-leg-press');
    const setOne = order.indexOf('set-leg-press-1');
    expect(setOne).toBeGreaterThan(order.indexOf('weight-row-leg-press'));
    if (fontScale === 1) {
      // Unchanged at normal text: above the weight, so Set 1 keeps its place.
      expect(links).toBeLessThan(order.indexOf('weight-row-leg-press'));
    } else {
      // At 2.0 they took two 48 dp lines above the weight: now after the last set and Add a set.
      expect(order[order.length - 1]).toBe('card-links-leg-press');
      expect(links).toBeGreaterThan(setOne);
    }
    // Nothing lost: both links and the tips are there, the toggle opens them where they are.
    expect(screen.getByTestId('look-leg-press')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('howto-leg-press'));
    const tips = descendants(screen.getByTestId('machine-leg-press')).map((el) => el.props.testID as string | undefined);
    expect(tips.indexOf('setup-leg-press')).toBeGreaterThan(tips.indexOf('card-links-leg-press'));
  });

  it('the stop signs: one fixed, labelled entry that opens the full list, and one screen-reader stop (deep dive)', async () => {
    await openDay();
    const open = screen.getByTestId('stop-signs-button');
    expect(screen.queryByText(copy['stop.summary'])).toBeNull();
    // The deep dive: three entries, one an unlabelled shield. Now the top bar's button is the one
    // entry (it never scrolls away mid-set), labelled on screen and spoken with the calm line as its hint.
    expect(within(open).getByText(copy['stop.open'])).toBeOnTheScreen();
    expect(screen.getAllByLabelText(copy['stop.open'])).toHaveLength(1);
    expect(open.props.accessibilityHint).toBe(copy['stop.summary']);
    await fireEvent.press(open);
    expect(screen.getByTestId('stop-signs-panel')).toBeOnTheScreen();
  });

  it('the warm-up row is one line at 1× (cut with an ellipsis), and wraps at words at large text', async () => {
    await openDay();
    const words = screen.getByTestId('warmup-card-text');
    if (fontScale === 1) expect(words.props.numberOfLines).toBe(1);
    else {
      expect(words.props.numberOfLines).toBeUndefined();
      expect(flat(screen.getByTestId('warmup-card-toggle')).width).toBe('100%');
    }
  });

  it('the one-line header shows the open lift and its next set, out of the list, and follows Start now', async () => {
    await openDay();
    const now = () => screen.getByTestId('gym-now');
    expect(now().props.numberOfLines).toBe(1);
    expect(isInside(now(), screen.getByTestId('gym-day-list'))).toBe(false);
    expect(textOf(now())).toBe('Leg press · Warm-up set');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(textOf(now())).toBe('Leg press · Set 1 of 1');
    // Start now on chest press: the header follows the active slot.
    await fireEvent.press(screen.getByTestId('row-chest-press'));
    expect(textOf(now())).toBe('Chest press · Set 1 of 1');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    expect(textOf(now())).toBe('Chest press · Done');
  });

  it('the warm-up while it runs', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('warmup-card-start'));
    expect(textOf(screen.getByTestId('gym-now'))).toBe('Warm-up cardio · 5 min');
  });

  it('the rest bar is one row of 48 dp targets; a tap shows the full bar over the list and another the row again', async () => {
    await openDay();
    const pad = listPadding();
    // The frame pads the bottom inset (as #534's frames), so the list's room doesn't count it.
    expect(pad).toBe(restDockEstimate(fontScale, 0) + 48);
    expect(flat(screen.getByTestId('gym-day')).paddingBottom).toBe(BOTTOM_INSET);
    // Set 1: a working set's 90 s rest (a warm-up's is shorter, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    expect(listPadding()).toBe(pad);
    const expand = screen.getByTestId('rest-expand');
    // One row at 1×: the words share the line with the buttons; at large text they take their own.
    if (fontScale === 1) expect(flat(expand).flexBasis).toBe(0);
    else expect(flat(expand).width).toBe('100%');
    expect(screen.getByTestId('rest-next').props.numberOfLines).toBe(1);
    for (const id of ['rest-add', 'rest-skip']) {
      const s = flat(screen.getByTestId(id));
      expect(s.minHeight).toBeGreaterThanOrEqual(48);
      expect(s.minWidth).toBeGreaterThanOrEqual(48);
    }
    // The countdown is the live region and says the whole line.
    const remaining = screen.getByTestId('rest-remaining');
    expect(remaining.props.accessibilityLiveRegion).toBe('polite');
    expect(remaining.props.accessibilityLabel).toMatch(/^Rest, 1:30 left of 1:30\. Next: /);
    expect(flat(remaining).fontSize).toBe(18);
    // Skip still needs a hold.
    expect(screen.getByTestId('rest-skip').props.onPress).toBeUndefined();
    // "Skip" visibly; the spoken label keeps the hold (PM)
    expect(screen.getByTestId('rest-skip')).toHaveTextContent('Skip');
    expect(screen.getByTestId('rest-skip')).not.toHaveTextContent('Skip (hold)');
    expect(screen.getByTestId('rest-skip').props.accessibilityLabel).toBe('Skip rest. Press and hold.');
    // The dock's measured height becomes the room only for the one row.
    await layout('rest-dock', 90);
    const room = listPadding();
    // Open: the 88 countdown, over the list. Its height never becomes the list's room.
    await fireEvent.press(screen.getByTestId('rest-expand'));
    expect(flat(screen.getByTestId('rest-remaining')).fontSize).toBe(88);
    await layout('rest-dock', 300);
    expect(listPadding()).toBe(room);
    // Again: the one row.
    await fireEvent.press(screen.getByTestId('rest-collapse'));
    expect(flat(screen.getByTestId('rest-remaining')).fontSize).toBe(18);
    expect(listPadding()).toBe(room);
  });

  it("a second tap where the row's words were closes the full bar and never lands on +30 s (QA)", async () => {
    await openDay();
    // Set 1: a working set's 90 s rest (a warm-up's is shorter, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await fireEvent.press(screen.getByTestId('rest-expand'));
    // The full bar grows up from the bottom: its buttons on top, the time and words at the bottom,
    // where the one row's words were.
    const panel = screen.getByTestId('rest-panel');
    const kids = (panel.children as El[]).filter((c) => typeof c === 'object');
    expect(isInside(screen.getByTestId('rest-add'), kids[0])).toBe(true);
    expect(isInside(screen.getByTestId('rest-meta'), kids[kids.length - 1])).toBe(true);
    expect(flat(screen.getByTestId('rest-buttons')).width).toBe('100%');
    // The same spot again: the time. It closes the bar; the rest is unchanged.
    await fireEvent.press(screen.getByTestId('rest-remaining'));
    expect(screen.getByTestId('rest-expand')).toBeOnTheScreen();
    expect(screen.getByTestId('rest-remaining').props.children).toBe('1:30');
  });

  it('the rest ending shows the one row next time', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await fireEvent.press(screen.getByTestId('rest-expand'));
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(20_000);
    });
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    expect(screen.getByTestId('rest-expand')).toBeOnTheScreen();
  });

  it('the setup tips are closed, the first time too, and the toggle says so', async () => {
    await openDay();
    expect(screen.queryByTestId('setup-leg-press')).toBeNull();
    const howto = screen.getByTestId('howto-leg-press');
    expect(howto.props.accessibilityLabel).toBe(copy['lift.howTo.collapsed.first']);
    expect(howto.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(howto);
    expect(screen.getByTestId('setup-leg-press')).toBeOnTheScreen();
  });

  it('a set row and the weight row: short labels, whole words, the spoken labels unchanged', async () => {
    await openDay();
    const warm = screen.getByTestId('set-label-leg-press-0');
    expect(textOf(warm)).toBe(copy['lift.warmupSet.short']);
    expect(warm.props.accessibilityLabel).toBe(copy['lift.warmupSet']);
    // One word, never narrower than it at 1×; its own line at large text.
    if (fontScale === 1) expect(flat(warm).minWidth).toBeGreaterThanOrEqual(60);
    else expect(flat(warm).width).toBe('100%');
    expect(screen.getByTestId('toggle-leg-press-0').props.accessibilityLabel).toBe('Leg press Warm-up set');
    // What the number means (1.9.1): a machine the gym doesn't list as plate-loaded is a stack
    expect(screen.getByTestId('weight-label-leg-press').props.accessibilityLabel).toBe('Weight · pounds, stack');
  });

  it('the card: the name on up to two lines, Busy beside ⋯ (48 dp, the same action)', async () => {
    await openDay();
    const title = screen.getByTestId('name-leg-press');
    expect(title.props.numberOfLines).toBe(2);
    // The header above the list stays one line.
    expect(screen.getByTestId('gym-now').props.numberOfLines).toBe(1);
    // A short name sits beside Busy and ⋯ at 1×; at large text it has its own line.
    const head = screen.getByTestId('card-head-leg-press');
    expect(title.parent === head).toBe(fontScale === 1);
    expect(flat(title).fontSize).toBe(22);
    const busy = screen.getByTestId('busy-later-leg-press');
    expect(isInside(busy, screen.getByTestId('card-head-leg-press'))).toBe(true);
    expect(flat(busy).minHeight).toBeGreaterThanOrEqual(48);
    expect(busy.props.accessibilityLabel).toBe('Leg press is busy, do it later');
    // Its "Busy" label stays at every text size: not a bare clock icon at 2× (deep dive #6)
    expect(within(busy).getByText(copy['lift.busyLater.short'])).toBeOnTheScreen();
    await fireEvent.press(busy);
    expect(screen.queryByTestId('weight-leg-press')).toBeNull();
    expect(screen.getByTestId('weight-chest-press')).toBeOnTheScreen();
  });
});

it('an exercise seen before says plain "How to set up", still closed', async () => {
  markSetupSeen(['leg-press']);
  await openDay();
  expect(screen.getByTestId('howto-leg-press').props.accessibilityLabel).toBe(copy['lift.howTo.collapsed']);
  expect(screen.queryByTestId('setup-leg-press')).toBeNull();
});

/**
 * QA: in the 300 dp list at 752 dp, "Assisted pull-up machine" beside "40 lb of help" and Start now
 * broke mid-word ("Assis / ted p / ull-up"). The name has the row first; the weight and the cue go
 * under it when they don't fit beside it. Checked with the catalog's longest name (and a weight) and
 * the longest assisted name (and its help weight), at 752 dp, at QA's "Larger" 578 dp (density 624
 * on the 2256 px inner screen) and on the cover, at 1× and 2×.
 */
describe.each([
  ['752 dp', INNER],
  ['578 dp (Display size Larger on QA)', { width: 578, height: 642 }],
  ['cover 360', COVER],
] as const)('collapsed rows at %s: names keep their width', (_n, size) => {
  it.each([1, 2])('at %s×: the weight and Start now go under a long name', async (fontScale) => {
    setDims({ ...size, fontScale });
    const view = await openDay();
    const d = loadDraft()!;
    const swapIn = (slot: 'lat-pulldown' | 'seated-leg-curl', exercise: string) => ({
      ...d.exercises[slot],
      exercise,
      weightText: '40',
    });
    saveDraft({
      ...d,
      exercises: { ...d.exercises, 'lat-pulldown': swapIn('lat-pulldown', 'assisted-pullup'), 'seated-leg-curl': swapIn('seated-leg-curl', 'db-rdl') },
    });
    await act(async () => view.unmount());
    await openDay();
    const longest = EXERCISE_LIBRARY.exercises.flatMap((m) => [m, ...m.swaps]).reduce((a, b) => (b.name.length > a.name.length ? b : a));
    expect(longest.id).toBe('db-rdl');
    for (const [slot, name, weight] of [
      ['seated-leg-curl', longest.name, '40 lb'],
      ['lat-pulldown', 'Assisted pull-up machine', '40 lb of help'],
    ] as const) {
      const text = screen.getByTestId(`row-text-${slot}`);
      expect(textOf(text)).toMatch(new RegExp(`^${name.replace(/[()]/g, '\\$&')} · `));
      // The name's column takes the row; the weight and the cue are on a line under the name.
      const main = screen.getByTestId(`row-main-${slot}`);
      expect(flat(main)).toMatchObject({ flexGrow: 1, minWidth: 0 });
      expect(text.parent).toBe(main);
      const meta = screen.getByTestId(`row-meta-${slot}`);
      expect(isInside(meta, main)).toBe(true);
      expect(textOf(screen.getByTestId(`row-weight-${slot}`))).toBe(weight);
      expect(isInside(screen.getByTestId(`row-start-${slot}`), meta)).toBe(true);
      // Nothing else beside the name on its line.
      const row = screen.getByTestId(`row-${slot}`);
      const beside = descendants(row).filter((el) => el.parent === row && el !== main && !isInside(main, el));
      for (const el of beside) expect(String(el.props.testID ?? '')).toMatch(/^$|^row-chevron-/);
      expect(text.props.numberOfLines).toBeUndefined();
    }
  });
});

it('a short name keeps its weight and Start now beside it on the cover', async () => {
  await openDay();
  expect(screen.queryByTestId('row-meta-chest-press')).toBeNull();
  expect(screen.getByTestId('row-start-chest-press').parent).toBe(screen.getByTestId('row-chest-press'));
});

it.each([
  ['cover 360', COVER],
  ['752 dp', INNER],
] as const)('%s: a name too long for two lines beside Busy and ⋯ takes its own line, up to two lines', async (_n, size) => {
  setDims({ ...size, fontScale: 1 });
  const view = await openDay();
  const d = loadDraft()!;
  saveDraft({ ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], exercise: 'goblet-squat' } } });
  await act(async () => view.unmount());
  await openDay();
  const title = screen.getByTestId('name-leg-press');
  expect(textOf(title)).toBe('Goblet squat to a bench');
  expect(title.props.numberOfLines).toBe(2);
  const head = screen.getByTestId('card-head-leg-press');
  // The cover's card is 304 dp inside: beside Busy and ⋯ the name would get about 134 dp a line.
  expect(title.parent === head).toBe(size.width >= 600);
});
