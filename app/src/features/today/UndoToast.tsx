import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label } from '@/theme/type';
import { useAnnounceUnderSheet, useCoveredBySheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { UNDO_TOAST_MS } from '@/ui/toast';

/** How long an Undo stays on screen: the app-wide toast-with-an-action time (10 s). */
export const UNDO_MS = UNDO_TOAST_MS;
/** The shortest Undo window while a screen reader is on. */
export const SCREEN_READER_UNDO_MS = 15_000;

/** How long Undo stays: the user's recommended timeout, longer with a screen reader on. */
export async function undoTimeoutMs(): Promise<number> {
  try {
    const [recommended, reader] = await Promise.all([
      AccessibilityInfo.getRecommendedTimeoutMillis(UNDO_MS),
      AccessibilityInfo.isScreenReaderEnabled(),
    ]);
    return Math.max(UNDO_MS, recommended, reader ? SCREEN_READER_UNDO_MS : 0);
  } catch {
    return UNDO_MS;
  }
}

export interface Toast {
  id: number;
  message: string;
  /** Null: a notice with nothing to undo (no Undo button, an info icon). */
  onUndo: (() => void) | null;
  /**
   * 'top': under the screen's header instead of at the bottom. For a toast about controls that sit
   * low on the screen, so it never covers them (the water buttons at large text, UX deep dive #6).
   */
  place?: 'top' | 'bottom';
}

interface ActiveToast extends Toast {
  /** Runs when the toast goes without Undo (a deferred delete commits here). */
  onExpire?: () => void;
}

/** Whether a screen reader (TalkBack) is on, kept current. */
function useScreenReaderOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.resolve(AccessibilityInfo.isScreenReaderEnabled())
      .then((v) => {
        if (live) setOn(v === true);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', (v: boolean) => setOn(v));
    return () => {
      live = false;
      sub?.remove();
    };
  }, []);
  return on;
}

/**
 * One toast at a time, for UNDO_MS. A new toast, the timeout or unmounting ends the
 * current one and runs its onExpire; Undo ends it and runs onUndo instead.
 *
 * With a screen reader on, a modal sheet over the screen hides the toast (its words are announced
 * with "Undo available after closing", ui/AdaptiveSheet), so its time stands still while the sheet
 * is open: a toast shown under a sheet starts held, and when the sheet closes it runs again with at
 * least SCREEN_READER_UNDO_MS left. With no screen reader its time runs as usual (the toast stays
 * in sight under the scrim, as before): holding it would only keep a deferred delete waiting.
 */
export function useUndoToast() {
  const [toast, setToast] = useState<ActiveToast | null>(null);
  const current = useRef<ActiveToast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When the running timer ends (epoch ms), or null while none runs. */
  const deadline = useRef<number | null>(null);
  /** The time left while held under a sheet, or null when not held. */
  const held = useRef<number | null>(null);
  const nextId = useRef(1);
  // Long enough to reach with TalkBack: Android's "Time to take action" setting, and never under
  // SCREEN_READER_UNDO_MS while a screen reader is on (WCAG 2.2.1)
  const timeout = useRef(UNDO_MS);
  useEffect(() => {
    let alive = true;
    void undoTimeoutMs().then((ms) => {
      if (alive) timeout.current = ms;
    });
    return () => {
      alive = false;
    };
  }, []);
  const reader = useScreenReaderOn();
  const readerNow = useRef(reader);
  const covered = useCoveredBySheet();
  const holding = reader && covered;
  const holdingNow = useRef(holding);
  useEffect(() => {
    readerNow.current = reader;
  }, [reader]);

  const stopTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    deadline.current = null;
  }, []);

  const end = useCallback(
    (expire: boolean) => {
      stopTimer();
      held.current = null;
      const cur = current.current;
      current.current = null;
      setToast(null);
      if (expire) cur?.onExpire?.();
      return cur;
    },
    [stopTimer],
  );

  const run = useCallback(
    (ms: number) => {
      stopTimer();
      deadline.current = Date.now() + ms;
      timer.current = setTimeout(() => end(true), ms);
    },
    [end, stopTimer],
  );

  const show = useCallback(
    (message: string, onUndo: (() => void) | null, onExpire?: () => void, opts?: { place?: 'top' | 'bottom' }) => {
      end(true);
      const next: ActiveToast = { id: nextId.current++, message, onUndo, onExpire, place: opts?.place };
      current.current = next;
      setToast(next);
      const shownAt = Date.now();
      // The time as known now: a screen reader on (kept current by its listener) gets at least
      // SCREEN_READER_UNDO_MS, even if it wasn't reported when the screen mounted (QA 1).
      const ms = Math.max(timeout.current, readerNow.current ? SCREEN_READER_UNDO_MS : 0);
      // Shown under an open sheet with a screen reader on: held until the sheet closes.
      if (holdingNow.current) held.current = ms;
      else run(ms);
      // Asked again for this toast: a longer answer (TalkBack just turned on, or "Time to take
      // action" changed) extends it; a shorter one never cuts it.
      void undoTimeoutMs().then((fresh) => {
        timeout.current = fresh;
        if (current.current?.id !== next.id || fresh <= ms) return;
        if (held.current !== null) held.current = Math.max(held.current, fresh - (Date.now() - shownAt));
        else if (deadline.current !== null) {
          const left = fresh - (Date.now() - shownAt);
          if (left > deadline.current - Date.now()) run(left);
        }
      });
    },
    [end, run],
  );

  // A sheet opens or closes (or the screen reader goes on or off) while a toast shows.
  useEffect(() => {
    holdingNow.current = holding;
    if (!current.current) return;
    if (holding && held.current === null && deadline.current !== null) {
      held.current = Math.max(0, deadline.current - Date.now());
      stopTimer();
    } else if (!holding && held.current !== null) {
      const left = held.current;
      held.current = null;
      run(Math.max(left, SCREEN_READER_UNDO_MS));
    }
  }, [holding, run, stopTimer]);

  const undo = useCallback(() => end(false)?.onUndo?.(), [end]);

  useEffect(() => () => void end(true), [end]);
  return { toast, show, undo };
}

/** A toast with an Undo action (copy: "Meal deleted · Undo", "Added …"), at the bottom or (`place: 'top'`) the top. */
export function UndoToast({ toast, onUndo }: { toast: Toast | null; onUndo: () => void }) {
  const { t } = useTheme();
  // Above the system navigation / taskbar (edge-to-edge): seen on the inner screen.
  const insets = useSafeAreaInsets();
  useAnnounceUnderSheet(toast?.message, toast?.id, toast?.onUndo ? 'Undo' : null);
  if (!toast) return null;
  return (
    <View testID="undo-toast" pointerEvents="box-none" style={[styles.wrap, toast.place === 'top' ? { top: 12 } : { bottom: 12 + insets.bottom }]}>
      <View
        accessibilityLiveRegion="polite"
        style={[styles.toast, { backgroundColor: t.text }]}
      >
        <Icon name={toast.onUndo ? 'check_circle' : 'info'} size={20} color={t.bg} />
        <Text numberOfLines={3} style={[body, { color: t.bg, flex: 1 }]}>
          {toast.message}
        </Text>
        {toast.onUndo ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Undo" onPress={onUndo} style={styles.undo}>
            <Text style={[label, { color: t.bg, fontFamily: fonts.body600 }]}>Undo</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16 },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: radii.md,
    paddingLeft: 14,
    minHeight: 56,
  },
  undo: { minWidth: 64, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
});
