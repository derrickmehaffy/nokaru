/**
 * Gym density PR 1 (layout only): the setup text sits behind "How to set up", one compact
 * row per set, the weight as one row that lets a drag scroll, Swap and Do later in a ⋯ menu,
 * and the gym folded into the header once a set is logged. Checked at the 360 dp cover and
 * the 752 dp inner sizes, and at 200% font.
 */
import { Alert } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { DRAFT_KEY } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { markSetupSeen, SETUP_SEEN_KEY, setupSeen } from '../setupSeen';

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

const finishOnConfirm = () =>
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find((b) => b.text === 'Finish')?.onPress?.());
const discardOnConfirm = () =>
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find((b) => b.text === 'Discard')?.onPress?.());

describe('B. setup behind "How to set up"', () => {
  it('the setup is open the first time an exercise is shown on this device', async () => {
    await openDay();
    const toggle = screen.getByTestId('howto-leg-press');
    expect(within(toggle).getByText(copy['lift.howTo.expanded'])).toBeOnTheScreen();
    expect(toggle.props.accessibilityLabel).toBe(copy['lift.howTo.expanded']);
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: true });
    expect(toggle.props.accessibilityHint).toBe(fmt('lift.howTo.a11y.hint', { machine: 'Leg press' }));
    const setup = screen.getByTestId('setup-leg-press');
    expect(within(setup).getByText(copy['lift.firstTime'])).toBeOnTheScreen();
    expect(within(setup).getByTestId('warmup-note-leg-press')).toBeOnTheScreen();
    // It closes and opens again on a tap.
    await fireEvent.press(toggle);
    expect(screen.queryByTestId('setup-leg-press')).toBeNull();
    expect(within(screen.getByTestId('howto-leg-press')).getByText(copy['lift.howTo.collapsed'])).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('howto-leg-press'));
    expect(screen.getByTestId('setup-leg-press')).toBeOnTheScreen();
  });

  it('after a saved session the setup is collapsed, and a tap shows it', async () => {
    finishOnConfirm();
    const view = await openDay();
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await fireEvent.press(screen.getByTestId('finish-save'));
    expect(screen.getByTestId('gym-summary')).toBeOnTheScreen();
    // Every exercise this session showed is now seen (the variants, as the cards named them).
    expect([...setupSeen()].sort()).toEqual(
      ['chest-press', 'lat-pulldown', 'leg-press', 'seated-leg-curl', 'seated-row', 'shoulder-press'].sort(),
    );
    await view.unmount();

    await openDay();
    expect(screen.queryByTestId('setup-leg-press')).toBeNull();
    expect(screen.queryByText(copy['lift.firstTime'])).toBeNull();
    const toggle = screen.getByTestId('howto-leg-press');
    expect(within(toggle).getByText(copy['lift.howTo.collapsed'])).toBeOnTheScreen();
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(toggle);
    expect(screen.getByTestId('setup-leg-press')).toBeOnTheScreen();
  });

  it('a discarded first visit shows the setup again', async () => {
    discardOnConfirm();
    const view = await openDay();
    await fireEvent.press(screen.getByTestId('discard'));
    expect(setupSeen().size).toBe(0);
    await view.unmount();
    await openDay();
    expect(screen.getByTestId('setup-leg-press')).toBeOnTheScreen();
  });

  it('a seen exercise starts closed; one not seen yet starts open', async () => {
    markSetupSeen(['leg-press']);
    await openDay();
    expect(screen.queryByTestId('setup-leg-press')).toBeNull();
    expect(screen.getByTestId('setup-chest-press')).toBeOnTheScreen();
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
