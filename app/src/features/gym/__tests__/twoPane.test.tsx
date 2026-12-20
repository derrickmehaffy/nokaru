/**
 * Gym density PR 3 (layout only): the two-pane gym day on the inner screen. The list of rows on
 * the left (a tap selects one), the selected exercise on the right under the rest bar, Finish and
 * save under it; one column on the cover, as in PR 2. A fold or unfold mid-session keeps the draft
 * and the selection. The sheets hide the gym day from screen readers while open.
 */
import { PixelRatio, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot, SIDE_SHEET_DP } from '@/ui/AdaptiveSheet';
import { fmt } from '../copy';
import { DRAFT_KEY, loadDraft } from '../draft';
import { GymDayScreen, LIST_PANE_DP } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

// A reactive stand-in for useWindowDimensions: the width (the fold) and the font scale change mid-test.
const mockDims = {
  value: { width: 752, height: 835, scale: 3, fontScale: 1 },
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
const SLOT_IDS = ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press'];
const hidden = { includeHiddenElements: true };

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...INNER, fontScale: 1 });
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
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        {/* As in the root layout: every sheet is drawn by the app's one host. */}
        <SheetRoot>
          <GymDayScreen db={db} />
        </SheetRoot>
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
/**
 * Nothing in `el` can cut its content off: no fixed height, no hidden overflow, no line cap. The
 * exercise picture (a 48 dp thumbnail) and the ⋯ button (a 56 dp icon) have no words in them, so
 * they're left out.
 */
/**
 * Text cut with an ellipsis on purpose (task COVER): to one line the top bar's title, the one-line
 * header, the rest bar's next name, the warm-up and finisher words and the gym's
 * inline text at normal sizes. Each is named in full elsewhere or spoken whole.
 */
const ONE_LINE = /^(gym-now|rest-next|(warmup|finisher)-card-text|gym-chip-text)$/;
/** The card's name: up to two lines, cut only past that (QA/PM). */
const TWO_LINES = /^(name-.+|gym-header)$/;

function expectNoClipping(el: El) {
  const pictures = new Set(screen.queryAllByTestId(/^(image|more)-/, hidden).flatMap((p) => [p, ...descendants(p)]));
  for (const v of [el, ...descendants(el)].filter((x) => !pictures.has(x))) {
    const s = flat(v);
    expect({ id: v.props.testID, height: s.height, maxHeight: s.maxHeight, overflow: s.overflow, lines: v.props.numberOfLines }).toEqual({
      id: v.props.testID,
      height: undefined,
      maxHeight: undefined,
      overflow: undefined,
      lines:
        ONE_LINE.test(String(v.props.testID ?? '')) && v.props.numberOfLines === 1
          ? 1
          : TWO_LINES.test(String(v.props.testID ?? '')) && v.props.numberOfLines === 2
            ? 2
            : undefined,
    });
  }
}

/** The exercise the right pane shows (its card), or null. */
const paneShows = () => {
  const cards = screen.queryAllByTestId(/^pane-machine-/);
  expect(cards.length).toBeLessThanOrEqual(1);
  return cards.length ? String(cards[0].props.testID).replace('pane-machine-', '') : null;
};
/** The rows marked selected in the list. */
const selectedRows = () =>
  SLOT_IDS.filter((s) => screen.queryByTestId(`row-${s}`)?.props.accessibilityState?.selected === true);

/** Ticks every set of the exercise in the right pane; the last one starts a rest. */
async function finishSlot(slot: string) {
  for (const t of screen.getAllByTestId(new RegExp(`^toggle-${slot}-\\d+$`))) await fireEvent.press(t);
}

