/**
 * Weight per set on the gym day, through the real taps: the weight on a set's row, its sheet at
 * screen level (never inside the card, COMMON §3), − / +, a typed value, "Use for the sets after
 * this", the warm-up row's menu (Make it a working set, Remove this warm-up), and the saved session.
 *
 * Jest has no layout engine (see coverLayout.test.tsx): Set 1's place on the cover is checked by
 * what sits above it and by the row's structure (warmupScreen.test.tsx and layoutDensity hold the
 * guards; the row here adds no line: the weight lives in the label's column at 1×).
 */
import { act } from 'react';
import { DeviceEventEmitter, PixelRatio, StyleSheet } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { MAX_SETS_PER_LIFT } from '@nokaru/shared';
import { DRAFT_KEY, loadDraft, warmupToWorking } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { labelSlop } from '../SetRowParts';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { sessionById } from '../reviewData';
import { SETUP_SEEN_KEY } from '../setupSeen';
import { MIN_TARGET } from '../ui';
import { resetWarmupModeCache, WARMUP_SETS_KEY } from '../warmupSetting';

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

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 1 });
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(SETUP_SEEN_KEY);
  Storage.removeItemSync(WARMUP_SETS_KEY);
  resetWarmupModeCache();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(WARMUP_SETS_KEY);
  resetWarmupModeCache();
});

async function openDay() {
  const m = mockDims.value;
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 48 } }}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const textOf = (el: El): string =>
  ((el.children ?? []) as (El | string)[]).map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
function descendants(el: El): El[] {
  const kids = ((el.children ?? []) as (El | string)[]).filter((c): c is El => typeof c === 'object');
  return kids.flatMap((c) => [c, ...descendants(c)]);
}
/** Finish, with sets left: it asks in the app's own sheet (ConfirmSheet), and Finish there saves. */
async function finishAndSave() {
  await fireEvent.press(screen.getByTestId('finish-save'));
  await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
}
const legs = () => loadDraft()!.exercises['leg-press'];
const typeWeight = (w: string) => fireEvent.changeText(screen.getByTestId('weight-leg-press'), w);
/** The card's row index of working set `n` (warm-up rows come first). */
const rowOf = (n: number) => legs().sets.findIndex((s) => !s.warmup && s.setIndex === n);
/** Week 1 plans one working set: "+ 2nd set" adds Set 2, as the user would. */
const addSet = () => fireEvent.press(screen.getByTestId('add-set-leg-press'));
const weightOn = (row: number) => textOf(screen.getByTestId(`row-weight-value-leg-press-${row}`));

describe('the weight on a set row', () => {
  it('"Set 2 · 90 lb": in the label\'s column, a 48 dp target, spoken with its action', async () => {
    await openDay();
    await typeWeight('90');
    await addSet();
    const r2 = rowOf(2);
    const row = screen.getByTestId(`set-leg-press-${r2}`);
    const btn = within(row).getByTestId(`row-weight-leg-press-${r2}`);
    expect(within(btn).getByTestId(`set-label-leg-press-${r2}`)).toHaveTextContent(/^Set 2/);
    expect(weightOn(r2)).toBe('90 lb');
    expect(btn.props.accessibilityLabel).toBe('Set 2, 90 pounds, change weight');
    expect(btn.props.accessibilityRole).toBe('button');
    expect(flat(btn)).toMatchObject({ flex: 1, minWidth: 60, minHeight: MIN_TARGET });
    // The row's controls are unchanged: the reps stepper and the tick sit in the row itself.
    expect(screen.getByTestId(`toggle-leg-press-${r2}`).parent).toBe(row);
    // The lift's weight flows to every working set that wasn't changed.
    await typeWeight('100');
    expect(weightOn(rowOf(1))).toBe('100 lb');
    expect(weightOn(rowOf(2))).toBe('100 lb');
  });

  it("at large text the name keeps its own line and the weight leads the controls' line", async () => {
    setDims({ ...COVER, fontScale: 2 });
    await openDay();
    await typeWeight('90');
    const r1 = rowOf(1);
    const row = screen.getByTestId(`set-leg-press-${r1}`);
    expect(flat(within(row).getByTestId(`set-label-leg-press-${r1}`)).width).toBe('100%');
    const btn = within(row).getByTestId(`row-weight-leg-press-${r1}`);
    expect(btn.parent).toBe(row);
    expect(flat(btn)).toMatchObject({ minHeight: MIN_TARGET, minWidth: MIN_TARGET });
    expect(within(btn).queryByTestId(`set-label-leg-press-${r1}`)).toBeNull();
  });
});

