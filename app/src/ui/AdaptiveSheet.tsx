/**
 * One sheet, two screens (brief §5). On the cover screen it is a bottom sheet or a
 * full-screen sheet; at 600 dp and up it opens in the right pane (with Back), as a
 * side sheet over the right edge, or as a menu anchored under the control that opened it.
 *
 * The tree has the same shape in every mode and only the styles change, so the
 * children keep their state when the phone unfolds mid-edit (brief §5, "Unfolding
 * mid-edit keeps the editor state"). In-screen, no native Modal: place it last in the
 * container it should cover (the screen, or the right pane for `inner: 'pane'`).
 *
 * Modal for screen readers: with no native Modal, TalkBack would walk out of the sheet into the
 * screen behind it. A screen that hosts sheets wraps itself in SheetHost and what lies behind
 * them in SheetBackground; while any sheet in the host is open, the background is hidden from
 * accessibility (`no-hide-descendants` on Android, `accessibilityElementsHidden` on iOS). On
 * open the sheet's title takes the screen reader's focus; on close it goes back to
 * `returnFocusRef` (the control that opened it) when given and no other sheet is open.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type HostInstance,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { title as titleStyle } from '@/theme/type';
import { Icon } from './Icon';
import { WIDE_MIN_DP } from './layout';

export const SIDE_SHEET_DP = 360;
export const ANCHORED_MENU_DP = 280;
const EDGE = 16;
/** Let the sheet lay out (and TalkBack see it) before moving the screen reader's focus. */
const FOCUS_DELAY_MS = 100;

interface SheetRegistry {
  /** One open sheet; the returned function closes it again. */
  register(): () => void;
  /** Whether any sheet in this host is open now. */
  anyOpen(): boolean;
}
const RegistryContext = createContext<SheetRegistry | null>(null);
const HiddenContext = createContext(false);

/** The scope of a screen's sheets: SheetBackground inside it hides while any of them is open. */
export function SheetHost({ children }: { children: ReactNode }) {
  const [count, setCount] = useState(0);
  const open = useRef(0);
  const register = useCallback(() => {
    open.current += 1;
    setCount(open.current);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      open.current -= 1;
      setCount(open.current);
    };
  }, []);
  const registry = useMemo<SheetRegistry>(() => ({ register, anyOpen: () => open.current > 0 }), [register]);
  return (
    <RegistryContext.Provider value={registry}>
      <HiddenContext.Provider value={count > 0}>{children}</HiddenContext.Provider>
    </RegistryContext.Provider>
  );
}

/** What lies behind the host's sheets: hidden from screen readers while one is open. */
export function SheetBackground({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const hidden = useContext(HiddenContext);
  return (
    <View
      testID={testID}
      style={style}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={hidden}
    >
      {children}
    </View>
  );
}

function focusOn(target: HostInstance | null | undefined) {
  if (target) AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
}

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
  /** The control that opened it: the screen reader's focus goes back there on close. */
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
}

export function AdaptiveSheet({ open, onClose, cover, inner, anchor, title, children, testID = 'sheet', returnFocusRef }: AdaptiveSheetProps) {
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
  // Modal for screen readers: the host's background hides before the sheet paints.
  const registry = useContext(RegistryContext);
  useLayoutEffect(() => {
    if (!open || !registry) return;
    return registry.register();
  }, [open, registry]);
  // Focus moves to the title on open, and back to the opener on close (or unmount while open),
  // unless another sheet has opened meanwhile (it takes the focus itself).
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  const returnTo = useRef(returnFocusRef);
  useEffect(() => {
    returnTo.current = returnFocusRef;
  }, [returnFocusRef]);
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => focusOn(titleRef.current), FOCUS_DELAY_MS);
    return () => {
      clearTimeout(id);
      const back = returnTo.current;
      if (!back) return;
      setTimeout(() => {
        if (!registry?.anyOpen()) focusOn(back.current);
      }, FOCUS_DELAY_MS);
    };
  }, [open, registry]);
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
          <Text ref={titleRef} testID={`${testID}-title`} accessibilityRole="header" style={[titleStyle, styles.title, { color: t.text }]}>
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
