/**
 * Warm-up (ramp) sets on the gym day: one "Warm-up" row with one or two tick targets, the 45/60 s
 * rests, the adjust sheet (that set only), Off, the spoken labels, and Set 1's place on the cover.
 *
 * Jest has no layout engine (see coverLayout.test.tsx): Set 1's place is checked through what sits
 * above it in the card and the warm-up row's structure. Main's warm-up row was one wrapping row of
 * the label, a reps stepper (56 dp) and a 56 dp tick: at 1× one line of 56 dp controls, at 2× the
 * label's own line then the controls' line. The new row keeps exactly that: the same label (its own
 * line at 2×), then one line of targets that never wraps, 56 dp tall, whether it holds one warm-up or
 * two. So the rows above Set 1, and their heights, are main's.
 */
import { PixelRatio, StyleSheet } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { DRAFT_KEY, loadDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';
import { GYM_TARGET } from '../ui';
import { WarmupSetsRow } from '@/features/settings/WarmupSetsRow';
import { resetWarmupModeCache, setWarmupMode, WARMUP_SETS_KEY } from '../warmupSetting';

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
const legs = () => loadDraft()!.exercises['leg-press'];
const typeWeight = (w: string) => fireEvent.changeText(screen.getByTestId('weight-leg-press'), w);
const left = () => screen.getByTestId('rest-remaining').props.children as string;

/** The card's own rows above Set 1, by testID (the card's direct children with one). */
function above(setOneRow: string): string[] {
  const card = screen.getByTestId('machine-leg-press');
  const ids: string[] = [];
  for (const el of descendants(card)) {
    const id = el.props.testID as string | undefined;
    if (!id) continue;
    if (id === setOneRow) break;
    if (/^(card-head|name|card-links|weight-row|set|swapped|first-time|last|hint)-/.test(id) && !/^set-label-/.test(id)) ids.push(id);
  }
  return ids;
}

describe('the warm-ups row', () => {
  it('one warm-up: today\'s one row, its numbers and one 56 dp tick', async () => {
    await openDay();
    await typeWeight('30');
    const row = screen.getByTestId('set-leg-press-0');
    expect(within(row).getByTestId('set-label-leg-press-0')).toHaveTextContent('Warm-up');
    expect(textOf(screen.getByTestId('warmup-value-leg-press-0'))).toBe('15 × 8');
    expect(screen.queryByTestId('warmup-adjust-leg-press-1')).toBeNull();
    expect(flat(screen.getByTestId('toggle-leg-press-0')).minHeight).toBe(GYM_TARGET);
    // Set 1 is next.
    expect(screen.getByTestId('set-label-leg-press-1')).toHaveTextContent('Set 1');
  });

  it('a ramp: "Warm-up · 50 × 8 → 75 × 4", two ticks of at least 48 dp, spoken in words', async () => {
    await openDay();
    await typeWeight('100');
    const row = screen.getByTestId('set-leg-press-0');
    expect(textOf(row).replace(/radio_button_unchecked|more_horiz/g, '')).toBe('Warm-up50 × 8→75 × 4');
    for (const i of [0, 1]) {
      const tick = within(row).getByTestId(`toggle-leg-press-${i}`);
      expect(flat(tick).minHeight).toBeGreaterThanOrEqual(48);
      expect(flat(tick).minWidth).toBeGreaterThanOrEqual(48);
      const nums = within(row).getByTestId(`warmup-adjust-leg-press-${i}`);
      expect(flat(nums).minHeight).toBeGreaterThanOrEqual(48);
    }
    expect(screen.getByTestId('warmup-adjust-leg-press-0').props.accessibilityLabel).toBe('Warm-up 1, 50 pounds, 8 reps');
    expect(screen.getByTestId('warmup-adjust-leg-press-1').props.accessibilityLabel).toBe('Warm-up 2, 75 pounds, 4 reps');
    expect(screen.getByTestId('toggle-leg-press-1').props.accessibilityLabel).toBe('Leg press Warm-up 2');
    // Set 1 follows, at row 2; the working weight is untouched.
    expect(screen.getByTestId('set-label-leg-press-2')).toHaveTextContent('Set 1');
    expect(legs().weightText).toBe('100');
  });

  it('rests: 45 s after warm-up 1, 60 s after the ramp, 90 s after Set 1', async () => {
    await openDay();
    await typeWeight('100');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(left()).toBe('0:45');
    expect(legs().sets[0]).toMatchObject({ done: true, weight: 50 });
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    expect(left()).toBe('1:00');
    expect(loadDraft()!.rest!.durationMs).toBe(60_000);
    await fireEvent.press(screen.getByTestId('toggle-leg-press-2'));
    expect(left()).toBe('1:30');
  });

  it('the sheet changes that warm-up only: never the other one, never the working weight', async () => {
    await openDay();
    await typeWeight('100');
    await fireEvent.press(screen.getByTestId('warmup-adjust-leg-press-0'));
    const sheet = screen.getByTestId('warmup-sheet-body');
    expect(screen.getByTestId('warmup-sheet-title')).toHaveTextContent('Leg press · Warm-up 1');
    await fireEvent.press(within(sheet).getByLabelText('Warm-up 1 weight up 5 pounds'));
    await fireEvent.press(within(sheet).getByLabelText('Warm-up 1 reps down'));
    expect(screen.getByTestId('warmup-sheet-weight').props.value).toBe('55');
    expect(screen.getByTestId('warmup-sheet-reps')).toHaveTextContent('7');
    const [w1, w2, s1] = legs().sets;
    expect(w1).toMatchObject({ weight: 55, reps: 7, adjusted: true, done: false });
    expect(w2.weight).toBeUndefined();
    expect(w2.reps).toBe(4);
    expect(s1.reps).toBe(10);
    expect(legs().weightText).toBe('100');
    await fireEvent.press(screen.getByTestId('warmup-sheet-done'));
    expect(screen.queryByTestId('warmup-sheet-body')).toBeNull();
    expect(textOf(screen.getByTestId('warmup-value-leg-press-0'))).toBe('55 × 7');
    // A later working-weight change leaves the adjusted warm-up alone; the other one follows it.
    await typeWeight('120');
    expect(textOf(screen.getByTestId('warmup-value-leg-press-0'))).toBe('55 × 7');
    expect(textOf(screen.getByTestId('warmup-value-leg-press-1'))).toBe('90 × 4');
  });

  it('Off: no warm-up rows at all; Set 1 is the first row', async () => {
    setWarmupMode('off');
    await openDay();
    await typeWeight('100');
    expect(screen.queryByTestId('warmup-targets-leg-press')).toBeNull();
    expect(screen.getByTestId('set-label-leg-press-0')).toHaveTextContent('Set 1');
    expect(legs().sets.some((s) => s.warmup)).toBe(false);
  });
});

describe.each([1, 2])('Set 1\'s place on the cover at %s×', (fontScale) => {
  beforeEach(() => setDims({ ...COVER, fontScale }));

  it('the same rows above Set 1 with one warm-up or two, as on main; the warm-up row is one line of targets', async () => {
    await openDay();
    await typeWeight('30');
    const one = above('set-leg-press-1');
    const rowOne = screen.getByTestId('set-leg-press-0');
    const shape = (row: El) => ({
      row: { flexDirection: flat(row).flexDirection, padding: flat(row).padding },
      label: flat(within(row).getByTestId('set-label-leg-press-0')),
      targets: flat(within(row).getByTestId('warmup-targets-leg-press')),
    });
    const shapeOne = shape(rowOne);
    await typeWeight('100');
    const two = above('set-leg-press-2');
    expect(two).toEqual(one);
    // Main's rows above Set 1: the card's head and lines, the weight row, then the one warm-up row.
    expect(one.slice(-2)).toEqual(['weight-row-leg-press', 'set-leg-press-0']);
    expect(one.filter((id) => id.startsWith('set-'))).toEqual(['set-leg-press-0']);
    const shapeTwo = shape(screen.getByTestId('set-leg-press-0'));
    expect(shapeTwo).toEqual(shapeOne);
    // The label as main had it: inline at 1× (at least "Warm-up" wide), its own line at 2×.
    if (fontScale === 1) expect(shapeTwo.label).toMatchObject({ flex: 1, minWidth: 60 });
    else expect(shapeTwo.label.width).toBe('100%');
    // One line of targets, never wrapping, as tall as main's 56 dp controls; nothing in it taller.
    expect(shapeTwo.targets).toMatchObject({ flexDirection: 'row', flexWrap: 'nowrap', minHeight: GYM_TARGET });
    for (const el of descendants(screen.getByTestId('warmup-targets-leg-press'))) {
      const s = flat(el);
      expect((s.minHeight as number | undefined) ?? 0).toBeLessThanOrEqual(GYM_TARGET);
      expect(s.height).toBeUndefined();
      expect(el.props.numberOfLines).toBeUndefined();
    }
    // Two warm-ups at 1×: label 60 + two 48 dp numbers + two 48 dp ticks + the arrow and gaps fit
    // the cover's row (360 − 32 − 24 − 12 = 292 dp).
    const ticks = [0, 1].map((i) => flat(screen.getByTestId(`toggle-leg-press-${i}`)).minWidth as number);
    expect(60 + 48 * 2 + ticks[0] + ticks[1] + 12 + 4 * 6).toBeLessThanOrEqual(292);
  });
});

describe('Settings', () => {
  it('the switch reads Auto and turns it Off', async () => {
    await render(
      <ThemeProvider>
        <WarmupSetsRow />
      </ThemeProvider>,
    );
    const row = screen.getByTestId('warmup-sets-row');
    expect(row.props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(row);
    expect(Storage.getItemSync(WARMUP_SETS_KEY)).toBe('off');
    expect(screen.getByTestId('warmup-sets-row').props.accessibilityState).toMatchObject({ checked: false });
  });
});