describe('H. two panes at 752', () => {
  it('both panes show: every row and End workout on the left, the current exercise on the right', async () => {
    await openDay();
    const list = screen.getByTestId('gym-day-list');
    const pane = screen.getByTestId('gym-pane');
    expect(flat(list)).toMatchObject({ width: LIST_PANE_DP });
    expect(flat(pane)).toMatchObject({ flex: 1 });
    // Left: warm-up, all six lifts as rows (the current one too), the finisher, in the day's order.
    for (const id of ['warmup-card', 'finisher-card', ...SLOT_IDS.map((s) => `row-${s}`)]) {
      expect(isInside(screen.getByTestId(id), list)).toBe(true);
    }
    expect(screen.getAllByTestId(/^machine-/).map((c) => c.props.testID)).toEqual(SLOT_IDS.map((s) => `machine-${s}`));
    // Right: the current exercise expanded, and nothing under it (owner feedback 2026-12-07: End
    // workout there read as "finish this machine").
    expect(paneShows()).toBe('leg-press');
    expect(isInside(screen.getByTestId('weight-leg-press'), pane)).toBe(true);
    expect(isInside(screen.getByTestId('finish-save'), pane)).toBe(false);
    expect(isInside(screen.getByTestId('discard'), pane)).toBe(false);
    expect(screen.queryByTestId('gym-pane-footer')).toBeNull();
    // End workout at the end of the left list, after the finisher, then Discard; and in the top bar.
    const ids = (list.children as El[])[0].children.filter((c): c is El => typeof c === 'object').map((c) => String(c.props.testID));
    expect(ids.slice(ids.indexOf('finisher-card'))).toEqual(['finisher-card', 'finish-save', 'discard', 'readiness-open']);
    expect(isInside(screen.getByTestId('end-workout'), screen.getByTestId('gym-topbar'))).toBe(true);
    expect(screen.queryByTestId('weight-chest-press')).toBeNull();
  });

  it('the selected row is marked for the screen reader and by an outline and an arrow, not colour alone', async () => {
    await openDay();
    expect(selectedRows()).toEqual(['leg-press']);
    const sel = screen.getByTestId('row-leg-press');
    expect(sel.props.accessibilityState).toEqual({ selected: true });
    expect(flat(sel)).toMatchObject({ borderWidth: 2 });
    expect(screen.getByTestId('row-chevron-leg-press', hidden)).toBeOnTheScreen();
    // It says which set is up: "Leg press · set 1 of 1" (deck lift.row.current).
    expect(within(sel).getByText(fmt('lift.row.current', { machine: 'Leg press', n: 1, sets: 1 }))).toBeOnTheScreen();
    for (const s of SLOT_IDS.slice(1)) {
      const row = screen.getByTestId(`row-${s}`);
      expect(row.props.accessibilityState).toEqual({ selected: false });
      expect(screen.queryByTestId(`row-chevron-${s}`, hidden)).toBeNull();
      // Same 2 dp border, transparent: selecting a row never shifts the list.
      expect(flat(row)).toMatchObject({ borderWidth: 2, borderColor: 'transparent' });
    }
  });

  it('a row tap sets the right pane', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('row-seated-row'));
    expect(paneShows()).toBe('seated-row');
    expect(selectedRows()).toEqual(['seated-row']);
    expect(screen.getByTestId('weight-seated-row')).toBeOnTheScreen();
    expect(screen.queryByTestId('weight-leg-press')).toBeNull();
  });

  it('the rest bar is docked at the bottom of the right pane; the ticked card stays and the pane moves on when the rest ends', async () => {
    await openDay();
    await finishSlot('leg-press');
    const bar = screen.getByTestId('rest-panel');
    const pane = screen.getByTestId('gym-pane');
    const dock = screen.getByTestId('gym-pane-footer');
    expect(isInside(bar, dock)).toBe(true);
    expect(isInside(dock, pane)).toBe(true);
    // Out of the pane's flow, at its bottom: the card above it never moves.
    expect(flat(dock)).toMatchObject({ position: 'absolute', bottom: 0, left: 0, right: 0 });
    expect(isInside(bar, screen.getByTestId('gym-day-list'))).toBe(false);
    expect(isInside(bar, screen.getByTestId('gym-pane-scroll'))).toBe(false);
    // No jump: leg press stays through the rest.
    await advance(60_000);
    expect(paneShows()).toBe('leg-press');
    await advance(31_000);
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(paneShows()).toBe('chest-press');
    expect(selectedRows()).toEqual(['chest-press']);
  });

  it('a skipped rest moves the pane on too', async () => {
    await openDay();
    await finishSlot('leg-press');
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(paneShows()).toBe('chest-press');
  });

  it('a row tap is Start now: kept through rests, and once finished the day\'s order takes over', async () => {
    await openDay();
    await finishSlot('leg-press');
    // During the rest: the user picks another row; the rest ending doesn't take it away.
    await fireEvent.press(screen.getByTestId('row-seated-leg-curl'));
    expect(paneShows()).toBe('seated-leg-curl');
    await advance(91_000);
    expect(paneShows()).toBe('seated-leg-curl');
    // Started after the rest: kept until its own sets are done.
    await fireEvent.press(screen.getByTestId('row-lat-pulldown'));
    expect(paneShows()).toBe('lat-pulldown');
    await finishSlot('lat-pulldown');
    expect(paneShows()).toBe('lat-pulldown');
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    // Lat pulldown is finished, so the day's order is current again: chest press (Start now).
    expect(paneShows()).toBe('chest-press');
  });

  it('the ⋯ menu and the swap side sheet hide the gym day from screen readers; the side sheet covers the right pane, not the list', async () => {
    await openDay();
    const bg = () => screen.getByTestId('sheet-root-content', hidden);
    expect(bg().props.importantForAccessibility).toBe('auto');
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    expect(bg().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(bg().props.accessibilityElementsHidden).toBe(true);
    expect(screen.queryByTestId('row-chest-press')).toBeNull();
    await fireEvent.press(screen.getByTestId('swap-open-leg-press'));
    const panel = screen.getByTestId('swap-sheet-leg-press-panel');
    expect(flat(panel)).toMatchObject({ position: 'absolute', right: 0, top: 0, bottom: 0, width: SIDE_SHEET_DP });
    // It starts right of the list pane (16 dp padding + the list), so the list stays in view.
    expect(INNER.width - SIDE_SHEET_DP).toBeGreaterThanOrEqual(16 + LIST_PANE_DP);
    expect(screen.getByTestId('row-chest-press', hidden)).toBeOnTheScreen();
    expect(bg().props.importantForAccessibility).toBe('no-hide-descendants');
    // The sheet still works: a pick lands in the pane, and the gym day is back for screen readers.
    await fireEvent.press(within(panel).getByTestId('swap-leg-press-goblet-squat'));
    expect(screen.queryByTestId('swap-sheet-leg-press-panel')).toBeNull();
    expect(bg().props.importantForAccessibility).toBe('auto');
    expect(loadDraft()!.exercises['leg-press'].exercise).toBe('goblet-squat');
    expect(paneShows()).toBe('leg-press');
    expect(screen.getByTestId('row-chest-press')).toBeOnTheScreen();
  });

  it('at 200% text: two panes, nothing clipped, and each pane scrolls on its own', async () => {
    setDims({ ...INNER, fontScale: 2 });
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
    await openDay();
    await finishSlot('leg-press');
    // At large text the warm-up and finisher words take their whole line, so in the list their
    // buttons go under them instead of breaking "Warm-up" mid-word (seen on the emulator).
    for (const id of ['warmup-card-toggle', 'finisher-card-toggle']) expect(flat(screen.getByTestId(id)).width).toBe('100%');
    const panes = screen.getByTestId('gym-panes');
    expectNoClipping(panes);
    const list = screen.getByTestId('gym-day-list');
    const paneScroll = screen.getByTestId('gym-pane-scroll');
    for (const sv of [list, paneScroll]) {
      expect(sv.type).toBe('RCTScrollView');
      expect(sv.props.scrollEnabled).not.toBe(false);
    }
    expect(isInside(paneScroll, list)).toBe(false);
    expect(isInside(list, paneScroll)).toBe(false);
    await fireEvent.scroll(list, { nativeEvent: { contentOffset: { y: 300 } } });
    await fireEvent.scroll(paneScroll, { nativeEvent: { contentOffset: { y: 300 } } });
  });
});