describe("a set's weight sheet", () => {
  it("changes Set 2 only, from the screen level: − / +, typed, and the other sets keep the lift's weight", async () => {
    await openDay();
    await typeWeight('90');
    await addSet();
    const r2 = rowOf(2);
    await fireEvent.press(screen.getByTestId(`row-weight-leg-press-${r2}`));
    const body = screen.getByTestId('set-weight-sheet-body');
    // Mounted at screen level, never inside the card (COMMON §3).
    expect(descendants(screen.getByTestId('machine-leg-press'))).not.toContain(body);
    expect(screen.getByTestId('set-weight-sheet-title')).toHaveTextContent('Leg press · Set 2');
    expect(screen.getByTestId('set-weight-sheet-note')).toHaveTextContent("Changes this set only. The lift's weight stays 90 lb.");
    await fireEvent.press(within(body).getByLabelText('Set 2 weight down 5 pounds'));
    await fireEvent.press(within(body).getByLabelText('Set 2 weight down 5 pounds'));
    expect(screen.getByTestId('set-weight-sheet-field').props.value).toBe('80');
    expect(legs().sets[r2]).toMatchObject({ weight: 80, adjusted: true });
    await fireEvent.changeText(screen.getByTestId('set-weight-sheet-field'), '82.5');
    expect(legs().sets[r2]).toMatchObject({ weight: 82.5, adjusted: true });
    await fireEvent.press(screen.getByTestId('set-weight-sheet-done'));
    expect(screen.queryByTestId('set-weight-sheet-body')).toBeNull();
    expect(weightOn(r2)).toBe('82.5 lb');
    expect(weightOn(rowOf(1))).toBe('90 lb');
    expect(legs().weightText).toBe('90');
    // A later lift change leaves Set 2 alone.
    await typeWeight('95');
    expect(weightOn(r2)).toBe('82.5 lb');
    expect(weightOn(rowOf(1))).toBe('95 lb');
  });

  it('"Use for the sets after this": one tap, the sets after it that aren\'t done, then it closes', async () => {
    await openDay();
    await typeWeight('90');
    await addSet();
    const n = legs().sets.filter((s) => !s.warmup).length;
    expect(n).toBeGreaterThanOrEqual(2);
    // Set 1 done at 90 first: it never changes by itself.
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${rowOf(1)}`));
    await fireEvent.press(screen.getByTestId(`row-weight-leg-press-${rowOf(1)}`));
    await fireEvent.press(within(screen.getByTestId('set-weight-sheet-body')).getByLabelText('Set 1 weight up 5 pounds'));
    // Set 1 changed on its own to 95 (a done set changes when the user changes it).
    expect(legs().sets[rowOf(1)]).toMatchObject({ weight: 95, done: true });
    await fireEvent.press(screen.getByTestId('set-weight-sheet-use-after'));
    expect(screen.queryByTestId('set-weight-sheet-body')).toBeNull();
    for (let k = 2; k <= n; k++) expect(weightOn(rowOf(k))).toBe('95 lb');
    // The last set has none after it: no button.
    await fireEvent.press(screen.getByTestId(`row-weight-leg-press-${rowOf(n)}`));
    expect(screen.queryByTestId('set-weight-sheet-use-after')).toBeNull();
  });
});

describe('warm-up rows', () => {
  it('the warm-up sheet: a typed weight and "Use for the sets after this" (the owner\'s case, saved as 90)', async () => {
    await openDay();
    await typeWeight('90');
    expect(textOf(screen.getByTestId('warmup-value-leg-press-0'))).toBe('45 × 8');
    await fireEvent.press(screen.getByTestId('warmup-adjust-leg-press-0'));
    await fireEvent.changeText(screen.getByTestId('warmup-sheet-weight'), '90');
    expect(legs().sets[0]).toMatchObject({ weight: 90, adjusted: true });
    expect(screen.getByTestId('warmup-sheet-use-after')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('warmup-sheet-done'));
    expect(textOf(screen.getByTestId('warmup-value-leg-press-0'))).toBe('90 × 8');
    // Ticked and saved: the warm-up is 90, not the 45 suggestion.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${rowOf(1)}`));
    const clientId = loadDraft()!.clientId;
    await finishAndSave();
    const saved = sessionById(db, clientId)!.sets.filter((s) => s.exerciseId === 'leg-press');
    expect(saved.find((s) => s.warmup && s.setIndex === 0)).toMatchObject({ weight: 90, done: true });
    expect(saved.filter((s) => !s.warmup).every((s) => s.weight === 90)).toBe(true);
  });

  it(`at ${MAX_SETS_PER_LIFT} working sets, a warm-up can't become one more: no Make it a working set, and warmupToWorking keeps it (Security on #811)`, async () => {
    await openDay();
    await typeWeight('30');
    const working = () => legs().sets.filter((s) => !s.warmup).length;
    while (working() < MAX_SETS_PER_LIFT) await addSet();
    expect(working()).toBe(MAX_SETS_PER_LIFT);
    await fireEvent.press(screen.getByTestId('warmup-more-leg-press'));
    const menu = screen.getByTestId('warmup-menu-leg-press-panel');
    expect(within(menu).queryByTestId('warmup-working-leg-press-1')).toBeNull();
    // Remove this warm-up is still there
    expect(within(menu).getByTestId('warmup-remove-leg-press-1')).toBeOnTheScreen();
    const x = legs();
    expect(warmupToWorking(x, x.sets.findIndex((s) => s.warmup), 30)).toBe(x);
  });

  it('⋯ › Make it a working set: Set 1 at its weight, the 45 s rest kept, saved warmup:false', async () => {
    await openDay();
    await typeWeight('30');
    const before = legs().sets.filter((s) => !s.warmup).length;
    // One warm-up (no ramp at 30): its 45 s rest starts on the tick.
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(screen.getByTestId('rest-remaining').props.children).toBe('0:45');
    const more = screen.getByTestId('warmup-more-leg-press');
    expect(more.props.accessibilityLabel).toBe('Leg press warm-up, more options');
    // The label's place: as wide and tall as the label was, so the row is unchanged.
    expect(flat(more)).toMatchObject({ flex: 1, minWidth: 60, minHeight: MIN_TARGET });
    await fireEvent.press(more);
    const menu = screen.getByTestId('warmup-menu-leg-press-panel');
    expect(descendants(screen.getByTestId('machine-leg-press'))).not.toContain(menu);
    expect(within(menu).getByText('Remove this warm-up')).toBeOnTheScreen();
    await fireEvent.press(within(menu).getByTestId('warmup-working-leg-press-1'));
    expect(screen.queryByTestId('warmup-menu-leg-press-panel')).toBeNull();
    // No warm-up row; Set 1 is the made set (15, done), the others moved up one.
    expect(screen.queryByTestId('warmup-targets-leg-press')).toBeNull();
    expect(legs().sets.map((s) => [s.warmup, s.setIndex])).toEqual(Array.from({ length: before + 1 }, (_, i) => [false, i + 1]));
    expect(legs().sets[0]).toMatchObject({ weight: 15, done: true, reps: 8 });
    expect(screen.getByTestId('set-label-leg-press-0')).toHaveTextContent('Set 1');
    expect(weightOn(0)).toBe('15 lb');
    expect(weightOn(1)).toBe('30 lb');
    // The running rest is the one its tick started: unchanged.
    expect(screen.getByTestId('rest-remaining').props.children).toBe('0:45');
    // No warm-up comes back (the lift's weight changes, the rows stay as left).
    await typeWeight('100');
    expect(screen.queryByTestId('warmup-targets-leg-press')).toBeNull();
    const clientId = loadDraft()!.clientId;
    await finishAndSave();
    const saved = sessionById(db, clientId)!.sets.filter((s) => s.exerciseId === 'leg-press');
    expect(saved[0]).toMatchObject({ warmup: false, setIndex: 1, weight: 15, done: true, reps: 8 });
    expect(saved.every((s) => !s.warmup)).toBe(true);
  });

  it('⋯ with two warm-ups names each; Remove takes that one away and it stays away', async () => {
    await openDay();
    await typeWeight('100');
    await fireEvent.press(screen.getByTestId('warmup-more-leg-press'));
    const menu = screen.getByTestId('warmup-menu-leg-press-panel');
    expect(within(menu).getByText('Make warm-up 2 a working set')).toBeOnTheScreen();
    await fireEvent.press(within(menu).getByTestId('warmup-remove-leg-press-2'));
    expect(legs().sets.filter((s) => s.warmup)).toHaveLength(1);
    expect(screen.queryByTestId('warmup-adjust-leg-press-1')).toBeNull();
    expect(textOf(screen.getByTestId('warmup-value-leg-press-0'))).toBe('50 × 8');
    await typeWeight('120');
    expect(legs().sets.filter((s) => s.warmup)).toHaveLength(1);
    expect(textOf(screen.getByTestId('warmup-value-leg-press-0'))).toBe('60 × 8');
  });
});

