/** useUndoToast's time on screen (QA 1): asked for each toast, not only when the screen mounts. */
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, Pressable, Text } from 'react-native';

import { SCREEN_READER_UNDO_MS, UNDO_MS, UndoToast, useUndoToast } from '@/features/today/UndoToast';
import { ThemeProvider } from '@/theme/ThemeProvider';

let readerOn = false;
const expire = jest.fn();

/** A screen with Today's undo toast: one button shows a toast whose end calls `expire`. */
function Harness() {
  const { toast, show, undo } = useUndoToast();
  return (
    <>
      <Pressable accessibilityRole="button" onPress={() => show('Meal deleted', () => undefined, expire)}>
        <Text>Delete</Text>
      </Pressable>
      <UndoToast toast={toast} onUndo={undo} />
    </>
  );
}
const routes = {
  _layout: () => (
    <ThemeProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeProvider>
  ),
  index: Harness,
};

beforeEach(() => {
  jest.useFakeTimers();
  readerOn = false;
  expire.mockClear();
  jest.spyOn(AccessibilityInfo, 'getRecommendedTimeoutMillis').mockImplementation(async (ms: number) => ms);
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockImplementation(async () => readerOn);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function mountThenDelete(before?: () => void) {
  await renderRouter(routes, { initialUrl: '/' });
  await act(async () => undefined); // the mount's own query settles: no screen reader then
  before?.();
  await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
  expect(screen.getByText('Meal deleted')).toBeOnTheScreen();
}
const wait = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

it('TalkBack turned on after mount (its listener): 15 s from the live state, though both queries say no (QA 2 on #279)', async () => {
  // Both queries (at mount and per toast) say "no screen reader": only the listener knows
  let changed: ((on: boolean) => void) | null = null;
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((event: string, handler: (on: boolean) => void) => {
    if (event === 'screenReaderChanged') changed = handler;
    return { remove: jest.fn() };
  }) as never);
  await renderRouter(routes, { initialUrl: '/' });
  await act(async () => undefined);
  await act(async () => {
    changed?.(true);
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
  await wait(UNDO_MS + 1000);
  expect(expire).not.toHaveBeenCalled();
  await wait(SCREEN_READER_UNDO_MS - UNDO_MS);
  expect(expire).toHaveBeenCalledTimes(1);
});

it('TalkBack on since mount, but never reported: the toast still gets 15 s', async () => {
  await mountThenDelete(() => {
    readerOn = true; // turned on later, with no screenReaderChanged event seen
  });
  await wait(UNDO_MS + 1000);
  expect(screen.getByRole('button', { name: 'Undo' })).toBeOnTheScreen();
  expect(expire).not.toHaveBeenCalled();
  await wait(SCREEN_READER_UNDO_MS - UNDO_MS);
  expect(screen.queryByText('Meal deleted')).toBeNull();
  expect(expire).toHaveBeenCalledTimes(1);
});

it('a longer "Time to take action" set after mount counts for the next toast', async () => {
  await mountThenDelete(() => {
    jest.mocked(AccessibilityInfo.getRecommendedTimeoutMillis).mockResolvedValue(30_000);
  });
  await wait(29_000);
  expect(expire).not.toHaveBeenCalled();
  await wait(1_500);
  expect(expire).toHaveBeenCalledTimes(1);
});

it('no screen reader: 10 s, the app-wide toast time', async () => {
  await mountThenDelete();
  await wait(UNDO_MS - 100);
  expect(expire).not.toHaveBeenCalled();
  await wait(200);
  expect(expire).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Meal deleted')).toBeNull();
});