describe('the cover keeps one column', () => {
  it('at 360: no panes, the current exercise expanded in the list, rows say expanded, not selected', async () => {
    setDims({ ...COVER, fontScale: 1 });
    await openDay();
    expect(screen.queryByTestId('gym-panes')).toBeNull();
    expect(screen.queryByTestId('gym-pane')).toBeNull();
    expect(screen.queryAllByTestId(/^pane-machine-/)).toHaveLength(0);
    const list = screen.getByTestId('gym-day-list');
    expect(isInside(screen.getByTestId('weight-leg-press'), screen.getByTestId('machine-leg-press'))).toBe(true);
    expect(isInside(screen.getByTestId('finish-save'), list)).toBe(true);
    expect(screen.queryByTestId('row-leg-press')).toBeNull();
    const row = screen.getByTestId('row-chest-press');
    expect(row.props.accessibilityState).toEqual({ expanded: false });
    // A row with a set left is Start now: its cue replaces the expand chevron.
    expect(screen.getByTestId('row-start-chest-press', hidden)).toBeOnTheScreen();
    expect(screen.queryByTestId('row-chevron-chest-press', hidden)).toBeNull();
  });
});

describe('a fold or unfold mid-session', () => {
  it('keeps the draft and the selected exercise, both ways', async () => {
    await openDay();
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '90');
    await finishSlot('leg-press');
    await fireEvent.press(screen.getByTestId('row-seated-row'));
    await fireEvent.press(screen.getByTestId('toggle-seated-row-0'));
    const before = loadDraft();
    expect(paneShows()).toBe('seated-row');

    // Fold: one column, the same exercise open, the rest still running, the draft unchanged.
    await act(async () => setDims({ ...COVER }));
    expect(screen.queryByTestId('gym-panes')).toBeNull();
    expect(screen.getByTestId('weight-seated-row')).toBeOnTheScreen();
    expect(screen.queryByTestId('weight-leg-press')).toBeNull();
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    expect(loadDraft()).toEqual(before);
    expect(screen.getByTestId('toggle-seated-row-0').props.accessibilityState).toMatchObject({ checked: true });

    // Unfold: two panes again, on the same exercise.
    await act(async () => setDims({ ...INNER }));
    expect(paneShows()).toBe('seated-row');
    expect(selectedRows()).toEqual(['seated-row']);
    expect(within(screen.getByTestId('row-leg-press')).getByText(fmt('lift.row.done', { machine: 'Leg press', n: 1, sets: 1, weight: '90 lb' }))).toBeOnTheScreen();
    expect(loadDraft()).toEqual(before);
    expect(loadDraft()!.exercises['leg-press'].weightText).toBe('90');

    // The rest ending after the round trip still advances from where it started.
    await advance(91_000);
    expect(paneShows()).toBe('seated-row');
  });

  it('a fold with the swap side sheet open keeps it open (as a bottom sheet) and the background hidden', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    await fireEvent.press(screen.getByTestId('swap-open-leg-press'));
    await act(async () => setDims({ ...COVER }));
    const panel = screen.getByTestId('swap-sheet-leg-press-panel');
    expect(flat(panel)).toMatchObject({ position: 'absolute', left: 0, right: 0, bottom: 0 });
    expect(screen.getByTestId('sheet-root-content', hidden).props.importantForAccessibility).toBe('no-hide-descendants');
  });
});

