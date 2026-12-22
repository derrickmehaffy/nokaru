/**
 * #964: the cover's big number pad. With "Big number pad" on (the app's default), a tap on the lift's
 * weight or a set's reps on the folded screen opens a large in-app pad: big keys, the value spoken, and
 * for reps the set before and after. The inner screen keeps the text field. Synthetic data.
 */
import { act } from 'react';
import { PixelRatio, StyleSheet } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { DRAFT_KEY, loadDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { NUMBER_PAD_KEY, resetNumberPadCache } from '../numberPad';
import { NumberPadRow } from '../NumberPadRow';
import { PAD_KEY, padKey, padOver, padSpoken } from '../NumberPadSheet';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';
import { GYM_TARGET } from '../ui';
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
const INNER = { width: 752, height: 835 };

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
  // jest.after-env.js turns the pad off for every test; these tests are about it
  Storage.setItemSync(NUMBER_PAD_KEY, '1');
  resetNumberPadCache();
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
const legs = () => loadDraft()!.exercises['leg-press'];
const working = () => legs().sets.flatMap((s, i) => (s.warmup ? [] : [i]));
const key = (k: string) => fireEvent.press(within(screen.getByTestId('number-pad-panel')).getByTestId(`pad-key-${k}`));

describe('padSpoken (QA 2 on #1159)', () => {
  it('a trailing point is said "point", never "85." as a sentence end; empty is 0', () => {
    expect(padSpoken('85.', 'pounds')).toBe('85 point pounds');
    expect(padSpoken('.', 'pounds')).toBe('0 point pounds');
    expect(padSpoken('85.5', 'pounds')).toBe('85.5 pounds');
    expect(padSpoken('', 'pounds')).toBe('0 pounds');
    expect(padSpoken('12', 'Reps')).toBe('12 Reps');
  });
});

describe('padKey', () => {
  it('the first key replaces the value; then keys append; Delete takes one off', () => {
    expect(padKey('weight', '100', '9', true)).toBe('9');
    expect(padKey('weight', '9', '5', false)).toBe('95');
    expect(padKey('weight', '95', 'del', false)).toBe('9');
    expect(padKey('weight', '95', 'del', true)).toBe('');
    expect(padKey('weight', '100', '.', true)).toBe('0.');
    expect(padKey('weight', '22', '.', false)).toBe('22.');
    expect(padKey('weight', '22.5', '.', false)).toBe('22.5');
  });

  it('a point on an empty value starts "0." after Delete too', () => {
    const cleared = padKey('weight', '9', 'del', false);
    expect(cleared).toBe('');
    const point = padKey('weight', cleared, '.', false);
    expect(point).toBe('0.');
    expect(padKey('weight', point, '5', false)).toBe('0.5');
  });

  it('reps: whole numbers up to 50, no point', () => {
    expect(padKey('reps', '8', '1', true)).toBe('1');
    expect(padKey('reps', '1', '2', false)).toBe('12');
    expect(padKey('reps', '12', '5', false)).toBe('12');
    expect(padKey('reps', '8', '.', false)).toBe('8');
    expect(padKey('reps', '8', '0', true)).toBe('0');
  });
});

describe('on the cover', () => {
  it('the weight is one large button that says the lift, the unit and the value', async () => {
    await openDay();
    const w = screen.getByTestId('weight-pad-leg-press');
    expect(w.props.accessibilityRole).toBe('button');
    expect(w.props.accessibilityLabel).toMatch(/weight in pounds, 0$/);
    expect(w.props.accessibilityHint).toBe(copy['pad.open.hint']);
    expect(flat(w).minHeight).toBeGreaterThanOrEqual(GYM_TARGET);
  });

  it('weight: keys type it (the first replaces), Delete, Done closes, and the card shows it', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('weight-pad-leg-press'));
    expect(screen.getByTestId('number-pad-title')).toHaveTextContent(/Leg press/);
    await key('1');
    await key('2');
    await key('5');
    expect(legs().weightText).toBe('125');
    expect(screen.getByTestId('number-pad-value').props.accessibilityLabel).toBe('125 pounds');
    await key('del');
    expect(legs().weightText).toBe('12');
    await key('point');
    expect(screen.getByTestId('number-pad-value').props.accessibilityLabel).toBe('12 point pounds');
    await key('5');
    expect(legs().weightText).toBe('12.5');
    await fireEvent.press(screen.getByTestId('pad-done'));
    expect(screen.queryByTestId('number-pad-panel')).toBeNull();
    expect(screen.getByTestId('weight-leg-press')).toHaveTextContent('12.5');
  });

  it("reps: one set's reps, then Next set and Previous set move between working sets", async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('add-set-leg-press'));
    const [r1, r2] = working();
    await fireEvent.press(screen.getByTestId(`reps-pad-leg-press-${r1}`));
    expect(screen.getByTestId('number-pad-title')).toHaveTextContent(/Set 1 reps/);
    expect(screen.queryByTestId('pad-prev')).toBeNull();
    await key('1');
    await key('0');
    expect(legs().sets[r1!]!.reps).toBe(10);
    await fireEvent.press(screen.getByTestId('pad-next'));
    expect(screen.getByTestId('number-pad-title')).toHaveTextContent(/Set 2 reps/);
    // A new set: the first key replaces again
    await key('6');
    expect(legs().sets[r2!]!.reps).toBe(6);
    expect(legs().sets[r1!]!.reps).toBe(10);
    expect(screen.queryByTestId('pad-next')).toBeNull();
    await fireEvent.press(screen.getByTestId('pad-prev'));
    expect(screen.getByTestId('number-pad-title')).toHaveTextContent(/Set 1 reps/);
  });

  it("each set's reps button says the lift, the set and the count", async () => {
    await openDay();
    const r1 = working()[0]!;
    const b = screen.getByTestId(`reps-pad-leg-press-${r1}`);
    expect(b.props.accessibilityRole).toBe('button');
    expect(b.props.accessibilityLabel).toMatch(/^Leg press, Set 1, \d+ Reps$/);
    expect(flat(b).minHeight).toBeGreaterThanOrEqual(GYM_TARGET);
  });

  it('keys are said by name, at least 64 dp, and at 200% text they keep their size and cap the type', async () => {
    setDims({ ...COVER, fontScale: 2 });
    await openDay();
    await fireEvent.press(screen.getByTestId('weight-pad-leg-press'));
    const pad = screen.getByTestId('number-pad-panel');
    for (const k of ['0', '1', '9', 'point', 'del']) {
      const el = within(pad).getByTestId(`pad-key-${k}`);
      expect(el.props.accessibilityRole).toBe('button');
      expect(flat(el).minHeight).toBe(PAD_KEY);
    }
    expect(within(pad).getByTestId('pad-key-del').props.accessibilityLabel).toBe('Delete');
    expect(within(pad).getByTestId('pad-key-point').props.accessibilityLabel).toBe('point');
    expect(within(pad).getByTestId('pad-key-7').props.accessibilityLabel).toBe('7');
    expect(within(pad).getByText('7').props.maxFontSizeMultiplier).toBe(1.6);
    expect(screen.getByTestId('number-pad-value').props.maxFontSizeMultiplier).toBe(1.6);
  });

  it('reps have no point key', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId(`reps-pad-leg-press-${working()[0]}`));
    expect(within(screen.getByTestId('number-pad-panel')).queryByTestId('pad-key-point')).toBeNull();
  });
});

