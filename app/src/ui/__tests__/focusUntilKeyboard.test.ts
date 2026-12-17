/**
 * focusUntilKeyboard (QA 2 on #779): a cold shortcut launch's focus can be dropped by Android before
 * the window has input focus, so it tries again until the keyboard is up, and blurs first when RN
 * already counts the field as focused (its focus() is a no-op then).
 */
import { Keyboard, TextInput } from 'react-native';

import { FOCUS_RETRY_MS, FOCUS_TRIES, focusUntilKeyboard } from '../focusUntilKeyboard';

let visible = false;
let onShow: (() => void) | null = null;
let focused: unknown = null;
const field = { focus: jest.fn(() => void (focused = field)), blur: jest.fn(() => void (focused = null)) };
const ref = { current: field as never };

beforeEach(() => {
  jest.useFakeTimers();
  visible = false;
  onShow = null;
  focused = null;
  field.focus.mockClear();
  field.blur.mockClear();
  jest.spyOn(Keyboard, 'isVisible').mockImplementation(() => visible);
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((_e: string, h: () => void) => {
    onShow = h;
    return { remove: () => void (onShow = null) };
  }) as never);
  jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockImplementation(() => focused as never);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const frame = () => jest.advanceTimersByTime(16);

it('tries after the next frame, then again every retry while the keyboard stays down; blurs first once focused', () => {
  focusUntilKeyboard(ref);
  expect(field.focus).not.toHaveBeenCalled();
  frame();
  expect(field.focus).toHaveBeenCalledTimes(1);
  expect(field.blur).not.toHaveBeenCalled();
  jest.advanceTimersByTime(FOCUS_RETRY_MS);
  expect(field.focus).toHaveBeenCalledTimes(2);
  // RN counted it focused, the keyboard didn't come: blur, then focus again
  expect(field.blur).toHaveBeenCalledTimes(1);
});

it('stops once the keyboard is up', () => {
  focusUntilKeyboard(ref);
  frame();
  jest.advanceTimersByTime(FOCUS_RETRY_MS);
  visible = true;
  jest.advanceTimersByTime(FOCUS_RETRY_MS * 5);
  expect(field.focus).toHaveBeenCalledTimes(2);
});

it('stops on keyboardDidShow', () => {
  focusUntilKeyboard(ref);
  frame();
  onShow?.();
  jest.advanceTimersByTime(FOCUS_RETRY_MS * 5);
  expect(field.focus).toHaveBeenCalledTimes(1);
  expect(onShow).toBeNull();
});

it(`gives up after ${FOCUS_TRIES} tries`, () => {
  focusUntilKeyboard(ref);
  frame();
  jest.advanceTimersByTime(FOCUS_RETRY_MS * (FOCUS_TRIES + 5));
  expect(field.focus).toHaveBeenCalledTimes(FOCUS_TRIES);
  expect(onShow).toBeNull();
});

it('stop() ends it, before or after the first try', () => {
  focusUntilKeyboard(ref)();
  jest.advanceTimersByTime(FOCUS_RETRY_MS * 5);
  expect(field.focus).not.toHaveBeenCalled();
  const stop = focusUntilKeyboard(ref);
  frame();
  stop();
  jest.advanceTimersByTime(FOCUS_RETRY_MS * 5);
  expect(field.focus).toHaveBeenCalledTimes(1);
});
