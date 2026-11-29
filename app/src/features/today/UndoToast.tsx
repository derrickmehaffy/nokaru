import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';

/** How long an Undo stays on screen. */
export const UNDO_MS = 5000;

export interface Toast {
  id: number;
  message: string;
  onUndo: () => void;
}

interface ActiveToast extends Toast {
  /** Runs when the toast goes without Undo (a deferred delete commits here). */
  onExpire?: () => void;
}

/**
 * One toast at a time, for UNDO_MS. A new toast, the timeout or unmounting ends the
 * current one and runs its onExpire; Undo ends it and runs onUndo instead.
 */
export function useUndoToast() {
  const [toast, setToast] = useState<ActiveToast | null>(null);
  const current = useRef<ActiveToast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextId = useRef(1);

  const end = useCallback((expire: boolean) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const cur = current.current;
    current.current = null;
    setToast(null);
    if (expire) cur?.onExpire?.();
    return cur;
  }, []);

  const show = useCallback(
    (message: string, onUndo: () => void, onExpire?: () => void) => {
      end(true);
      const next: ActiveToast = { id: nextId.current++, message, onUndo, onExpire };
      current.current = next;
      setToast(next);
      timer.current = setTimeout(() => end(true), UNDO_MS);
    },
    [end],
  );

  const undo = useCallback(() => end(false)?.onUndo(), [end]);

  useEffect(() => () => void end(true), [end]);
  return { toast, show, undo };
}

/** Bottom toast with an Undo action (copy: "Meal deleted · Undo", "Added …"). */
export function UndoToast({ toast, onUndo }: { toast: Toast | null; onUndo: () => void }) {
  const { t } = useTheme();
  // Above the system navigation / taskbar (edge-to-edge): seen on the inner screen.
  const insets = useSafeAreaInsets();
  if (!toast) return null;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: 12 + insets.bottom }]}>
      <View
        accessibilityLiveRegion="polite"
        style={[styles.toast, { backgroundColor: t.text }]}
      >
        <Icon name="check_circle" size={20} color={t.bg} />
        <Text numberOfLines={2} style={[body, { color: t.bg, flex: 1 }]}>
          {toast.message}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Undo" onPress={onUndo} style={styles.undo}>
          <Text style={[label, { color: t.bg, fontFamily: fonts.body600 }]}>Undo</Text>
        </Pressable>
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
