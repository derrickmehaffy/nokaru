/**
 * Gym density PR 2 (layout only): one exercise expanded and the others as rows, the compact
 * rest bar, the collapsed warm-up and finisher, and the countdown kept out of the list's renders.
 * Checked at the 360 dp cover and the 752 dp inner sizes, and at 200% font.
 */
import { PixelRatio, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { DRAFT_KEY, loadDraft, saveDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

// A reactive stand-in for useWindowDimensions: the width and the font scale change per test.
// It also counts its calls: the gym day and every expanded card call it on each render, so a
// count that stays put proves they didn't re-render.
const mockDims = {
  value: { width: 360, height: 840, scale: 3, fontScale: 1 },
  listeners: new Set<() => void>(),
  calls: 0,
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
      mockDims.calls++;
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
const SIZES = [
  ['cover 360', COVER, 1],
  ['inner 752', INNER, 1],
  ['cover 360 at 200%', COVER, 2],
  ['inner 752 at 200%', INNER, 2],
] as const;
const SLOT_IDS = ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press'];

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
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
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

/**
 * On the cover the finished lifts are folded into one row (task QW): show them, as a user would.
 * Nothing when there's no fold row or it's already open.
 */
async function showDone() {
  const fold = screen.queryByTestId('fold-done');
  if (fold && fold.props.accessibilityState?.expanded !== true) await fireEvent.press(fold);
}

/** A finished lift's row (shown from the fold on the cover). */
async function doneRow(slot: string) {
  if (!screen.queryByTestId(`row-${slot}`)) await showDone();
  return screen.getByTestId(`row-${slot}`);
}

/** Open a collapsed exercise: tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  if (!screen.queryByTestId(`row-${slot}`) && screen.queryByTestId(`weight-${slot}`) === null) await showDone();
  const row = screen.queryByTestId(`row-${slot}`);
  if (row) await fireEvent.press(row);
}

/** Which exercises are open (they render the weight row), in the list's order. */
const openSlots = () => SLOT_IDS.filter((s) => screen.queryByTestId(`weight-${s}`) !== null);

/** Ticks every set of the open `slot`; the last one starts a rest. */
async function finishSlot(slot: string) {
  for (const t of screen.getAllByTestId(new RegExp(`^toggle-${slot}-\\d+$`))) await fireEvent.press(t);
}

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
function descendants(el: El): El[] {
  const kids = ((el.children ?? []) as (El | string)[]).filter((c): c is El => typeof c === 'object');
  return kids.flatMap((c) => [c, ...descendants(c)]);
}
/** Nothing in `el` can cut its content off: no fixed height, no hidden overflow, no line cap. */
/**
 * Text cut with an ellipsis on purpose (task COVER): to one line the top bar's title, the one-line
 * header, the rest bar's next name, the warm-up and finisher words and the gym's
 * inline text at normal sizes. Each is named in full elsewhere or spoken whole.
 */
const ONE_LINE = /^(gym-header|gym-now|rest-next|(warmup|finisher)-card-text|gym-chip-text)$/;
/** The card's name: up to two lines, cut only past that (QA/PM). */
const TWO_LINES = /^name-.+$/;

function expectNoClipping(el: El) {
  for (const v of [el, ...descendants(el)]) {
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

describe('A. accordion: one exercise open, the others one row each', () => {
  it('only the current exercise renders its weight and sets; the others are rows', async () => {
    await openDay();
    expect(openSlots()).toEqual(['leg-press']);
    for (const s of SLOT_IDS.slice(1)) {
      expect(screen.getByTestId(`row-${s}`)).toBeOnTheScreen();
      expect(screen.queryByTestId(`toggle-${s}-0`)).toBeNull();
      expect(screen.queryByTestId(`more-${s}`)).toBeNull();
      // Every exercise still has its machine-<id> element, in the day's order.
    }
    expect(screen.getAllByTestId(/^machine-/).map((c) => c.props.testID)).toEqual(SLOT_IDS.map((s) => `machine-${s}`));
    // Not started: "Chest press · 1 set" (week 1 has one required set), and a 64 dp target.
    const row = screen.getByTestId('row-chest-press');
    expect(within(row).getByText(fmt('lift.row.next', { machine: 'Chest press', sets: 1, setsWord: 'set' }))).toBeOnTheScreen();
    expect(flat(row).minHeight).toBeGreaterThanOrEqual(64);
    expect(row.props.accessibilityLabel).toBe(fmt('lift.row.start.a11y', { machine: 'Chest press', status: '1 set' }));
    expect(row.props.accessibilityState).toMatchObject({ expanded: false });
  });

  it('a row tap opens it and closes the one that was open', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('row-seated-row'));
    expect(openSlots()).toEqual(['seated-row']);
    expect(screen.getByTestId('row-leg-press')).toBeOnTheScreen();
  });

  it('the card stays open through the rest and the list advances when the rest ends', async () => {
    await openDay();
    await finishSlot('leg-press');
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    // No yank: leg press is done but stays open while resting.
    expect(openSlots()).toEqual(['leg-press']);
    await advance(60_000);
    expect(openSlots()).toEqual(['leg-press']);
    await advance(31_000);
    expect(screen.queryByTestId('rest-panel')).toBeNull();
    expect(openSlots()).toEqual(['chest-press']);
    // The done row: a check icon and "n of sets", with the weight once one is typed.
    const done = await doneRow('leg-press');
    expect(within(done).getByText('check_circle', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(within(done).getByText(fmt('lift.row.noWeight', { machine: 'Leg press', n: 1, sets: 1 }))).toBeOnTheScreen();
  });

  it('a set left on the same card: it stays open after the rest', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await advance(91_000);
    expect(openSlots()).toEqual(['leg-press']);
  });

  it('a skipped rest advances too; a row tapped during the rest wins', async () => {
    await openDay();
    await finishSlot('leg-press');
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(openSlots()).toEqual(['chest-press']);

    await finishSlot('chest-press');
    await fireEvent.press(screen.getByTestId('row-shoulder-press'));
    expect(openSlots()).toEqual(['shoulder-press']);
    await advance(91_000);
    expect(openSlots()).toEqual(['shoulder-press']);
  });

  it('the optional set is reachable by opening a done row', async () => {
    await openDay();
    await finishSlot('leg-press');
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    expect(loadDraft()!.exercises['leg-press'].sets).toHaveLength(3);
  });

  it('a typed weight shows on the row; the working set done with the warm-ups left is a done row', async () => {
    await openDay();
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '90');
    await expand('chest-press');
    expect(screen.getByTestId('row-weight-leg-press')).toHaveTextContent('90 lb');
    // The working set done, the warm-up sets not: warm-ups never hold a lift (QA 2's audit), so the
    // day moves on and the row reads "1 of 1 · 90 lb" with the check, in the fold of done lifts.
    await expand('leg-press');
    // Set 1: at 90 lb leg press has two warm-ups (45 × 8 → 65 × 4, warm-up ramp), rows 0 and 1.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-2'));
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    expect(openSlots()).toEqual(['chest-press']);
    await fireEvent.press(screen.getByTestId('fold-done'));
    const row = screen.getByTestId('row-leg-press');
    expect(within(row).getByText(fmt('lift.row.done', { machine: 'Leg press', n: 1, sets: 1, weight: '90 lb' }))).toBeOnTheScreen();
    expect(within(row).queryByText('check_circle', { includeHiddenElements: true })).not.toBeNull();
  });

  it('QA: an assisted move done at 0 says "no help" on its row, never "0 lb of help"', async () => {
    const view = await openDay();
    await act(async () => view.unmount());
    const d = loadDraft()!;
    const x = d.exercises['lat-pulldown'];
    saveDraft({
      ...d,
      exercises: {
        ...d.exercises,
        'lat-pulldown': { ...x, exercise: 'assisted-pullup', weightText: '0', sets: x.sets.map((st) => ({ ...st, done: true })) },
      },
    });
    await openDay();
    const row = await doneRow('lat-pulldown');
    const n = x.sets.filter((st) => !st.warmup).length;
    const name = row.props.accessibilityLabel.split(',')[0];
    expect(within(row).getByText(fmt('lift.row.done', { machine: name, n, sets: n, weight: copy['lift.help.none'] }))).toBeOnTheScreen();
    expect(within(row).queryByText(/0 lb of help/)).toBeNull();
    // Some help still reads "{weight} of help".
    await act(async () => screen.unmount());
    saveDraft({ ...loadDraft()!, exercises: { ...loadDraft()!.exercises, 'lat-pulldown': { ...loadDraft()!.exercises['lat-pulldown'], weightText: '20' } } });
    await openDay();
    expect(within(await doneRow('lat-pulldown')).getByText(new RegExp(`· ${fmt('lift.help', { weight: '20 lb' })}$`))).toBeOnTheScreen();
  });

  it('keeps the visible content in place: maintainVisibleContentPosition, with every card a direct child', async () => {
    await openDay();
    const list = screen.getByTestId('gym-day-list');
    expect(list.props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    const content = (list.children as El[])[0];
    for (const el of screen.getAllByTestId(/^machine-/)) expect(el.parent).toBe(content);
    expect(screen.getByTestId('warmup-card').parent).toBe(content);
    expect(screen.getByTestId('finisher-card').parent).toBe(content);
  });
});

describe('D. compact rest bar', () => {
  it.each(SIZES)('at %s: the countdown, "of" and "Next", +30 s and Skip, wrapping and never clipped', async (_n, size, fontScale) => {
    setDims({ ...size, fontScale });
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(fontScale);
    await openDay();
    await finishSlot('leg-press');
    const bar = screen.getByTestId('rest-panel');
    expect(flat(bar)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    if (size.width < 600) {
      // The cover's one-row bar (task COVER; coverLayout.test.tsx has the rest of it).
      expectNoClipping(bar);
      const time = within(bar).getByTestId('rest-remaining');
      expect(time.props.children).toBe('1:30');
      expect(time.props.accessibilityLiveRegion).toBe('polite');
      expect(time.props.accessibilityLabel).toBe(fmt('rest.bar.a11y', { 'm:ss': '1:30', total: '1:30', exercise: 'Chest press' }));
      expect(within(bar).getByTestId('rest-next')).toHaveTextContent(' · Next: Chest press');
      const skip = within(bar).getByTestId('rest-skip');
      expect(skip).toHaveTextContent(copy['rest.bar.skip.short']);
      expect(skip.props.accessibilityLabel).toBe(copy['rest.bar.skip.a11y']);
      for (const b of [within(bar).getByTestId('rest-add'), skip]) expect(flat(b).minHeight).toBeGreaterThanOrEqual(48);
      await fireEvent.press(within(bar).getByTestId('rest-add'));
      expect(screen.getByTestId('rest-remaining').props.children).toBe('2:00');
      await advance(1_000);
      expect(screen.getByTestId('rest-remaining').props.children).toBe('1:59');
      return;
    }
    expect(bar.props.accessibilityLiveRegion).toBe('polite');
    expectNoClipping(bar);
    const time = within(bar).getByTestId('rest-remaining');
    expect(time.props.children).toBe('1:30');
    expect(time.props.maxFontSizeMultiplier).toBe(1.6);
    expect(flat(time).fontSize).toBe(88);
    expect(time.props.accessibilityLabel).toBe(fmt('rest.bar.a11y', { 'm:ss': '1:30', total: '1:30', exercise: 'Chest press' }));
    expect(within(bar).getByText(copy['rest.bar.title'].toUpperCase())).toBeOnTheScreen();
    expect(within(bar).getByText('of 1:30 · Next: Chest press')).toBeOnTheScreen();
    // The words keep 96 dp per unit of font scale, so at 200% they go under the time rather than break a name.
    expect(flat(within(bar).getByTestId('rest-meta')).minWidth).toBe(96 * fontScale);
    expect(within(bar).getByTestId('rest-add')).toHaveTextContent(copy['rest.bar.add']);
    const skip = within(bar).getByTestId('rest-skip');
    expect(skip).toHaveTextContent(copy['rest.bar.skip']);
    expect(skip.props.accessibilityLabel).toBe(copy['rest.bar.skip.a11y']);
    for (const b of [within(bar).getByTestId('rest-add'), skip]) expect(flat(b).minHeight).toBeGreaterThanOrEqual(56);
    // The buttons go under the time as a group when they don't fit beside it (the bar wraps); their
    // words wrap inside them.
    expect(flat(within(bar).getByTestId('rest-buttons'))).toMatchObject({ flexDirection: 'row', flexGrow: 1 });
    // +30 s still extends it; it counts down on its own.
    await fireEvent.press(within(bar).getByTestId('rest-add'));
    expect(screen.getByTestId('rest-remaining').props.children).toBe('2:00');
    await advance(1_000);
    expect(screen.getByTestId('rest-remaining').props.children).toBe('1:59');
  });
});

describe('countdown re-render fix', () => {
  it('the tick re-renders the rest bar only, never the gym day, its rows or the open card', async () => {
    await openDay();
    // Set 1: a working set's 90 s rest (a warm-up's is shorter, warm-up ramp).
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await advance(300);
    const before = mockDims.calls;
    await advance(5_000);
    expect(screen.getByTestId('rest-remaining').props.children).toBe('1:25');
    expect(mockDims.calls).toBe(before);
  });

  it('a running warm-up ticks on its own too', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('warmup-card-start'));
    await advance(300);
    const before = mockDims.calls;
    await advance(5_000);
    expect(screen.getByTestId('warmup-card-remaining').props.children).toBe('4:55');
    expect(mockDims.calls).toBe(before);
  });
});

describe('F. warm-up and finisher as rows', () => {
  it.each(SIZES)('at %s: one row with Start and Mark done; a tap shows the explanation', async (_n, size, fontScale) => {
    setDims({ ...size, fontScale });
    await openDay();
    const warm = screen.getByTestId('warmup-card');
    expectNoClipping(warm);
    const toggle = within(warm).getByTestId('warmup-card-toggle');
    expect(toggle).toHaveTextContent(/Warm-up cardio · 5 min easy treadmill/);
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.queryByTestId('warmup-card-lines')).toBeNull();
    for (const id of ['warmup-card-start', 'warmup-card-done']) expect(flat(within(warm).getByTestId(id)).minHeight).toBeGreaterThanOrEqual(56);
    expect(within(warm).getByTestId('warmup-card-start').props.accessibilityLabel).toBe('Start 5:00');
    expect(within(warm).getByTestId('warmup-card-done').props.accessibilityLabel).toBe(copy['cardio.markDone']);
    await fireEvent.press(toggle);
    expect(within(screen.getByTestId('warmup-card-lines')).getByText(/^5 min easy treadmill\./)).toBeOnTheScreen();
    expect(screen.getByTestId('finisher-card-toggle')).toHaveTextContent(/Finisher · 10 min easy treadmill/);
  });

  it('running shows the countdown and Stop; done reads "Warm-up cardio · done 5 min" with a check', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('warmup-card-start'));
    expect(screen.getByTestId('warmup-card-remaining').props.children).toBe('5:00');
    expect(screen.getByTestId('warmup-card-stop')).toBeOnTheScreen();
    // One line at normal text (task COVER): the words share it with the countdown and the buttons,
    // cut with an ellipsis rather than broken.
    const large = PixelRatio.getFontScale() > 1.3;
    expect(flat(screen.getByTestId('warmup-card-toggle'))).toMatchObject(large ? { width: '100%' } : { flexBasis: 0, minWidth: 0 });
    expect(screen.getByTestId('warmup-card-text').props.numberOfLines).toBe(large ? undefined : 1);
    await advance(5 * 60_000 + 500);
    const warm = screen.getByTestId('warmup-card');
    expect(within(warm).getByText(fmt('warmup.row.done', { min: 5 }))).toBeOnTheScreen();
    expect(within(warm).getByText('check_circle', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.queryByTestId('warmup-card-start')).toBeNull();
    expect(loadDraft()!.warmup.doneMinutes).toBe(5);
  });
});

describe('screen-reader labels after a swap', () => {
  it('controls name the exercise shown; the header and the row also name the machine planned', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    await fireEvent.press(screen.getByTestId('swap-open-leg-press'));
    await fireEvent.press(screen.getByTestId('swap-leg-press-goblet-squat'));
    const shown = 'Goblet squat to a bench';
    const instead = fmt('lift.swap.instead', { machine: 'Leg press' });
    // The header says both, as the visible "Instead of Leg press" line under it does.
    expect(screen.getByTestId('swapped-leg-press')).toHaveTextContent(instead);
    expect(screen.getByTestId('name-leg-press').props.accessibilityLabel).toBe(fmt('lift.card.current.a11y', { machine: `${shown}, ${instead}` }));
    // Every control names the exercise shown, never the machine planned.
    const controls = [
      screen.getByTestId('weight-leg-press').props.accessibilityLabel,
      screen.getByTestId('toggle-leg-press-0').props.accessibilityLabel,
      screen.getByTestId('toggle-leg-press-1').props.accessibilityLabel,
      screen.getByTestId('more-leg-press').props.accessibilityLabel,
      screen.getByLabelText(`${shown} weight down 5 pounds`).props.accessibilityLabel,
      screen.getByLabelText(`${shown} weight up 5 pounds`).props.accessibilityLabel,
    ];
    expect(controls).toEqual([
      `${shown} weight in pounds`,
      `${shown} ${copy['lift.warmupSet']}`,
      `${shown} ${fmt('lift.set', { n: 1 })}`,
      fmt('lift.more.a11y', { machine: shown }),
      `${shown} weight down 5 pounds`,
      `${shown} weight up 5 pounds`,
    ]);
    for (const l of controls) expect(l).not.toMatch(/Leg press/);
    // The weight buttons show their step, so they can't be mistaken for the reps buttons (owner)
    expect(screen.getByLabelText(`${shown} weight up 5 pounds`)).toHaveTextContent('+5');
    expect(screen.getByLabelText(`${shown} weight down 5 pounds`)).toHaveTextContent('−5');
    // Collapsed, the row says both too: "Start {shown} now, instead of Leg press. 1 set." (QA nit on #217).
    await expand('chest-press');
    expect(screen.getByTestId('row-leg-press').props.accessibilityLabel).toBe(
      fmt('lift.row.start.swap.a11y', { machine: shown, planned: 'Leg press', status: '1 set' }),
    );
    expect(within(screen.getByTestId('row-leg-press')).getByText(fmt('lift.row.next', { machine: shown, sets: 1, setsWord: 'set' }))).toBeOnTheScreen();
  });
});

