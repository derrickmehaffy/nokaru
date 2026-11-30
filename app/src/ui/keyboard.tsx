/**
 * Screens with a text field and a button under it, above the keyboard (SEC-060b, after GD5).
 *
 * The app is edge to edge, so the window doesn't resize under the keyboard (the manifest's
 * adjustResize has no effect; GD5 measured it on the device). A screen that wants the
 * resize lifts itself by `useKeyboardCover()`: the keyboard's height plus the navigation bar's
 * inset, since RN's Android height leaves out the bar under it. The scroll window then ends at the
 * keyboard's top, and Android's own focus scroll keeps the field in it.
 *
 * The button under the field is brought into the lifted window with `useKeepAboveKeyboard`: the
 * scroll view takes its props and a `KeyboardHost`, the button is wrapped in `KeepAboveKeyboard`,
 * and every View between the scroll content and the button is a `KeyboardGroup`, so the button's
 * y in the content is the sum of the onLayout y's (no async measure, as in GD5). It is checked
 * only for a moment after the keyboard opens (Android's focus scroll can land after ours), never
 * with a finger on the list and never without a keyboard. It never scrolls the focused field off
 * the top: when both don't fit, the field wins.
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Keyboard,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  type ViewProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { revealBy } from './reveal';

/** Room left between the button and the keyboard (GD5's weight field uses the same). */
export const KEYBOARD_GAP = 8;
/** How long after the keyboard opens the button is checked again (GD5). */
export const KEYBOARD_SETTLE_MS = 1000;
/** How long the list must be still before that check. */
export const KEYBOARD_SETTLE_IDLE_MS = 120;

/**
 * What the keyboard covers at the bottom of the screen, in dp: its height plus the navigation
 * bar's inset while it's up, else 0. `enabled` false never subscribes and is always 0.
 */
