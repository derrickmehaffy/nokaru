/**
 * The gym and gyms toast's timing (GymsToastView, useGymsNotice), PM's decision 2026-12-04: every
 * toast with an action (the gym day's Undo for voice and "Log as planned", My gyms' Change) stays
 * up UNDO_TOAST_MS, 10 s, from one constant; while a screen reader is on it doesn't go by itself;
 * a toast with nothing to tap keeps its 2.5 s.
 */
import { AccessibilityInfo } from 'react-native';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { GymsToastView } from '../GymsList';
import { PLAIN_TOAST_MS, UNDO_TOAST_MS, useGymsNotice } from '../notice';

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

let reader = false;
beforeEach(() => {
  jest.useFakeTimers();
  reader = false;
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockImplementation(async () => reader);
  useGymsNotice.setState({ toast: null, seq: 0 });
});
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}
async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}
async function showToast(withAction: boolean) {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <GymsToastView onChange={() => undefined} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await flush();
  await act(async () => {
    useGymsNotice.getState().show({ message: 'Something happened', ...(withAction ? { change: { label: 'Undo' } } : {}) });
  });
  await flush();
  expect(screen.getByTestId('toast')).toBeOnTheScreen();
}

describe('the toast with an action (Undo, Change)', () => {
  it('UNDO_TOAST_MS is 10 s', () => {
    expect(UNDO_TOAST_MS).toBe(10_000);
    expect(PLAIN_TOAST_MS).toBe(2500);
  });

  it('is still up at 9.9 s, with its action, and gone at 10 s', async () => {
    await showToast(true);
    await advance(9_900);
    expect(screen.getByTestId('toast')).toBeOnTheScreen();
    expect(screen.getByLabelText('Undo')).toBeOnTheScreen();
    await advance(100);
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(useGymsNotice.getState().toast).toBeNull();
  });

  it('a new toast starts its 10 s again', async () => {
    await showToast(true);
    await advance(8_000);
    await act(async () => {
      useGymsNotice.getState().show({ message: 'Something else', change: { label: 'Undo' } });
    });
    await advance(9_900);
    expect(screen.getByTestId('toast')).toHaveTextContent('Something else', { exact: false });
    await advance(100);
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('with a screen reader on, it does not go by itself', async () => {
    reader = true;
    await showToast(true);
    await advance(5 * 60_000);
    expect(screen.getByTestId('toast')).toBeOnTheScreen();
    expect(screen.getByLabelText('Undo')).toBeOnTheScreen();
  });
});

describe('a toast with nothing to tap', () => {
  it('keeps its 2.5 s, screen reader or not', async () => {
    await showToast(false);
    await advance(2_400);
    expect(screen.getByTestId('toast')).toBeOnTheScreen();
    await advance(100);
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('with a screen reader on, still 2.5 s', async () => {
    reader = true;
    await showToast(false);
    await advance(2_500);
    expect(screen.queryByTestId('toast')).toBeNull();
  });
});
