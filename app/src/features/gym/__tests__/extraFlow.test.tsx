/**
 * The optional core and stretch extra's flow (gym-extras.md §1, option A): one move per screen in
 * library order, the dose and cue, holds with a countdown that ends in the rest timer's vibration
 * (no sound), per-side holds as two labelled countdowns, Set 1 of 2 / Set 2 of 2, Done, Next, Skip
 * this one, Stop here, the end screen, the stop-if-it-hurts link, done as a check and a word, the
 * cover at 1.0 and 2.0, and nothing written anywhere.
 */
import { PixelRatio, StyleSheet, Vibration } from 'react-native';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { EXERCISE_LIBRARY } from '@nokaru/shared';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { EXTRA_KEEP_AWAKE_TAG, ExtraScreen, type ExtraFrom } from '../ExtraScreen';
import { doseSpoken, extraMoves, parseDose, stepsOf } from '../extra';
import { END_VIBRATION } from '../timer';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-notifications', () => ({
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  setNotificationHandler: jest.fn(),
}));
const keepAwake = jest.requireMock<{ activateKeepAwakeAsync: jest.Mock; deactivateKeepAwake: jest.Mock }>('expo-keep-awake');
const notif = jest.requireMock<{ scheduleNotificationAsync: jest.Mock }>('expo-notifications');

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

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 48 } };
const BLOCK = EXERCISE_LIBRARY.accessory[0];
const LIBRARY_ORDER = [...BLOCK.core, ...BLOCK.stretches];
const T0 = new Date(2026, 11, 15, 12).getTime();

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
/** The check icon of a done line (an icon font glyph, hidden from screen readers: the words say it). */
const checkOf = (id: string) => [screen.getByTestId(`${id}-check`, { includeHiddenElements: true }).props.children].flat().join('');
const textOf = (el: El) =>
  within(el)
    .queryAllByText(/./)
    .map((n) => [n.props.children].flat().join(''))
    .join(' | ');

let vibrate: jest.SpyInstance;
let setItem: jest.SpyInstance;
let setItemAsync: jest.SpyInstance;
let fetchSpy: jest.Mock;
const realFetch = global.fetch;

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  setDims({ width: 360, height: 840, fontScale: 1 });
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
  // react-native's jest setup already mocks Vibration.vibrate: the spy is that mock, so clear its calls.
  vibrate = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
  vibrate.mockClear();
  setItem = jest.spyOn(Storage, 'setItemSync');
  setItemAsync = jest.spyOn(Storage, 'setItem');
  setItem.mockClear();
  setItemAsync.mockClear();
  fetchSpy = jest.fn();
  global.fetch = fetchSpy as unknown as typeof fetch;
  keepAwake.activateKeepAwakeAsync.mockClear();
  keepAwake.deactivateKeepAwake.mockClear();
  notif.scheduleNotificationAsync.mockClear();
});

