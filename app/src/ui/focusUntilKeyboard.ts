/**
 * Focuses a text field and keeps trying until the keyboard is up. On a cold launch from an app
 * shortcut, Android drops a focus request that arrives before the window has input focus (logcat
 * "showSoftInput … view is not served"; QA 2 on #779: the "Log weight" keyboard opened 0–2 times
 * in 5). RN's focus() is a no-op for the field it already counts as focused, so a retry blurs it
 * first. Stops at the keyboard, after `tries` attempts, or when the returned stop() is called.
 */
import { Keyboard, TextInput } from 'react-native';
import type { ComponentRef, RefObject } from 'react';

export const FOCUS_RETRY_MS = 250;
export const FOCUS_TRIES = 12;

type Field = ComponentRef<typeof TextInput>;

export function focusUntilKeyboard(field: RefObject<Field | null>, tries = FOCUS_TRIES): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Declared before stop() can read it (Security on #782)
  let frame: number | null = null;
  const shown = Keyboard.addListener('keyboardDidShow', () => stop());
  function stop() {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
    shown.remove();
    if (frame !== null) cancelAnimationFrame(frame);
  }
  let n = 0;
  const attempt = () => {
    timer = null;
    const f = field.current;
    if (stopped) return;
    if (Keyboard.isVisible()) return stop();
    if (f) {
      if (TextInput.State.currentlyFocusedInput() === f) f.blur();
      f.focus();
    }
    n += 1;
    if (n >= tries) return stop();
    timer = setTimeout(attempt, FOCUS_RETRY_MS);
  };
  // The first try after the next frame, once the screen is laid out
  frame = requestAnimationFrame(attempt);
  return stop;
}
