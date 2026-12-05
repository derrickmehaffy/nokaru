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
 * Modal for screen readers, by default: with no native Modal, TalkBack would walk out of the
 * sheet into the screen behind it. The root layout mounts one SheetRoot around the whole app. An
 * open sheet is drawn by that host, above the app, and the app (everything behind every sheet) is
 * hidden from accessibility while it's open (`no-hide-descendants` on Android,
 * `accessibilityElementsHidden` on iOS). No screen wires anything.
 * - No visual change: an invisible stand-in stays where the sheet used to render (the container
 *   it covers), and the host draws the sheet over exactly that area, measured before the paint.
 * - The tree shape stays the same: the sheet keeps one place in the host in every mode, so its
 *   children keep their state across a fold.
 * - Stacked sheets: a sheet is hidden while a modal sheet opened after it is open, so only the top
 *   one is reachable.
 * - `inner: 'pane'` at 600 dp and up is not modal: the pane sits beside the list, it doesn't
 *   cover it, so the list stays reachable. What it does cover in its pane (the content a
 *   `SheetPane` wraps in `SheetPaneContent`) is hidden while it's open. The same sheet on the cover
 *   (a bottom sheet) is modal.
 * - Android Back closes the top sheet only (`useBackCloses`, also used by the settings Sheet).
 * - Whatever the screen draws itself (a toast, say) is behind the host: hidden from accessibility
 *   and under the scrim while a sheet is open. Toasts use `useAnnounceUnderSheet` so a toast that
 *   appears then is still spoken, with a note when its action (Undo, Change) waits for the sheet.
 * - Opt-out: `modal={false}` renders the sheet in place, as before the host, and hides nothing.
 *   No caller needs it today.
 * - Without a SheetRoot (a screen rendered alone in a test), the sheet renders in place.
 * - A sheet inside a native Modal (its own window) needs a SheetRoot inside that Modal, or the app's
 *   host would draw it in the main window, under the Modal (GymPicker).
 * - The host only places what the sheet built, so the sheet's own hooks (Android Back, focus,
 *   theme, insets, and later a keyboard lift on the panel) still run where the sheet is. The
 *   content loses only context provided by its screen; today's sheets use only root providers.
 * On open the sheet's title takes the screen reader's focus; on close it goes back to
 * `returnFocusRef` (the control that opened it) when given and no other sheet is open.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactElement,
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

/** Where a sheet sits in the host: its container's distance from each edge of the host. */
interface Gaps {
  top: number;
  left: number;
  right: number;
  bottom: number;
}
interface Entry {
  id: string;
  element: ReactElement;
  gaps: Gaps | null;
  /** Hides the app, and the sheets under it, while open. */
  modal: boolean;
}
interface SheetRootApi {
  /** Adds the sheet on top, or updates it where it is. */
  show(entry: Entry): void;
  hide(id: string): void;
  /** Whether any sheet is open now. */
  anyOpen(): boolean;
  /** The host's own box, for the sheets to measure against. */
  host: RefObject<ComponentRef<typeof View> | null>;
}
const RootContext = createContext<SheetRootApi | null>(null);
/** Whether a modal sheet covers the app now. */
const CoveredContext = createContext(false);

/** Whether a modal sheet covers the app (and so hides it from screen readers) now. */
export function useCoveredBySheet(): boolean {
  return useContext(CoveredContext);
}

/** What a toast says while a sheet hides it: its words, and that its action waits for the sheet. */
export function toastUnderSheet(message: string, action?: string | null): string {
  // App copy, PM-approved: "{message}. {action} available after closing"
  return action ? `${message}. ${action} available after closing` : message;
}

/**
 * A toast drawn by the screen sits behind the sheets, so while a modal sheet is open it is hidden
 * from screen readers with the rest of the app (its live region stays quiet). It is announced
 * instead, once per toast (`key`), when it appears under an open sheet. With no sheet open the
 * toast's own live region speaks and nothing is announced here.
 */
export function useAnnounceUnderSheet(message: string | null | undefined, key: unknown, action?: string | null) {
  const covered = useCoveredBySheet();
  const announce = useEffectEvent(() => {
    if (covered && message) AccessibilityInfo.announceForAccessibility(toastUnderSheet(message, action));
  });
  useEffect(() => {
    announce();
  }, [message, key]);
}

