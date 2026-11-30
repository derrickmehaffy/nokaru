/**
 * One sheet, two screens (brief §5). On the cover screen it is a bottom sheet or a
 * full-screen sheet; at 600 dp and up it opens in the right pane (with Back), as a
 * side sheet over the right edge, or as a menu anchored under the control that opened it.
 *
 * The tree has the same shape in every mode and only the styles change, so the
 * children keep their state when the phone unfolds mid-edit (brief §5, "Unfolding
 * mid-edit keeps the editor state"). In-screen, no native Modal: place it last in the
 * container it should cover (the screen, or the right pane for `inner: 'pane'`).
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { title as titleStyle } from '@/theme/type';
import { Icon } from './Icon';
import { WIDE_MIN_DP } from './layout';

export const SIDE_SHEET_DP = 360;
export const ANCHORED_MENU_DP = 280;
const EDGE = 16;

type Mode = 'bottom' | 'full' | 'pane' | 'side' | 'anchored';

export interface AdaptiveSheetProps {
  open: boolean;
  onClose(): void;
  cover: 'bottom' | 'full';
  inner: 'pane' | 'side' | 'anchored';
  /** Window coordinates of the control that opened it (`inner: 'anchored'`). */
  anchor?: { x: number; y: number };
  title: string;
  children: ReactNode;
  testID?: string;
}

export function AdaptiveSheet({ open, onClose, cover, inner, anchor, title, children, testID = 'sheet' }: AdaptiveSheetProps) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Android Back closes the sheet (and keeps the screen under it), like its own Back and
  // scrim. Registered only while open; the latest onClose is used.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close.current();
      return true;
    });
    return () => sub.remove();
  }, [open]);
  if (!open) return null;
  const mode: Mode = width >= WIDE_MIN_DP ? inner : cover;
  const back = mode === 'full' || mode === 'pane';

  let panel: ViewStyle;
  let scrim: string;
  switch (mode) {
    case 'bottom':
      panel = {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        maxHeight: '90%',
        borderTopLeftRadius: radii.lg,
        borderTopRightRadius: radii.lg,
        paddingBottom: insets.bottom + 20,
      };
      scrim = 'rgba(0,0,0,0.55)';
      break;
    case 'full':
      panel = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, paddingTop: insets.top, paddingBottom: insets.bottom + 20 };
      scrim = 'transparent';
      break;
    case 'pane':
      panel = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, paddingBottom: insets.bottom + 20 };
      scrim = 'transparent';
      break;
    case 'side':
      panel = {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        width: Math.min(SIDE_SHEET_DP, width),
        borderTopLeftRadius: radii.lg,
        borderBottomLeftRadius: radii.lg,
        paddingTop: insets.top + 8,
        paddingBottom: insets.bottom + 20,
      };
      scrim = 'rgba(0,0,0,0.55)';
      break;
    case 'anchored': {
      const x = anchor?.x ?? width - EDGE;
      const y = anchor?.y ?? insets.top + EDGE;
      const top = Math.max(insets.top + EDGE, Math.min(y, height - 240));
      panel = {
        position: 'absolute',
        width: ANCHORED_MENU_DP,
        left: Math.max(EDGE, Math.min(x - ANCHORED_MENU_DP / 2, width - ANCHORED_MENU_DP - EDGE)),
        top,
        // It ends above the bottom edge (and the navigation bar); longer content scrolls inside.
        maxHeight: height - top - EDGE - insets.bottom,
        borderRadius: radii.md,
        elevation: 8,
      };
      scrim = 'rgba(0,0,0,0.2)';
      break;
    }
  }

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Pressable
        testID={`${testID}-scrim`}
        accessibilityLabel="Close"
        accessibilityRole="button"
        onPress={onClose}
        style={[StyleSheet.absoluteFill, { backgroundColor: scrim }]}
      />
      <View
        testID={`${testID}-panel`}
        accessibilityViewIsModal
        style={[styles.panel, { backgroundColor: t.surface }, panel]}
      >
        <View style={styles.header}>
          {mode === 'bottom' ? <View style={[styles.grabber, { backgroundColor: t.border }]} /> : null}
          {back ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={onClose}
              style={[styles.back, { backgroundColor: t.surfaceHi }]}
            >
              <Icon name="arrow_back" color={t.text} />
            </Pressable>
          ) : null}
          <Text accessibilityRole="header" style={[titleStyle, styles.title, { color: t.text }]}>
            {title}
          </Text>
        </View>
        <ScrollView
          style={styles.content}
          contentContainerStyle={styles.contentInner}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { overflow: 'hidden' },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  grabber: { width: 36, height: 4, borderRadius: radii.full, position: 'absolute', top: 6, alignSelf: 'center', left: '50%', marginLeft: -18 },
  back: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  title: { flexShrink: 1, paddingTop: 8 },
  content: { flexGrow: 0, flexShrink: 1 },
  contentInner: { paddingHorizontal: 20, paddingBottom: 12, gap: 12 },
});