describe('card titles beside the ⋯ button', () => {
  it.each(SIZES)('at %s: the title wraps to two lines at most, ⋯ keeps its column; at large text the title has its own line', async (_n, size, fontScale) => {
    setDims({ ...size, fontScale });
    await openDay();
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    await fireEvent.press(screen.getByTestId('swap-open-leg-press'));
    await fireEvent.press(screen.getByTestId('swap-leg-press-goblet-squat'));
    const title = screen.getByTestId('name-leg-press');
    expect(title).toHaveTextContent('Goblet squat to a bench');
    expect(flat(title)).toMatchObject({ flexShrink: 1, minWidth: 0 });
    // Up to two lines, cut with an ellipsis only past that (QA/PM).
    expect(title.props.numberOfLines).toBe(2);
    expect(title.props.maxFontSizeMultiplier).toBe(1.6);
    const more = screen.getByTestId('more-leg-press');
    expect(flat(more)).toMatchObject({ flexShrink: 0, width: 56 });
    const head = screen.getByTestId('card-head-leg-press');
    expect(more.parent).toBe(head);
    // Its own line at large text, and on the cover, where "Goblet squat to a bench" wouldn't fit in
    // two lines beside Busy and ⋯ (QA/PM); beside them in the wide pane.
    if (fontScale > 1.3 || size.width < 600) expect(title.parent).not.toBe(head);
    else expect(title.parent).toBe(head);
    // The collapsed rows' words shrink and wrap the same way.
    const rowText = screen.getByTestId('row-text-chest-press');
    expect(flat(rowText)).toMatchObject({ flexShrink: 1, minWidth: 0 });
  });
});

