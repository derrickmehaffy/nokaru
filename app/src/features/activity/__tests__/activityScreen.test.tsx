/**
 * Ad-hoc workout screens (1.4.0): the type tiles, the live screen (moving time, pause and resume,
 * hold to finish) and the summary, all from the kv draft, so a remount picks up where it was.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createMemoryDb } from '@/data/db.memory';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ActivityScreen, HOLD_MS } from '../ActivityScreen';
import { clearActivityDraft, loadActivityDraft, saveActivityDraft, start } from '../timer';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn() }) }));

let t = Date.parse('2026-12-02T15:00:00.000Z');
const advance = async (ms: number) => {
  t += ms;
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};
const renderIt = (onDone = jest.fn()) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <ActivityScreen db={createMemoryDb()} onDone={onDone} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  jest.useFakeTimers();
  t = Date.parse('2026-12-02T15:00:00.000Z');
  setClock(() => t);
  clearActivityDraft();
});
afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  clearActivityDraft();
});

describe('ad-hoc workout', () => {
  it('pick a walk, the time runs, pause holds it, resume goes on', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    await advance(65_000);
    expect(screen.getByTestId('activity-elapsed')).toHaveTextContent('1:05');
    await fireEvent.press(screen.getByTestId('activity-pause'));
    await advance(120_000);
    expect(screen.getByTestId('activity-elapsed')).toHaveTextContent('1:05');
    expect(screen.getByText('Paused')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('activity-resume'));
    await advance(10_000);
    expect(screen.getByTestId('activity-elapsed')).toHaveTextContent('1:15');
  });

  it('a tap on finish does nothing; a hold finishes and shows the summary', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await advance(30_000);
    await fireEvent.press(screen.getByTestId('activity-finish'));
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    await fireEvent(screen.getByTestId('activity-finish'), 'longPress');
    expect(screen.getByTestId('activity-summary')).toBeOnTheScreen();
    expect(screen.getByTestId('activity-summary-time')).toHaveTextContent('0:30');
    expect(HOLD_MS).toBeGreaterThanOrEqual(1000);
  });

  it('TalkBack can finish with its activate action', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-ride'));
    await advance(5000);
    await fireEvent(screen.getByTestId('activity-finish'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(screen.getByTestId('activity-summary')).toBeOnTheScreen();
  });

  it('a fresh mount (fold, kill) comes back to the running workout with its time', async () => {
    saveActivityDraft(start('hike', 'c1', t));
    t += 125_000;
    await renderIt();
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    expect(screen.getByTestId('activity-elapsed')).toHaveTextContent('2:05');
  });

  it('Save queues the workout, forgets the draft and leaves the screen', async () => {
    const onDone = jest.fn();
    await renderIt(onDone);
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    await advance(20 * 60_000);
    await fireEvent(screen.getByTestId('activity-finish'), 'longPress');
    await fireEvent.changeText(screen.getByTestId('activity-distance'), '1.2');
    await fireEvent.press(screen.getByTestId('activity-feel-ok'));
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => undefined);
    expect(onDone).toHaveBeenCalled();
    expect(loadActivityDraft()).toBeNull();
  });

  it('a bad distance says so and saves nothing', async () => {
    const onDone = jest.fn();
    await renderIt(onDone);
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await advance(60_000);
    await fireEvent(screen.getByTestId('activity-finish'), 'longPress');
    await fireEvent.changeText(screen.getByTestId('activity-distance'), '0');
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => undefined);
    expect(screen.getByText('Enter a distance up to 1,000 km, or leave it empty.')).toBeOnTheScreen();
    expect(onDone).not.toHaveBeenCalled();
    expect(loadActivityDraft()).not.toBeNull();
  });

  it('discard asks first, then forgets the workout', async () => {
    const onDone = jest.fn();
    await renderIt(onDone);
    await fireEvent.press(screen.getByTestId('activity-type-yoga'));
    await fireEvent(screen.getByTestId('activity-finish'), 'longPress');
    await fireEvent.press(screen.getByTestId('activity-discard'));
    expect(screen.getByTestId('activity-discard-confirm')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('activity-discard-ok'));
    expect(loadActivityDraft()).toBeNull();
    expect(onDone).toHaveBeenCalled();
  });
});
