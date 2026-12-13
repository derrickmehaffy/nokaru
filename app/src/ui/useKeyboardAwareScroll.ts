/**
 * Keeps the focused text field above the keyboard, for any screen whose fields sit in a ScrollView.
 *
 * Android 15+ draws apps edge to edge, so `adjustResize` (set in the manifest) no longer shrinks the
 * window for the keyboard, and a ScrollView no longer moves the focused field up on its own. On the
 * Fold's cover screen the keyboard covered the Today composer and the meal screen's fields.
 *
 * Use it once per screen:
 *
 *   const kb = useKeyboardAwareScroll();
 *   <ScrollView ref={kb.scrollRef} onScroll={kb.onScroll} scrollEventThrottle={32}
 *     contentContainerStyle={[styles.content, kb.padding(24)]}>
 *
 * When the keyboard shows (or changes size), the field that has focus (TextInput.State) is measured
 * and the view scrolls just enough to put its bottom above the keyboard, with a gap. While the
 * keyboard is up, the content is padded by its height, so a field at the end can scroll that far.
 * No per-field wiring: every TextInput in the ScrollView is covered.
 */
import { useEffect, useRef, useState } from 'react';
import { Keyboard, TextInput, type KeyboardEvent, type ScrollViewInstance } from 'react-native';

/** Space kept between the field's bottom and the keyboard's top. */
export const KEYBOARD_GAP = 16;

/** How far to scroll so a field ending at `fieldBottom` (window y) clears a keyboard whose top is at `keyboardTop`. */
export function scrollToClear(fieldBottom: number, keyboardTop: number, gap = KEYBOARD_GAP): number {
  return Math.max(0, Math.ceil(fieldBottom + gap - keyboardTop));
}

type Measurable = { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void };

/**
 * A field whose controls sit beside or under it (Today's meal box: photo and Send, which stack under
 * the field at large text) can name the view to keep clear of the keyboard instead of the field
 * alone (UX deep dive #6: Send half under the tab bar at 2.0).
 */
const revealTargets = new WeakMap<object, { current: Measurable | null }>();
export function revealWithField(field: object | null, target: { current: Measurable | null }): () => void {
  if (!field) return () => undefined;
  revealTargets.set(field, target);
  return () => {
    if (revealTargets.get(field) === target) revealTargets.delete(field);
  };
}

export function useKeyboardAwareScroll() {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const reveal = (e: KeyboardEvent) => {
      setKeyboardHeight(e.endCoordinates.height);
      const focused = TextInput.State.currentlyFocusedInput() as Measurable | null;
      const field = (focused && revealTargets.get(focused)?.current) ?? focused;
      if (!field?.measureInWindow) return;
      // After the padding is laid out, so even the last field can scroll clear.
      requestAnimationFrame(() => {
        field.measureInWindow?.((_x, y, _w, h) => {
          const by = scrollToClear(y + h, e.endCoordinates.screenY);
          if (by > 0) scrollRef.current?.scrollTo({ y: offset.current + by, animated: true });
        });
      });
    };
    const subs = [
      Keyboard.addListener('keyboardDidShow', reveal),
      Keyboard.addListener('keyboardDidChangeFrame', reveal),
      Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0)),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);

  return {
    scrollRef,
    keyboardHeight,
    /** The ScrollView's onScroll: remembers where it is, so a reveal scrolls from there. */
    onScroll: (e: { nativeEvent: { contentOffset: { y: number } } }) => {
      offset.current = e.nativeEvent.contentOffset.y;
    },
    /** The content's bottom padding: `base`, plus the keyboard's height while it is up. */
    padding: (base: number) => ({ paddingBottom: base + keyboardHeight }),
  };
}