describe('⋯ › Turn off warm-up sets (UI/UX deep dive #2)', () => {
  const warmupsLeft = () => Object.values(loadDraft()!.exercises).flatMap((x) => x.sets.filter((st) => st.warmup));
  const openOff = async () => {
    await fireEvent.press(screen.getByTestId('warmup-more-leg-press'));
    const menu = screen.getByTestId('warmup-menu-leg-press-panel');
    expect(within(menu).getByRole('button', { name: copy['warmups.more.off'] })).toBeOnTheScreen();
    await fireEvent.press(within(menu).getByTestId('warmups-off'));
    // The same sheet, now the two choices
    const ask = screen.getByTestId('warmup-menu-leg-press-panel');
    expect(within(ask).getByRole('button', { name: copy['warmups.off.session'] })).toBeOnTheScreen();
    expect(within(ask).getByRole('button', { name: copy['warmups.off.always'] })).toBeOnTheScreen();
    // What each choice does is shown, not only spoken: Always changes a Settings switch (QA 1)
    expect(within(ask).getByText(copy['warmups.off.always.hint'])).toBeOnTheScreen();
    expect(within(ask).getByText(copy['warmups.off.session.hint'])).toBeOnTheScreen();
    return ask;
  };

  it('Just this session: every warm-up row goes, none comes back, and the setting stays Auto', async () => {
    await openDay();
    await typeWeight('100');
    expect(warmupsLeft().length).toBeGreaterThan(0);
    const ask = await openOff();
    await fireEvent.press(within(ask).getByTestId('warmups-off-session'));
    expect(screen.queryByTestId('warmup-menu-leg-press-panel')).toBeNull();
    expect(warmupsLeft()).toHaveLength(0);
    expect(screen.queryByTestId('warmup-more-leg-press')).toBeNull();
    await typeWeight('120');
    expect(warmupsLeft()).toHaveLength(0);
    expect(Storage.getItemSync(WARMUP_SETS_KEY)).toBeNull();
  });

  it('Always: the rows go and Settings › Gym › Warm-up sets turns off', async () => {
    await openDay();
    await typeWeight('100');
    const ask = await openOff();
    await fireEvent.press(within(ask).getByTestId('warmups-off-always'));
    expect(warmupsLeft()).toHaveLength(0);
    expect(Storage.getItemSync(WARMUP_SETS_KEY)).toBe('off');
  });

  it('a warm-up already ticked is a logged set and stays', async () => {
    await openDay();
    await typeWeight('100');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(legs().sets[0]).toMatchObject({ warmup: true, done: true });
    const ask = await openOff();
    await fireEvent.press(within(ask).getByTestId('warmups-off-session'));
    expect(warmupsLeft()).toEqual([expect.objectContaining({ warmup: true, done: true })]);
  });

  it('Close leaves everything as it was', async () => {
    await openDay();
    await typeWeight('100');
    const before = warmupsLeft().length;
    const ask = await openOff();
    await fireEvent.press(within(ask).getByTestId('warmup-menu-close-leg-press'));
    expect(warmupsLeft()).toHaveLength(before);
    // Reopened, the menu starts at its first step again
    await fireEvent.press(screen.getByTestId('warmup-more-leg-press'));
    expect(within(screen.getByTestId('warmup-menu-leg-press-panel')).getByTestId('warmups-off')).toBeOnTheScreen();
  });
});

