import { act, renderHook } from '@testing-library/react-native';
import { DeviceEventEmitter, TextInput } from 'react-native';

import { KEYBOARD_GAP, scrollToClear, useKeyboardAwareScroll } from '../useKeyboardAwareScroll';

describe('scrollToClear', () => {
  it('scrolls just enough to put the field above the keyboard, with a gap', () => {
    expect(scrollToClear(1900, 1500)).toBe(400 + KEYBOARD_GAP);
  });
  it('does nothing when the field is already clear', () => {
    expect(scrollToClear(1000, 1500)).toBe(0);
    expect(scrollToClear(1500 - KEYBOARD_GAP, 1500)).toBe(0);
  });
});

describe('useKeyboardAwareScroll', () => {
  const show = (height: number, screenY: number) =>
    act(async () => {
      DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height, screenY, screenX: 0, width: 360 } });
    });
  let raf: jest.SpyInstance;
  beforeEach(() => {
    raf = jest.spyOn(global, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 0;
    });
  });
  afterEach(() => {
    raf.mockRestore();
    jest.restoreAllMocks();
  });

  it('scrolls the focused field (whichever it is) clear of the keyboard, from where the view is', async () => {
    const { result } = await renderHook(() => useKeyboardAwareScroll());
    const scrollTo = jest.fn();
    (result.current.scrollRef as { current: unknown }).current = { scrollTo };
    await act(async () => result.current.onScroll({ nativeEvent: { contentOffset: { y: 120 } } }));
    // A field whose bottom is at window y 700 + 60, under a keyboard starting at y 500.
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 700, 300, 60),
    } as never);
    await show(340, 500);
    expect(scrollTo).toHaveBeenCalledWith({ y: 120 + 260 + KEYBOARD_GAP, animated: true });
    expect(result.current.keyboardHeight).toBe(340);
    expect(result.current.padding(24)).toEqual({ paddingBottom: 364 });
  });

  it('leaves the view alone when no field has focus, or the field is already clear', async () => {
    const { result } = await renderHook(() => useKeyboardAwareScroll());
    const scrollTo = jest.fn();
    (result.current.scrollRef as { current: unknown }).current = { scrollTo };
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(null as never);
    await show(300, 540);
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 200, 300, 60),
    } as never);
    await show(300, 540);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('the padding goes back when the keyboard hides', async () => {
    const { result } = await renderHook(() => useKeyboardAwareScroll());
    await show(300, 540);
    expect(result.current.padding(96)).toEqual({ paddingBottom: 396 });
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidHide', { endCoordinates: { height: 0, screenY: 840, screenX: 0, width: 360 } });
    });
    expect(result.current.padding(96)).toEqual({ paddingBottom: 96 });
  });
});