export function useKeyboardCover(enabled = true): number {
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState(() => (enabled && Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0));
  useEffect(() => {
    if (!enabled) return;
    const shown = Keyboard.addListener('keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [enabled]);
  return enabled && height > 0 ? height + insets.bottom : 0;
}

/** A View between the scroll content and the button; its onLayout y (in its parent) is kept by the host. */
interface Group {
  id: string;
  parent: Group | null;
}

interface Target {
  owner: object;
  group: Group;
  y: number;
  height: number;
}

interface Host {
  root: Group;
  setGroupY: (id: string, y: number) => void;
  setTarget: (t: Target) => void;
  clearTarget: (owner: object) => void;
  check: () => void;
}

const HostContext = createContext<Host | null>(null);
const GroupContext = createContext<Group | null>(null);

function contentY(group: Group | null, ys: ReadonlyMap<string, number>): number {
  let y = 0;
  let node = group;
  for (let i = 0; node && i < 1000; i++) {
    y += ys.get(node.id) ?? 0;
    node = node.parent;
  }
  return y;
}

/**
 * Brings the `KeepAboveKeyboard` button into the scroll window while the keyboard is up. `lifted`
 * is the cover the screen lifts itself by (0 with no keyboard: nothing moves). Spread
 * `scrollProps` on the ScrollView and wrap its content in `<KeyboardHost host={host}>`.
 */
export function useKeepAboveKeyboard(lifted: number) {
  const scroll = useRef<ScrollViewInstance | null>(null);
  const groupYs = useRef(new Map<string, number>());
  const geom = useRef({ offset: 0, height: 0 });
  const target = useRef<Target | null>(null);
  const finger = useRef(false);
  const settle = useRef<{ until: number; timer: ReturnType<typeof setTimeout> | null }>({ until: 0, timer: null });

  const check = useCallback(() => {
    const t = target.current;
    const g = geom.current;
    if (!t || g.height <= 0 || finger.current || Date.now() >= settle.current.until) return;
    // The window already ends at the keyboard's top (the screen is lifted), so nothing covers it.
    const want = revealBy(contentY(t.group, groupYs.current) + t.y, t.height, { offset: g.offset, height: g.height, cover: 0 }, KEYBOARD_GAP);
    if (want <= 0) return;
    const go = (cap: number) => {
      const dy = Math.min(want, cap);
      if (dy > 0) scroll.current?.scrollTo({ y: g.offset + dy, animated: true });
    };
    // Never so far that the field being typed in goes off the top: when both don't fit (large
    // text, a short window), the field wins. Fabric measures synchronously.
    const field = TextInput.State.currentlyFocusedInput();
    const content = scroll.current?.getInnerViewRef();
    if (!field || !content) return go(Infinity);
    field.measureLayout(
      content,
      (_x, y) => go(Math.floor(y - g.offset - KEYBOARD_GAP)),
      () => go(Infinity),
    );
  }, []);

  const up = useRef(lifted > 0);
  useEffect(() => {
    up.current = lifted > 0;
    const s = settle.current;
    s.until = lifted > 0 ? Date.now() + KEYBOARD_SETTLE_MS : 0;
    check();
    return () => {
      if (s.timer) clearTimeout(s.timer);
      s.timer = null;
    };
  }, [lifted, check]);

  /**
   * Focus moved to another field while the keyboard stays up (no new keyboard event): check
   * again, for the same moment. Pass it to the fields' onFocus. Does nothing without a keyboard.
   */
  const recheck = useCallback(() => {
    if (!up.current) return;
    settle.current.until = Date.now() + KEYBOARD_SETTLE_MS;
    check();
  }, [check]);

  const [root] = useState<Group>(() => ({ id: 'root', parent: null }));
  const host = useMemo<Host>(
    () => ({
      root,
      setGroupY: (id, y) => {
        groupYs.current.set(id, y);
      },
      setTarget: (t) => {
        target.current = t;
      },
      clearTarget: (owner) => {
        if (target.current?.owner === owner) target.current = null;
      },
      check,
    }),
    [root, check],
  );

  const scrollProps = {
    ref: scroll,
    scrollEventThrottle: 16,
    onLayout: (e: LayoutChangeEvent) => {
      geom.current.height = e.nativeEvent.layout.height;
      check();
    },
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      geom.current.offset = e.nativeEvent.contentOffset.y;
      const s = settle.current;
      if (Date.now() < s.until && !finger.current) {
        if (s.timer) clearTimeout(s.timer);
        s.timer = setTimeout(() => {
          s.timer = null;
          check();
        }, KEYBOARD_SETTLE_IDLE_MS);
      }
    },
    onTouchStart: () => {
      finger.current = true;
    },
    onScrollBeginDrag: () => {
      finger.current = true;
    },
    onTouchEnd: () => {
      finger.current = false;
    },
    onTouchCancel: () => {
      finger.current = false;
    },
    onScrollEndDrag: () => {
      finger.current = false;
    },
  };
  return { scrollProps, host, recheck };
}

export function KeyboardHost({ host, children }: { host: ReturnType<typeof useKeepAboveKeyboard>['host']; children: ReactNode }) {
  return (
    <HostContext.Provider value={host}>
      <GroupContext.Provider value={host.root}>{children}</GroupContext.Provider>
    </HostContext.Provider>
  );
}

/** A View between the scroll content and a `KeepAboveKeyboard` button. */
export function KeyboardGroup({ onLayout, ...props }: ViewProps) {
  const host = useContext(HostContext);
  const parent = useContext(GroupContext);
  const id = useId();
  const node = useMemo<Group>(() => ({ id, parent }), [id, parent]);
  return (
    <GroupContext.Provider value={node}>
      <View
        {...props}
        onLayout={(e) => {
          onLayout?.(e);
          host?.setGroupY(id, e.nativeEvent.layout.y);
          host?.check();
        }}
      />
    </GroupContext.Provider>
  );
}

/** Wraps the button that stays above the keyboard while typing (one per screen). */
export function KeepAboveKeyboard({ onLayout, ...props }: ViewProps) {
  const host = useContext(HostContext);
  const group = useContext(GroupContext);
  const [owner] = useState(() => ({}));
  useEffect(() => () => host?.clearTarget(owner), [host, owner]);
  return (
    <View
      {...props}
      onLayout={(e) => {
        onLayout?.(e);
        if (!host || !group) return;
        const { y, height } = e.nativeEvent.layout;
        host.setTarget({ owner, group, y, height });
        host.check();
      }}
    />
  );
}
