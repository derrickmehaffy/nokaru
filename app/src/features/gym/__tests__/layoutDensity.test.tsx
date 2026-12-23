/**
 * Gym density PR 1 (layout only): the setup text sits behind "How to set up", one compact
 * row per set, the weight as one row that lets a drag scroll, Swap and Do later in a ⋯ menu,
 * and the gym folded into the header once a set is logged. Checked at the 360 dp cover and
 * the 752 dp inner sizes, and at 200% font.
 */
import { Keyboard, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { createGym } from '@/features/gyms/data';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { DRAFT_KEY, loadDraft } from '../draft';

import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { markSetupSeen, SETUP_SEEN_KEY, setupSeen } from '../setupSeen';

/** Open a collapsed exercise (gym density A): tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  // A finished lift on the cover is folded into one row (task QW): show them first.
  const fold = screen.queryByTestId('fold-done');
  if (!screen.queryByTestId(`row-${slot}`) && fold && fold.props.accessibilityState?.expanded !== true) await fireEvent.press(fold);
  const row = screen.queryByTestId(`row-${slot}`);
  if (row) await fireEvent.press(row);
}


jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

// A reactive stand-in for useWindowDimensions: the width and the font scale change per test.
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
const SIZES = [
  ['cover 360', COVER, 1],
  ['inner 752', INNER, 1],
  ['cover 360 at 200%', COVER, 2],
  ['inner 752 at 200%', INNER, 2],
] as const;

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

/** Finish, with sets left: it asks in the app's own sheet (ConfirmSheet), and Finish there saves. */
async function finishAndSave() {
  await fireEvent.press(screen.getByTestId('finish-save'));
  await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
}

describe('B. setup behind "How to set up"', () => {
  // Task COVER: closed by default, the first time too (open, it pushed the sets off the cover); the
  // first time, the toggle says so.
  it('the setup starts closed the first time too, and its toggle says it is the first time', async () => {
    await openDay();
    await expand('leg-press');
    const toggle = screen.getByTestId('howto-leg-press');
    expect(within(toggle).getByText(copy['lift.howTo.collapsed.first'])).toBeOnTheScreen();
    expect(toggle.props.accessibilityLabel).toBe(copy['lift.howTo.collapsed.first']);
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
    expect(toggle.props.accessibilityHint).toBe(fmt('lift.howTo.a11y.hint', { machine: 'Leg press' }));
    expect(screen.queryByTestId('setup-leg-press')).toBeNull();
    // How to pick a weight the first time stays in view, under the plan line.
    expect(screen.getByTestId('first-time-leg-press')).toHaveTextContent(copy['lift.firstTime.loaded']);
    // It opens and closes again on a tap.
    await fireEvent.press(toggle);
    await expand('leg-press');
    const setup = screen.getByTestId('setup-leg-press');
    expect(within(screen.getByTestId('howto-leg-press')).getByText(copy['lift.howTo.expanded'])).toBeOnTheScreen();
    expect(within(setup).getByTestId('warmup-note-leg-press')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('howto-leg-press'));
    expect(screen.queryByTestId('setup-leg-press')).toBeNull();
  });

  it('after a saved session the setup is collapsed, and a tap shows it', async () => {
    const view = await openDay();
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await finishAndSave();
    expect(screen.getByTestId('gym-summary')).toBeOnTheScreen();
    // Every exercise this session showed is now seen (the variants, as the cards named them).
    expect([...setupSeen()].sort()).toEqual(
      ['chest-press', 'lat-pulldown', 'leg-press', 'seated-leg-curl', 'seated-row', 'shoulder-press'].sort(),
    );
    await view.unmount();

    await openDay();
    expect(screen.queryByTestId('setup-leg-press')).toBeNull();
    await expand('leg-press');
    const toggle = screen.getByTestId('howto-leg-press');
    expect(within(toggle).getByText(copy['lift.howTo.collapsed'])).toBeOnTheScreen();
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(toggle);
    await expand('leg-press');
    expect(screen.getByTestId('setup-leg-press')).toBeOnTheScreen();
  });

  it('a discarded first visit still says first time', async () => {
    const view = await openDay();
    await fireEvent.press(screen.getByTestId('discard'));
    // The sheet's Discard is press and hold (Hold to finish's pattern): a full hold, then release.
    await fireEvent(screen.getByTestId('discard-yes'), 'pressIn');
    await fireEvent(screen.getByTestId('discard-yes'), 'longPress');
    await fireEvent(screen.getByTestId('discard-yes'), 'pressOut');
    expect(setupSeen().size).toBe(0);
    await view.unmount();
    await openDay();
    await expand('leg-press');
    expect(screen.getByTestId('howto-leg-press').props.accessibilityLabel).toBe(copy['lift.howTo.collapsed.first']);
  });

  it('a seen exercise says plain "How to set up"; one not seen yet says first time; both start closed', async () => {
    markSetupSeen(['leg-press']);
    await openDay();
    expect(screen.queryByTestId('setup-leg-press')).toBeNull();
    expect(screen.getByTestId('howto-leg-press').props.accessibilityLabel).toBe(copy['lift.howTo.collapsed']);
    await expand('chest-press');
    expect(screen.queryByTestId('setup-chest-press')).toBeNull();
    expect(screen.getByTestId('howto-chest-press').props.accessibilityLabel).toBe(copy['lift.howTo.collapsed.first']);
  });

  it('the seen set is one device-only key holding exercise ids, and bad JSON reads as empty', () => {
    markSetupSeen(['leg-press', 'chest-press']);
    markSetupSeen(['leg-press']);
    expect(JSON.parse(Storage.getItemSync(SETUP_SEEN_KEY)!).sort()).toEqual(['chest-press', 'leg-press']);
    Storage.setItemSync(SETUP_SEEN_KEY, '{not json');
    expect(setupSeen().size).toBe(0);
    Storage.setItemSync(SETUP_SEEN_KEY, '{"a":1}');
    expect(setupSeen().size).toBe(0);
  });
});

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;

/** The host elements strictly between `el` and its ancestor `stop`. */
function between(el: El, stop: El): El[] {
  const out: El[] = [];
  let p = el.parent as El | null;
  while (p && p !== stop) {
    out.push(p);
    p = p.parent as El | null;
  }
  if (!p) throw new Error('not a descendant');
  return out;
}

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

function expectTarget(el: El) {
  const s = flat(el);
  expect(s.minHeight).toBeGreaterThanOrEqual(56);
  expect(s.minWidth).toBeGreaterThanOrEqual(56);
}

describe('C. one compact row per set, and the weight in one row', () => {
  it.each(SIZES)('at %s every set (warm-up, working, optional) is one row that wraps, never clips', async (_name, size, fontScale) => {
    setDims({ ...size, fontScale });
    await openDay();
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    const rows = screen.getAllByTestId(/^set-leg-press-\d+$/);
    expect(rows).toHaveLength(3);
    for (const [i, row] of rows.entries()) {
      expect(flat(row)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
      expectNoClipping(row);
      const toggle = within(row).getByTestId(`toggle-leg-press-${i}`);
      expectTarget(toggle);
      if (i === 0) {
        // The warm-ups' row (warm-up ramp): its numbers (≥ 48 dp, they open the warm-up sheet) and
        // tick on one line of targets that never wraps, at least as tall as a set row's controls.
        const targets = within(row).getByTestId('warmup-targets-leg-press');
        expect(toggle.parent).toBe(targets);
        expect(flat(targets)).toMatchObject({ flexDirection: 'row', flexWrap: 'nowrap', minHeight: 56 });
        const value = within(row).getByTestId('warmup-adjust-leg-press-0');
        expect(flat(value).minHeight).toBeGreaterThanOrEqual(48);
        expect(flat(value).minWidth).toBeGreaterThanOrEqual(48);
        expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
        continue;
      }
      // The done button sits in the set's row itself, beside the reps stepper (no column between).
      expect(toggle.parent).toBe(row);
      const setName = fmt('lift.set', { n: i });
      for (const dir of ['down', 'up'] as const) {
        // The lift, the set and its count (deep dive, small gym items)
        const reps = Number(within(row).getByTestId(`reps-leg-press-${i}`).props.children);
        const btn = within(row).getByLabelText(fmt(dir === 'down' ? 'lift.reps.down.a11y' : 'lift.reps.up.a11y', { machine: 'Leg press', set: setName, reps }));
        expectTarget(btn);
        for (const v of between(btn, row)) expect(flat(v).flexDirection).toBe('row');
      }
      // The reps value: headline size, capped at 1.6× like every gym numeral.
      const reps = within(row).getByTestId(`reps-leg-press-${i}`);
      expect(flat(reps).fontSize).toBe(26);
      expect(reps.props.maxFontSizeMultiplier).toBe(1.6);
      // State in words for screen readers and by icon on screen, never colour alone.
      expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
      expect(within(toggle).getByText('radio_button_unchecked', { includeHiddenElements: true })).toBeOnTheScreen();
      // Large text: the set's name takes its own line, so the controls keep their size.
      const label = within(row).getByTestId(`set-label-leg-press-${i}`);
      expect(flat(label).width === '100%').toBe(fontScale > 1.3);
    }
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await expand('leg-press');
    const ticked = screen.getByTestId('toggle-leg-press-1');
    expect(ticked.props.accessibilityState).toMatchObject({ checked: true });
    expect(within(ticked).getByText('check_circle', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it.each(SIZES)('at %s the weight is one row with its label inline', async (_name, size, fontScale) => {
    setDims({ ...size, fontScale });
    await openDay();
    await expand('chest-press');
    const row = screen.getByTestId('weight-row-chest-press');
    expect(flat(row)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    expectNoClipping(row);
    // The label's first line (a second says what the number means, 1.9.1)
    expect(within(row).getByText(fmt('lift.weight', { unit: 'lb' }), { exact: false })).toBeOnTheScreen();
    await expand('chest-press');
    expect(within(row).getByTestId('weight-chest-press')).toBeOnTheScreen();
    for (const dir of ['down', 'up']) expectTarget(within(row).getByLabelText(`Chest press weight ${dir} 5 pounds`));
    await expand('chest-press');
    const input = within(row).getByTestId('weight-chest-press');
    expect(input.props.maxFontSizeMultiplier).toBe(1.6);
    expect(flat(input).minHeight).toBeGreaterThanOrEqual(56);
  });
});

describe('the weight lets a drag scroll the list', () => {
  it.each([
    ['cover 360', COVER],
    ['inner 752', INNER],
  ] as const)('at %s a drag that starts on the weight reaches the list; a tap edits it', async (_name, size) => {
    setDims({ ...size, fontScale: 1 });
    const keyboardHidden: (() => void)[] = [];
    jest.spyOn(Keyboard, 'addListener').mockImplementation((type, listener) => {
      if (type === 'keyboardDidHide') keyboardHidden.push(listener as () => void);
      return { remove: jest.fn() } as never;
    });
    await openDay();
    await expand('chest-press');
    const input = screen.getByTestId('weight-chest-press');
    // Not editing: the View around the field takes no touches for it (an Android text field keeps
    // a drag that starts on it, and only a native view group honours pointerEvents), so the touch
    // lands on its tap target, a Pressable that hands a drag to the ScrollView.
    await expand('chest-press');
    const field = screen.getByTestId('weight-field-chest-press');
    expect(input.parent).toBe(field);
    expect(field.props.pointerEvents).toBe('none');
    await expand('chest-press');
    const tap = screen.getByTestId('weight-tap-chest-press');
    between(field, tap); // the field sits inside its tap target
    expect(tap.props.onResponderTerminationRequest?.()).toBe(true);
    expect(tap.props.onStartShouldSetResponder?.()).toBe(true);
    // The list itself still scrolls from there (the ScrollView is the tap target's ancestor). On the
    // inner screen the card is in the right pane, which scrolls on its own (gym density H).
    const list = screen.getByTestId(size === INNER ? 'gym-pane-scroll' : 'gym-day-list');
    between(tap, list);
    await fireEvent.scroll(list, { nativeEvent: { contentOffset: { y: 400 } } });
    // A tap makes it the field (focused, takes touches) and leaving it hands touches back.
    await expand('chest-press');
    const fieldEvents = () => screen.getByTestId('weight-field-chest-press').props.pointerEvents;
    await fireEvent.press(tap);
    expect(fieldEvents()).toBe('auto');
    await expand('chest-press');
    expect(screen.getByTestId('weight-chest-press').props.autoFocus).toBe(true);
    await expand('chest-press');
    await fireEvent(screen.getByTestId('weight-chest-press'), 'blur');
    expect(fieldEvents()).toBe('none');
    // Back closes the keyboard but leaves an Android field focused: touches go back to the list too.
    await fireEvent.press(tap);
    expect(fieldEvents()).toBe('auto');
    expect(keyboardHidden.length).toBeGreaterThan(0);
    await act(async () => {
      keyboardHidden.at(-1)?.();
    });
    expect(fieldEvents()).toBe('none');
    // Typing still edits the weight, as before.
    await expand('chest-press');
    await fireEvent.changeText(screen.getByTestId('weight-chest-press'), '42.5');
    await expand('chest-press');
    expect(screen.getByTestId('weight-chest-press').props.value).toBe('42.5');
  });
});

describe('E. Swap and Do later in the card ⋯ menu', () => {
  const openMore = async (slot: string) => {
    await expand(slot);
    await fireEvent.press(screen.getByTestId(`more-${slot}`));
    return screen.getByTestId(`more-menu-${slot}-panel`);
  };

  it.each([
    ['cover 360', COVER, 'bottom'],
    ['inner 752', INNER, 'anchored'],
  ] as const)('at %s ⋯ opens a menu whose Swap opens the swap sheet', async (_name, size, mode) => {
    setDims({ ...size, fontScale: 1 });
    await openDay();
    // The old underlined link is gone; the ⋯ button has a name and a 56 dp target.
    expect(screen.queryByText(copy['lift.swap'])).toBeNull();
    await expand('chest-press');
    const more = screen.getByTestId('more-chest-press');
    expect(more.props.accessibilityLabel).toBe(fmt('lift.more.a11y', { machine: 'Chest press' }));
    expectTarget(more);
    const menu = await openMore('chest-press');
    if (mode === 'anchored') expect(flat(menu).width).toBe(280);
    else expect(flat(menu)).toMatchObject({ left: 0, right: 0, bottom: 0 });
    const swap = within(menu).getByTestId('swap-open-chest-press');
    expect(within(swap).getByText(copy['lift.more.swap'])).toBeOnTheScreen();
    expect(swap.props.accessibilityHint).toBe(copy['lift.more.swap.a11y.hint']);
    const later = within(menu).getByTestId('more-later-chest-press');
    expect(within(later).getByText(copy['lift.more.later'])).toBeOnTheScreen();
    expect(later.props.accessibilityHint).toBe(fmt('lift.more.later.a11y.hint', { machine: 'Chest press' }));
    expectTarget(swap);
    expectTarget(later);
    await fireEvent.press(swap);
    expect(screen.queryByTestId('more-menu-chest-press-panel')).toBeNull();
    expect(screen.getAllByTestId('swap-sheet-chest-press').length).toBeGreaterThan(0);
  });

  it('Close menu closes it without a change', async () => {
    await openDay();
    const menu = await openMore('leg-press');
    await fireEvent.press(within(menu).getByRole('button', { name: copy['lift.more.close'] }));
    expect(screen.queryByTestId('more-menu-leg-press-panel')).toBeNull();
    expect(loadDraft()?.order ?? null).toBeNull();
  });

  it('Do later in the menu moves the exercise to the end, as the swap sheet does', async () => {
    await openDay();
    const menu = await openMore('leg-press');
    await fireEvent.press(within(menu).getByTestId('more-later-leg-press'));
    expect(screen.queryByTestId('more-menu-leg-press-panel')).toBeNull();
    const order = screen.getAllByTestId(/^machine-/).map((c) => String(c.props.testID).replace('machine-', ''));
    expect(order).toEqual(['chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press', 'leg-press']);
  });

  it('a logged set: the menu opens the sheet with "Do the rest on…" (#992), Wait and Do later', async () => {
    await openDay();
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    const menu = await openMore('chest-press');
    await fireEvent.press(within(menu).getByTestId('swap-open-chest-press'));
    expect(screen.getByTestId('swap-logged')).toBeOnTheScreen();
    expect(screen.getByTestId('swap-wait')).toBeOnTheScreen();
    // No reason chips: the logged set stays; the list is for the rest
    expect(screen.queryByTestId('swap-reason-busy')).toBeNull();
  });
});

describe('G. the gym folds into the session line once a set is logged', () => {
  it.each(SIZES)('at %s: the chip until the first set; it stays put, read-only, for that visit, then "· At {gym}" in the header; a tap says why it is set', async (_name, size, fontScale) => {
    setDims({ ...size, fontScale });
    createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true });
    const view = await openDay();
    // Session 1 is week 1: about 40 min (estimateMinutes, as the plan preview says).
    const sub = fmt('gym.header.sub', { min: 40, n: 6, liftWord: 'lifts' });
    expect(screen.getByTestId('gym-header-sub')).toHaveTextContent(sub, { exact: true });
    expect(screen.getByTestId('gym-chip')).toBeOnTheScreen();
    expect(screen.queryByTestId('gym-header-gym')).toBeNull();

    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    // Task GD4: the first set doesn't take the chip out from under the finger (that moved every row
    // up as the rest started). It stays where it was, read-only (no chevron; a tap says why).
    const chip = screen.getByTestId('gym-chip');
    expect(chip.props.accessibilityHint).toBe(copy['session.gym.locked']);
    expect(within(chip).queryByText('expand_more', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('gym-header-sub')).toHaveTextContent(sub, { exact: true });
    expect(screen.queryByTestId('gym-header-gym')).toBeNull();
    await fireEvent.press(chip);
    expect(screen.getByTestId('gym-locked-hint')).toHaveTextContent(copy['session.gym.locked']);
    expect(screen.queryByTestId('gym-picker-panel')).toBeNull();
    await act(async () => view.unmount());

    // The next visit opens with a set logged: the gym is named in the header (or tops the list at large text).
    await openDay();
    expect(screen.queryByTestId('gym-chip')).toBeNull();
    const at = screen.getByTestId('gym-header-gym');
    if (fontScale > 1.3) {
      // Large text: the fixed header doesn't grow; the gym's line tops the list instead.
      expect(screen.getByTestId('gym-header-sub')).toHaveTextContent(sub, { exact: true });
      expect(at).toHaveTextContent('At Downtown', { exact: true });
      between(at, screen.getByTestId('gym-day-list'));
    } else {
      expect(screen.getByTestId('gym-header-sub')).toHaveTextContent(`${sub} · At Downtown`, { exact: true });
    }
    // Task COVER: the session line and the gym are in the strip at the top of the list, either way.
    between(at, screen.getByTestId('gym-strip'));
    expect(at.props.accessibilityHint).toBe(copy['session.gym.locked']);
    expectNoClipping(at);
    expect(screen.queryByTestId('gym-locked-hint')).toBeNull();
    await fireEvent.press(screen.getByTestId('gym-header-gym'));
    expect(screen.getByTestId('gym-locked-hint')).toHaveTextContent(copy['session.gym.locked']);
    expect(screen.queryByTestId('gym-picker-panel')).toBeNull();
    // The stop-signs line stays, word for word, as the top bar button's spoken hint (task COVER).
    expect(screen.getByTestId('stop-signs-button').props.accessibilityHint).toBe(copy['stop.summary']);
    // Unticking the only set unlocks the gym again: the chip comes back.
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    expect(screen.getByTestId('gym-chip')).toBeOnTheScreen();
    expect(screen.getByTestId('gym-header-sub')).toHaveTextContent(sub, { exact: true });
  });
});