const sameGaps = (a: Gaps | null, b: Gaps) => !!a && a.top === b.top && a.left === b.left && a.right === b.right && a.bottom === b.bottom;

/**
 * The app's one sheet host (the root layout). Draws the open sheets above the app and hides the
 * app from screen readers while a modal one is open.
 */
export function SheetRoot({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const live = useRef<Entry[]>([]);
  const host = useRef<ComponentRef<typeof View>>(null);
  const api = useMemo<SheetRootApi>(() => {
    const set = (next: Entry[]) => {
      live.current = next;
      setEntries(next);
    };
    return {
      show(entry) {
        const at = live.current.findIndex((e) => e.id === entry.id);
        set(at < 0 ? [...live.current, entry] : live.current.map((e, i) => (i === at ? entry : e)));
      },
      hide(id) {
        if (live.current.some((e) => e.id === id)) set(live.current.filter((e) => e.id !== id));
      },
      anyOpen: () => live.current.length > 0,
      host,
    };
  }, []);
  const covered = entries.some((e) => e.modal);
  return (
    <RootContext.Provider value={api}>
      <CoveredContext.Provider value={covered}>
        <View ref={host} collapsable={false} style={styles.fill}>
          <View
            testID="sheet-root-content"
            style={styles.fill}
            importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
            accessibilityElementsHidden={covered}
          >
            {children}
          </View>
          {entries.map((e, i) => {
            // Only the top sheet is reachable: one under a modal sheet hides too.
            const under = entries.slice(i + 1).some((above) => above.modal);
            return (
              <View
                key={e.id}
                testID="sheet-root-layer"
                pointerEvents="box-none"
                style={[styles.layer, e.gaps]}
                importantForAccessibility={under ? 'no-hide-descendants' : 'auto'}
                accessibilityElementsHidden={under}
              >
                {e.element}
              </View>
            );
          })}
        </View>
      </CoveredContext.Provider>
    </RootContext.Provider>
  );
}

/** The stand-in's box against the host's, as gaps from the host's edges (kept if unchanged). */
function measureGaps(
  boxRef: RefObject<ComponentRef<typeof View> | null>,
  hostRef: RefObject<ComponentRef<typeof View> | null> | undefined,
  set: (update: (prev: Gaps | null) => Gaps | null) => void,
) {
  const box = boxRef.current;
  const hostBox = hostRef?.current;
  if (!box || !hostBox) return;
  hostBox.measureInWindow((hx, hy, hw, hh) => {
    box.measureInWindow((x, y, w, h) => {
      const next = { top: y - hy, left: x - hx, right: hx + hw - (x + w), bottom: hy + hh - (y + h) };
      set((prev) => (sameGaps(prev, next) ? prev : next));
    });
  });
}

/**
 * Android Back closes the sheet, and only it: registered while `active`, it takes Back and calls the
 * latest `onBack`. BackHandler asks the newest handler first, so with sheets stacked one Back closes
 * the one opened last (the top one), and with no sheet open Back reaches navigation as before.
 * Used by AdaptiveSheet and the settings Sheet; a native Modal gets Back through onRequestClose.
 */
export function useBackCloses(active: boolean, onBack: () => void) {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  }, [onBack]);
  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      latest.current();
      return true;
    });
    return () => sub.remove();
  }, [active]);
}

/** The pane sheets open in one pane (`SheetPane`): its own content hides behind them. */
const PaneContext = createContext<{ register(): () => void } | null>(null);
const PaneCoveredContext = createContext(false);

/**
 * The scope of a pane: the container an `inner: 'pane'` sheet opens over (e.g. the gym detail in
 * the right pane). A pane sheet is not modal (the list beside it stays reachable), but the content
 * it covers, wrapped in `SheetPaneContent`, is hidden from screen readers while it's open.
 */
export function SheetPane({ children }: { children: ReactNode }) {
  const [count, setCount] = useState(0);
  const api = useMemo(
    () => ({
      register() {
        setCount((n) => n + 1);
        let done = false;
        return () => {
          if (done) return;
          done = true;
          setCount((n) => n - 1);
        };
      },
    }),
    [],
  );
  return (
    <PaneContext.Provider value={api}>
      <PaneCoveredContext.Provider value={count > 0}>{children}</PaneCoveredContext.Provider>
    </PaneContext.Provider>
  );
}