describe('the warm-up label at large text', () => {
  it('its slop makes the line a 48 dp target, measured (the 2.0 line is about 30 dp on the device)', async () => {
    expect(labelSlop(30)).toEqual({ top: 10, bottom: 10 });
    expect(labelSlop(36)).toEqual({ top: 7, bottom: 7 });
    expect(labelSlop(46)).toEqual({ top: 6, bottom: 6 });
    expect(labelSlop(null)).toEqual({ top: 10, bottom: 10 });
    setDims({ ...COVER, fontScale: 2 });
    await openDay();
    await typeWeight('100');
    const more = screen.getByTestId('warmup-more-leg-press');
    expect(more.props.hitSlop).toEqual({ top: 10, bottom: 10 });
    await fireEvent(more, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 280, height: 36 } } });
    expect(screen.getByTestId('warmup-more-leg-press').props.hitSlop).toEqual({ top: 7, bottom: 7 });
    // The targets' row lets the slop through between its buttons.
    expect(screen.getByTestId('warmup-targets-leg-press').props.pointerEvents).toBe('box-none');
  });
});

describe('the keyboard', () => {
  it('a typed weight: the set sheet and the warm-up sheet grow by what the keyboard covers, and shrink back', async () => {
    await openDay();
    await typeWeight('90');
    await fireEvent.press(screen.getByTestId(`row-weight-leg-press-${rowOf(1)}`));
    expect(screen.queryByTestId('set-weight-sheet-keyboard-room')).toBeNull();
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height: 300, screenY: 540, screenX: 0, width: 360 } });
    });
    // What the keyboard covers (its height plus the navigation bar's 48 dp inset), less what the sheet
    // already keeps under its content there (the inset and 32 dp), plus an 8 dp gap above the keyboard.
    expect(flat(screen.getByTestId('set-weight-sheet-keyboard-room')).height).toBe(348 - 48 - 32 + 8);
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidHide', {});
    });
    expect(screen.queryByTestId('set-weight-sheet-keyboard-room')).toBeNull();
    await fireEvent.press(screen.getByTestId('set-weight-sheet-done'));
    await fireEvent.press(screen.getByTestId('warmup-adjust-leg-press-0'));
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height: 300, screenY: 540, screenX: 0, width: 360 } });
    });
    expect(flat(screen.getByTestId('warmup-sheet-keyboard-room')).height).toBe(348 - 48 - 32 + 8);
  });

  it('the warm-up sheet at 1.0 with the keyboard up: the lines that restate the weight step aside, so "Use for the sets after this" and Done sit above it (QA 1 on #509)', async () => {
    // No keyboard left up by an earlier test
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidHide', {});
    });
    await openDay();
    await typeWeight('90');
    await fireEvent.press(screen.getByTestId('warmup-adjust-leg-press-0'));
    expect(screen.getByTestId('warmup-sheet-now')).toBeOnTheScreen();
    expect(screen.getByTestId('warmup-sheet-note')).toBeOnTheScreen();
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height: 300, screenY: 540, screenX: 0, width: 360 } });
    });
    expect(screen.queryByTestId('warmup-sheet-now')).toBeNull();
    expect(screen.queryByTestId('warmup-sheet-note')).toBeNull();
    // The field, the reps and both buttons stay, then the room for the keyboard, last
    const body = screen.getByTestId('warmup-sheet-body');
    const order = body.props.children.flat().filter(Boolean).map((c: { props: { testID?: string } }) => c.props.testID ?? null);
    expect(order.slice(-3)).toEqual(['warmup-sheet-use-after', 'warmup-sheet-done', 'warmup-sheet-keyboard-room']);
    expect(screen.getByTestId('warmup-sheet-weight')).toBeOnTheScreen();
    expect(screen.getByTestId('warmup-sheet-reps')).toBeOnTheScreen();
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidHide', {});
    });
    expect(screen.getByTestId('warmup-sheet-note')).toBeOnTheScreen();
    expect(screen.queryByTestId('warmup-sheet-keyboard-room')).toBeNull();
  });
});