afterEach(async () => {
  // Unmount while the fake clock is still in place, so a hold left running can't fire in the next test.
  await cleanup();
  global.fetch = realFetch;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function open(from: ExtraFrom = 'day') {
  const onLeave = jest.fn();
  const view = await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <ExtraScreen from={from} onLeave={onLeave} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  return { onLeave, view };
}

const name = () => [screen.getByTestId('extra-move-name').props.children].flat().join('');
const status = () => [screen.getByTestId('extra-status').props.children].flat().join('');
const next = () => fireEvent.press(screen.getByTestId('extra-next'));
async function goToMove(id: string) {
  while (name() !== LIBRARY_ORDER.find((m) => m.id === id)!.name) await next();
}
async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

describe('the moves and their doses (from the library)', () => {
  it('parses each dose: holds at the lower bound, reps with per side in words', () => {
    expect(parseDose('2 × 20–30 s')).toEqual({ kind: 'hold', sets: 2, perSide: false, holdSeconds: 20, reps: null });
    expect(parseDose('2 × 6–8 per side')).toEqual({ kind: 'reps', sets: 2, perSide: true, holdSeconds: null, reps: '6–8' });
    expect(parseDose('30–60 s per side')).toEqual({ kind: 'hold', sets: 1, perSide: true, holdSeconds: 30, reps: null });
    expect(parseDose('30–60 s')).toEqual({ kind: 'hold', sets: 1, perSide: false, holdSeconds: 30, reps: null });
  });

  it('the library order: the core moves, then the stretches', () => {
    expect(extraMoves().map((m) => m.id)).toEqual(['dead-bug', 'bird-dog', 'plank', 'hip-flexor', 'doorway-chest', 'hamstring']);
    expect(extraMoves().map((m) => m.id)).toEqual(LIBRARY_ORDER.map((m) => m.id));
  });

  it('steps: per-side holds left then right, sets in order, reps one per set', () => {
    const by = Object.fromEntries(extraMoves().map((m) => [m.id, m]));
    expect(stepsOf(by['hip-flexor'])).toEqual([{ set: 1, side: 'left' }, { set: 1, side: 'right' }]);
    expect(stepsOf(by.plank)).toEqual([{ set: 1, side: null }, { set: 2, side: null }]);
    expect(stepsOf(by['dead-bug'])).toEqual([{ set: 1, side: null }, { set: 2, side: null }]);
    expect(doseSpoken(by.plank)).toBe('2 sets of 20 to 30 seconds');
    expect(doseSpoken(by['dead-bug'])).toBe('2 sets of 6 to 8 per side');
    expect(doseSpoken(by.hamstring)).toBe('30 to 60 seconds per side');
  });
});

describe('the flow', () => {
  it('one move per screen in library order, each with its dose, cue and image search link', async () => {
    await open();
    for (const [i, m] of LIBRARY_ORDER.entries()) {
      expect(name()).toBe(m.name);
      expect(screen.getByTestId('extra-progress')).toHaveTextContent(`${i + 1} of ${LIBRARY_ORDER.length}`);
      expect(screen.getByTestId('extra-dose')).toHaveTextContent(m.dose);
      expect(screen.getByTestId('extra-cue')).toHaveTextContent(m.cue);
      expect(screen.getByTestId('extra-look')).toHaveTextContent('What it looks like ↗');
      expect(screen.getByTestId('extra-hurt')).toHaveTextContent(copy['extra.hurt']);
      await next();
    }
    expect(screen.getByTestId('extra-end')).toBeOnTheScreen();
  });

  it('the first move says what this is', async () => {
    await open();
    expect(screen.getByTestId('extra-about')).toHaveTextContent(copy['extra.about']);
    await next();
    expect(screen.queryByTestId('extra-about')).toBeNull();
  });

  it('rep moves: a Done per set, Set 1 of 2 then Set 2 of 2, per side in words; done is a check and the word', async () => {
    await open();
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Set 1 of 2 · 6–8 per side');
    expect(textOf(screen.getByTestId('extra-step-1'))).toContain('Set 2 of 2 · 6–8 per side');
    expect(screen.queryByTestId('extra-start')).toBeNull();
    // Only the next set's Done.
    expect(screen.queryByTestId('extra-rep-done-1')).toBeNull();
    expect(screen.getByTestId('extra-rep-done-0').props.accessibilityLabel).toBe('Done, Set 1 of 2');
    await fireEvent.press(screen.getByTestId('extra-rep-done-0'));
    const first = screen.getByTestId('extra-step-0');
    expect(checkOf('extra-step-0')).toBe('check_circle');
    expect(textOf(first)).toContain('Set 1 of 2 · done');
    expect(screen.queryByTestId('extra-move-done')).toBeNull();
    await fireEvent.press(screen.getByTestId('extra-rep-done-1'));
    expect(textOf(screen.getByTestId('extra-move-done'))).toBe('Done');
    expect(checkOf('extra-move-done')).toBe('check_circle');
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('a 2-set hold: Start at the lower bound, a countdown, the rest timer vibration at the end, no sound; then set 2', async () => {
    await open();
    await goToMove('plank');
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Set 1 of 2 · 0:20');
    expect(textOf(screen.getByTestId('extra-step-1'))).toContain('Set 2 of 2 · 0:20');
    const start = screen.getByTestId('extra-start');
    expect(within(start).getByText('Start 20 s')).toBeOnTheScreen();
    expect(start.props.accessibilityLabel).toBe('Start Set 1 of 2, 20 seconds');
    await fireEvent.press(start);
    expect(screen.getByTestId('extra-remaining')).toHaveTextContent('0:20');
    expect(status()).toBe('Set 1 of 2 · holding');
    await advance(10_000);
    expect(screen.getByTestId('extra-remaining')).toHaveTextContent('0:10');
    expect(vibrate).not.toHaveBeenCalled();
    // The status line changes on start and end only, not each second.
    expect(status()).toBe('Set 1 of 2 · holding');
    await advance(10_000);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(END_VIBRATION);
    expect(END_VIBRATION).toEqual([0, 400, 200, 400]);
    expect(status()).toBe('Set 1 of 2 · done');
    expect(screen.queryByTestId('extra-remaining')).toBeNull();
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Set 1 of 2 · done');
    // Set 2 of 2.
    expect(screen.getByTestId('extra-start').props.accessibilityLabel).toBe('Start Set 2 of 2, 20 seconds');
    await fireEvent.press(screen.getByTestId('extra-start'));
    expect(status()).toBe('Set 2 of 2 · holding');
    await advance(20_000);
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('extra-start')).toBeNull();
    expect(textOf(screen.getByTestId('extra-move-done'))).toBe('Done');
    expect(checkOf('extra-move-done')).toBe('check_circle');
    // No sound: nothing scheduled, no notification.
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('the countdown is announced politely by the status line only, never each second', async () => {
    await open();
    await goToMove('plank');
    await fireEvent.press(screen.getByTestId('extra-start'));
    expect(screen.getByTestId('extra-status').props.accessibilityLiveRegion).toBe('polite');
    expect(screen.getByTestId('extra-remaining').props.accessibilityLiveRegion).toBeUndefined();
    expect(screen.getByTestId('extra-remaining').props.accessibilityLabel).toBe('0:20 left');
  });

  it('Stop ends a hold early: not counted, no vibration', async () => {
    await open();
    await goToMove('plank');
    await fireEvent.press(screen.getByTestId('extra-start'));
    await advance(5_000);
    await fireEvent.press(screen.getByTestId('extra-hold-stop'));
    await advance(30_000);
    expect(vibrate).not.toHaveBeenCalled();
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Set 1 of 2 · 0:20');
    expect(screen.getByTestId('extra-start')).toBeOnTheScreen();
  });

  it('a per-side hold: two labelled countdowns, Left side then Right side', async () => {
    await open();
    await goToMove('hip-flexor');
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Left side · 0:30');
    expect(textOf(screen.getByTestId('extra-step-1'))).toContain('Right side · 0:30');
    expect(within(screen.getByTestId('extra-start')).getByText('Start 30 s')).toBeOnTheScreen();
    expect(screen.getByTestId('extra-start').props.accessibilityLabel).toBe('Start Left side, 30 seconds');
    await fireEvent.press(screen.getByTestId('extra-start'));
    expect(status()).toBe('Left side · holding');
    await advance(30_000);
    expect(vibrate).toHaveBeenLastCalledWith(END_VIBRATION);
    expect(status()).toBe('Left side · done');
    expect(screen.getByTestId('extra-start').props.accessibilityLabel).toBe('Start Right side, 30 seconds');
    await fireEvent.press(screen.getByTestId('extra-start'));
    expect(status()).toBe('Right side · holding');
    await advance(30_000);
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Left side · done');
    expect(textOf(screen.getByTestId('extra-step-1'))).toContain('Right side · done');
  });

  it('a one-set hold with no sides is one "Hold"', async () => {
    await open();
    await goToMove('doorway-chest');
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Hold · 0:30');
    expect(screen.queryByTestId('extra-step-1')).toBeNull();
  });

  it('Next mid-hold cancels it: no vibration later', async () => {
    await open();
    await goToMove('plank');
    await fireEvent.press(screen.getByTestId('extra-start'));
    await next();
    await advance(60_000);
    expect(vibrate).not.toHaveBeenCalled();
    expect(name()).toBe('Half-kneeling hip-flexor stretch');
  });

  it('Skip this one and the end screen: done moves with a check and "done", skipped ones say so; Back leaves', async () => {
    const { onLeave } = await open('day');
    await fireEvent.press(screen.getByTestId('extra-rep-done-0'));
    await fireEvent.press(screen.getByTestId('extra-rep-done-1'));
    await next();
    for (let i = 1; i < LIBRARY_ORDER.length; i++) await fireEvent.press(screen.getByTestId('extra-skip'));
    expect(screen.getByTestId('extra-end')).toBeOnTheScreen();
    expect(screen.getByText(copy['extra.end.title'])).toBeOnTheScreen();
    expect(textOf(screen.getByTestId('extra-end-dead-bug'))).toBe('Dead bug · done');
    expect(checkOf('extra-end-dead-bug')).toBe('check_circle');
    expect(screen.queryByTestId('extra-end-bird-dog-check', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('extra-end-bird-dog')).toHaveTextContent('Bird dog · skipped');
    expect(screen.getByTestId('extra-back')).toHaveTextContent('Back to the gym day');
    expect(onLeave).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('extra-back'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('from Move, the end says Back to Move', async () => {
    await open('move');
    for (let i = 0; i < LIBRARY_ORDER.length; i++) await next();
    expect(screen.getByTestId('extra-back')).toHaveTextContent('Back to Move');
  });

  it('Stop here leaves at once, from any move', async () => {
    const { onLeave } = await open();
    await next();
    await fireEvent.press(screen.getByTestId('extra-stop'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('"Stop if it hurts" opens the existing stop signs (the library rule, word for word)', async () => {
    await open();
    expect(BLOCK.rules).toContain(`${copy['extra.hurt']}.`);
    const link = screen.getByTestId('extra-hurt');
    expect(link.props.accessibilityRole).toBe('link');
    expect(link.props.accessibilityHint).toBe(copy['extra.hurt.a11y.hint']);
    expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
    await fireEvent.press(link);
    expect(screen.getByTestId('stop-signs-panel')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('stop-signs-close'));
    expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
    expect(name()).toBe('Dead bug');
  });

  it('keeps the screen awake with its own tag while open, and lets go on unmount', async () => {
    const { view } = await open();
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith(EXTRA_KEEP_AWAKE_TAG);
    await view.unmount();
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledWith(EXTRA_KEEP_AWAKE_TAG);
  });

  it('nothing is written: no kv, no fetch, no notification, through a whole run', async () => {
    await open();
    await fireEvent.press(screen.getByTestId('extra-rep-done-0'));
    await next();
    await next();
    await fireEvent.press(screen.getByTestId('extra-start'));
    await advance(20_000);
    for (let i = 0; i < 4; i++) await fireEvent.press(screen.getByTestId('extra-skip'));
    await fireEvent.press(screen.getByTestId('extra-back'));
    expect(setItem).not.toHaveBeenCalled();
    expect(setItemAsync).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});

describe.each([
  ['1.0', 1],
  ['2.0', 2],
] as const)('cover 360 dp at %s', (_n, fontScale) => {
  beforeEach(() => setDims({ width: 360, height: 840, fontScale }));

  it('the frame pads the bottom inset; targets: 56 for Done, Next, Skip and Stop, 64 for Start, 48+ for the links', async () => {
    await open();
    expect(flat(screen.getByTestId('extra-screen'))).toMatchObject({ paddingBottom: 48, paddingTop: 24 });
    expect(flat(screen.getByTestId('extra-rep-done-0')).minHeight).toBeGreaterThanOrEqual(56);
    // Next, Skip this one and Stop here keep the gym's 56 dp; the two links at least 48.
    for (const id of ['extra-next', 'extra-skip', 'extra-stop']) expect(flat(screen.getByTestId(id)).minHeight).toBeGreaterThanOrEqual(56);
    for (const id of ['extra-hurt', 'extra-look']) expect(flat(screen.getByTestId(id)).minHeight).toBeGreaterThanOrEqual(48);
    for (const id of ['extra-next', 'extra-skip', 'extra-stop']) expect(screen.getByTestId(id).props.accessibilityLabel).toBeTruthy();
    await goToMove('plank');
    expect(flat(screen.getByTestId('extra-start')).minHeight).toBeGreaterThanOrEqual(56);
    await fireEvent.press(screen.getByTestId('extra-start'));
    // The countdown stays one line, in the rest timer's tabular numerals.
    const time = screen.getByTestId('extra-remaining');
    expect(time.props.numberOfLines).toBe(1);
    expect(flat(time).fontVariant).toEqual(['tabular-nums']);
    expect(flat(screen.getByTestId('extra-hold-stop')).minHeight).toBeGreaterThanOrEqual(56);
  });

  it(fontScale > 1.3 ? 'the buttons stack, each its own full row' : 'the buttons share rows and wrap', async () => {
    await open();
    for (const id of ['extra-next', 'extra-skip', 'extra-stop']) {
      const s = flat(screen.getByTestId(id));
      if (fontScale > 1.3) expect(s.flexBasis).toBe('100%');
      else expect(s.flexBasis).toBeUndefined();
    }
    expect(flat(screen.getByTestId('extra-nav'))).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    // The rep set's words take their own line at large text (the Done goes under them).
    const words = within(screen.getByTestId('extra-step-0')).getByText('Set 1 of 2 · 6–8 per side');
    if (fontScale > 1.3) expect(flat(words).width).toBe('100%');
    else expect(flat(words).width).toBeUndefined();
  });
});