describe('an added optional set on the collapsed row', () => {
  it.each(SIZES)('at %s: "+1 optional", then "+1 optional done", in the text and the label, never clipped', async (_n, size, fontScale) => {
    setDims({ ...size, fontScale });
    await openDay();
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '25');
    await finishSlot('leg-press');
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    await expand('chest-press');

    let row = await doneRow('leg-press');
    const added = fmt('lift.row.optional.count', { n: 1 });
    expect(added).toBe('+1 optional');
    const text = fmt('lift.row.optional', { machine: 'Leg press', n: 1, sets: 1, optional: added, weight: '25 lb' });
    expect(text).toBe('Leg press · 1 of 1 · +1 optional · 25 lb');
    expect(within(row).getByText(text)).toBeOnTheScreen();
    // Done keeps its check icon: the state isn't colour alone.
    expect(within(row).getByText('check_circle', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(row.props.accessibilityLabel).toBe(fmt('lift.row.a11y', { machine: 'Leg press', status: '1 of 1 · +1 optional · 25 pounds' }));
    expectNoClipping(row);

    // Ticked: "+1 optional done".
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-2'));
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    await expand('chest-press');
    row = await doneRow('leg-press');
    const doneText = fmt('lift.row.optional', {
      machine: 'Leg press',
      n: 1,
      sets: 1,
      optional: fmt('lift.row.optional.countDone', { n: 1 }),
      weight: '25 lb',
    });
    expect(doneText).toBe('Leg press · 1 of 1 · +1 optional done · 25 lb');
    expect(within(row).getByText(doneText)).toBeOnTheScreen();
    expect(within(row).getByText('check_circle', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(row.props.accessibilityLabel).toBe(fmt('lift.row.a11y', { machine: 'Leg press', status: '1 of 1 · +1 optional done · 25 pounds' }));
    expectNoClipping(row);
  });

  it('a row without an added set is unchanged: no "optional" in its text or label', async () => {
    await openDay();
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '25');
    await finishSlot('leg-press');
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    const row = await doneRow('leg-press');
    expect(within(row).getByText(fmt('lift.row.done', { machine: 'Leg press', n: 1, sets: 1, weight: '25 lb' }))).toBeOnTheScreen();
    expect(row.props.accessibilityLabel).toBe(fmt('lift.row.a11y', { machine: 'Leg press', status: '1 of 1 · 25 pounds' }));
    expect(within(row).queryByText(/optional/)).toBeNull();
  });

  it('with no weight to show: "Leg press · 1 of 1 · +1 optional"', async () => {
    await openDay();
    await finishSlot('leg-press');
    await fireEvent(screen.getByTestId('rest-skip'), 'longPress');
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    await expand('chest-press');
    const row = await doneRow('leg-press');
    expect(within(row).getByText('Leg press · 1 of 1 · +1 optional')).toBeOnTheScreen();
    // The saved draft is the same shape: the added set is one more set row, nothing else.
    expect(loadDraft()!.exercises['leg-press'].sets).toHaveLength(3);
  });
});