describe('where the pad is not', () => {
  it('the inner screen keeps the text field', async () => {
    setDims({ ...INNER, fontScale: 1 });
    await openDay();
    expect(screen.queryByTestId('weight-pad-leg-press')).toBeNull();
    expect(screen.getByTestId('weight-tap-leg-press')).toBeOnTheScreen();
  });

  it('with Big number pad off, the cover keeps the text field and the stepper', async () => {
    await act(async () => {
      Storage.setItemSync(NUMBER_PAD_KEY, '0');
      resetNumberPadCache();
    });
    await openDay();
    expect(screen.queryByTestId('weight-pad-leg-press')).toBeNull();
    expect(screen.queryByTestId(`reps-pad-leg-press-${working()[0]}`)).toBeNull();
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '80');
    expect(legs().weightText).toBe('80');
  });
});

describe('Settings › Gym › Big number pad', () => {
  it('on by default; the switch stores it on this phone', async () => {
    Storage.removeItemSync(NUMBER_PAD_KEY);
    resetNumberPadCache();
    await render(
      <ThemeProvider>
        <NumberPadRow />
      </ThemeProvider>,
    );
    const row = screen.getByTestId('number-pad-row');
    expect(row).toHaveTextContent(new RegExp(copy['settings.numberPad']));
    await fireEvent.press(row);
    expect(Storage.getItemSync(NUMBER_PAD_KEY)).toBe('0');
    await fireEvent.press(row);
    expect(Storage.getItemSync(NUMBER_PAD_KEY)).toBe('1');
  });
});

describe('padOver (QA 2 on #1176)', () => {
  it('a weight key past 2000 is over; Delete, the point and reps never are', () => {
    expect(padOver('weight', '2000', '5', false)).toBe(true);
    expect(padOver('weight', '200', '0', false)).toBe(false);
    expect(padOver('weight', '2000', '5', true)).toBe(false);
    expect(padOver('weight', '2000', 'del', false)).toBe(false);
    expect(padOver('weight', '2000', '.', false)).toBe(false);
    expect(padOver('reps', '50', '0', false)).toBe(false);
  });
});