describe('sheets on the cover', () => {
  it('the ⋯ bottom sheet hides the gym day from screen readers until it closes', async () => {
    setDims({ ...COVER, fontScale: 1 });
    await openDay();
    const bg = () => screen.getByTestId('sheet-root-content', hidden);
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    expect(bg().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.queryByTestId('finish-save')).toBeNull();
    expect(screen.getByTestId('more-close-leg-press')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('more-close-leg-press'));
    expect(bg().props.importantForAccessibility).toBe('auto');
    expect(screen.getByTestId('finish-save')).toBeOnTheScreen();
  });
});

describe('End workout in the top bar (owner feedback 2026-12-07: "Finish" under the card read as "finish this machine")', () => {
  it.each([
    ['cover 360', COVER],
    ['inner 752', INNER],
  ] as const)('%s: a 56 dp text button between the title and the stop signs; it asks first, and ends and saves the session', async (_n, size) => {
    setDims({ ...size, fontScale: 1 });
    await openDay();
    const bar = screen.getByTestId('gym-topbar');
    const button = screen.getByTestId('end-workout');
    expect(isInside(button, bar)).toBe(true);
    const order = descendants(bar).map((d) => String(d.props.testID ?? '')).filter((id) => ['gym-header', 'end-workout', 'stop-signs-button'].includes(id));
    expect(order).toEqual(['gym-header', 'end-workout', 'stop-signs-button']);
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('End workout');
    expect(button).toHaveTextContent('End workout', { exact: true });
    expect(flat(button)).toMatchObject({ minHeight: 56, minWidth: 56, flexShrink: 0 });
    // Same action as the list's End workout: sets are left, so it asks in the app's own sheet.
    await fireEvent.press(button);
    const panel = screen.getByTestId('finish-confirm-panel');
    expect(within(panel).getByText(/sets? left\. End workout anyway\?$/)).toBeOnTheScreen();
    await fireEvent.press(within(panel).getByRole('button', { name: 'Keep going' }));
    expect(screen.queryByTestId('finish-confirm-panel')).toBeNull();
    expect(loadDraft()).not.toBeNull();
    await fireEvent.press(screen.getByTestId('end-workout'));
    await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: 'End workout' }));
    await advance(0);
    expect(loadDraft()).toBeNull();
    expect(screen.queryByTestId('end-workout')).toBeNull();
  });

  it('at 200% text on the cover its words stay whole, and the title has its own row above it (deep dive #6)', async () => {
    setDims({ ...COVER, fontScale: 2 });
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
    await openDay();
    expectNoClipping(screen.getByTestId('end-workout'));
    expect(flat(screen.getByTestId('end-workout')).flexShrink).toBe(0);
    // Beside End workout the title had ~120 dp ("Session 1 · Wee.." on the device): now the whole row
    expect(flat(screen.getByTestId('gym-header')).width).toBe('100%');
  });
});