/** What a pane sheet covers: hidden from screen readers while one is open in this pane. */
export function SheetPaneContent({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const covered = useContext(PaneCoveredContext);
  return (
    <View
      testID={testID}
      style={style}
      importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={covered}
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
  /**
   * Optional: a row pinned under the scrolling content (a filter sheet's "Show N" button), so it
   * stays in view however long the content is. Without it the sheet is as before.
   */
  footer?: ReactNode;
  testID?: string;
  /** The control that opened it: the screen reader's focus goes back there on close. */
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
  /**
   * Opt-out (default true): `false` renders the sheet in place, as before the root host, and
   * leaves the screen behind it reachable by screen readers. No caller needs it today.
   */
  modal?: boolean;
}

export function AdaptiveSheet({
  open,
  onClose,
  cover,
  inner,
  anchor,
  title,
  children,
  footer,
  testID = 'sheet',
  returnFocusRef,
  modal = true,
}: AdaptiveSheetProps) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Android Back closes the sheet (and keeps the screen under it), like its own Back and scrim.
  useBackCloses(open, onClose);
  // Drawn by the root host (modal by default); in place with the opt-out or without a host.
  const root = useContext(RootContext);
  const hosted = root !== null && modal;
  const id = useId();
  const standIn = useRef<ComponentRef<typeof View>>(null);
  const [gaps, setGaps] = useState<Gaps | null>(null);
  // The area the sheet covers (the stand-in), against the host. Synchronous on Fabric in a layout
  // effect, so the first paint is already in place; until a measure arrives it fills the host.
  // (A sheet open on the app's very first mount runs before the host's ref is set; its stand-in's
  // onLayout measures it then.)
  const host = root?.host;
  const measure = useCallback(() => measureGaps(standIn, host, setGaps), [host]);
  useLayoutEffect(() => {
    if (open && hosted) measure();
  }, [open, hosted, width, height, measure]);
  // Closing (or unmounting) takes it out of the host; opening again puts it on top.
  useLayoutEffect(() => {
    if (!open || !root || !hosted) return;
    return () => root.hide(id);
  }, [open, hosted, root, id]);
  // Focus moves to the title on open, and back to the opener on close (or unmount while open),
  // unless another sheet has opened meanwhile (it takes the focus itself).
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  const returnTo = useRef(returnFocusRef);
  useEffect(() => {
    returnTo.current = returnFocusRef;
  }, [returnFocusRef]);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => focusOn(titleRef.current), FOCUS_DELAY_MS);
    return () => {
      clearTimeout(timer);
      const back = returnTo.current;
      if (!back) return;
      setTimeout(() => {
        if (!root?.anyOpen()) focusOn(back.current);
      }, FOCUS_DELAY_MS);
    };
  }, [open, root]);
  const mode: Mode = width >= WIDE_MIN_DP ? inner : cover;
  // In pane mode the content it covers in its pane hides from screen readers (not the list beside).
  const pane = useContext(PaneContext);
  const inPane = open && mode === 'pane';
  useLayoutEffect(() => {
    if (!inPane || !pane) return;
    return pane.register();
  }, [inPane, pane]);
  // Every render while open, the host draws the latest element: one place, so state is kept.
  const element = open ? renderSheet() : null;
  useLayoutEffect(() => {
    if (element && root && hosted) root.show({ id, element, gaps, modal: mode !== 'pane' });
  });
  if (!element) return null;
  if (!hosted) return element;
  return (
    <View
      ref={standIn}
      testID={`${testID}-standin`}
      collapsable={false}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      onLayout={measure}
    />
  );

  function renderSheet(): ReactElement {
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
          {footer ? (
            <View testID={`${testID}-footer`} style={[styles.footer, { borderTopColor: t.border }]}>
              {footer}
            </View>
          ) : null}
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  layer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  panel: { overflow: 'hidden' },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  grabber: { width: 36, height: 4, borderRadius: radii.full, position: 'absolute', top: 6, alignSelf: 'center', left: '50%', marginLeft: -18 },
  back: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  title: { flexShrink: 1, paddingTop: 8 },
  content: { flexGrow: 0, flexShrink: 1 },
  contentInner: { paddingHorizontal: 20, paddingBottom: 12, gap: 12 },
  footer: { paddingHorizontal: 20, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
});
