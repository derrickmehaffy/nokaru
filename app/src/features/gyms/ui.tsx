/**
 * Small building blocks for the My gyms screens: the screen frame (its own screen on the
 * cover, the right pane on the inner screen), a text field and a switch row.
 *
 * The gym screens use no red and no warning icons (spec §15): a field's problem is shown
 * by an outline in the text colour plus the words, never by colour alone.
 */
import type { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, headline, sectionLabel } from '@/theme/type';
import { SheetPane, SheetPaneContent } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { useKeyboardAwareScroll } from '@/ui/useKeyboardAwareScroll';

/**
 * A gym screen. On the cover screen it is a settings-style screen with its header and
 * Back; at 600 dp and up it fills the right pane of My gyms (`embedded`), under the
 * layout's own header, with a pane-local Back when `back` is set. `overlay` (sheets,
 * toasts) sits over all of it.
 *
 * Both postures render the same tree (the cover header's slot is null in the pane), so
 * unfolding mid-edit keeps every child's state, an open editor's included (brief §5).
 * The two-column screens re-parent their content on unfold and keep their edit in a
 * store instead (addGymDraft, equipmentDraft).
 */
export function GymFrame({
  title,
  embedded,
  back = false,
  overlay,
  children,
  testID,
  twoColumn = false,
  wide = false,
}: {
  title: string;
  embedded: boolean;
  back?: boolean;
  /**
   * Content laid out in two Columns (the inner screen's add and equipment screens): no
   * 640 dp cap, and the frame doesn't scroll; each column scrolls on its own, so a live
   * preview on the right stays in view while the left is scrolled.
   */
  twoColumn?: boolean;
  /** Content as wide as the screen allows (no 640 dp cap) but scrolling as one: the hours table. */
  wide?: boolean;
  overlay?: ReactNode;
  children: ReactNode;
  testID?: string;
}) {
  const { t } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    // A pane sheet (the detail's editors at 600 dp and up) covers this frame's content: hidden from
    // screen readers while it's open, while the list beside the pane stays reachable.
    <SheetPane>
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        {/* The frame, not the scroll content, clears the navigation bar (as #534's frames): padding
            only the content left the scroll (and each column's) running under the bar, so on the
            cover a button low on the screen could sit there, where a tap goes Home. The overlay
            (sheets, toasts) keeps its own placement. */}
        <SheetPaneContent testID="gym-frame-content" style={{ flex: 1, paddingBottom: insets.bottom }}>
          {embedded ? null : <ScreenHeader title={title} back />}
          <Scroller twoColumn={twoColumn} contentStyle={[embedded ? styles.pane : styles.cover, { paddingBottom: twoColumn ? 0 : 32 }]}>
            <View testID={testID} style={[styles.column, twoColumn ? styles.columnWide : wide ? styles.columnFull : null]}>
              {/* An empty title (the inner screen's empty detail pane) shows no pane heading: the layout's header already names the screen. */}
              {embedded && (back || title) ? (
                <View style={styles.paneHeader}>
                  {back ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Back"
                      onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings/gyms'))}
                      style={[styles.round, { backgroundColor: t.surfaceHi }]}
                    >
                      <Icon name="arrow_back" color={t.text} />
                    </Pressable>
                  ) : null}
                  <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={[styles.title, { color: t.text }]}>
                    {title}
                  </Text>
                </View>
              ) : null}
              {children}
            </View>
          </Scroller>
        </SheetPaneContent>
        {overlay}
      </View>
    </SheetPane>
  );
}

type GymFieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  /** Words under the field (e.g. gyms.notes.help). */
  help?: string;
  error?: string | null;
  /** Show "n / max" under the field (the notes). */
  counter?: boolean;
};

export function GymField({ label, help, error, counter, ...input }: GymFieldProps) {
  const { t } = useTheme();
  const length = typeof input.value === 'string' ? input.value.length : 0;
  return (
    <View style={{ gap: 8 }}>
      <Text style={[sectionLabel, { color: t.muted }]} accessible={false} importantForAccessibility="no">
        {label}
      </Text>
      <View style={[styles.inputBox, { backgroundColor: t.surface2 }, error ? { borderColor: t.text, borderWidth: 2 } : null]}>
        <TextInput
          accessibilityLabel={label}
          // TalkBack reads the problem (or the help) with the field.
          accessibilityHint={error ?? help ?? input.accessibilityHint}
          placeholderTextColor={t.muted}
          style={[styles.input, { color: t.text }, input.multiline ? styles.multiline : null]}
          {...input}
        />
      </View>
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>
          {error}
        </Text>
      ) : null}
      {help || counter ? (
        <View style={styles.helpRow}>
          {help ? <Text style={[caption, { color: t.muted, flex: 1 }]}>{help}</Text> : <View style={{ flex: 1 }} />}
          {counter && input.maxLength ? (
            <Text style={[caption, { color: t.muted, fontFamily: fonts.numeral500, fontVariant: ['tabular-nums'] }]}>
              {`${length} / ${input.maxLength}`}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** A switch row: the title, an optional line under it, and a switch whose position (not colour) shows the state. */
export function SwitchRow({
  title,
  sub,
  on,
  onChange,
  testID,
}: {
  title: string;
  sub?: string;
  on: boolean;
  onChange: (on: boolean) => void;
  testID?: string;
}) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={sub ? `${title}, ${sub}` : title}
      accessibilityState={{ checked: on }}
      onPress={() => onChange(!on)}
      style={({ pressed }) => [styles.switchRow, { backgroundColor: t.surface, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{title}</Text>
        {sub ? <Text style={[caption, { color: t.muted }]}>{sub}</Text> : null}
      </View>
      <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants">
        <Switch value={on} trackColor={{ false: t.track, true: t.accentSoft }} thumbColor={on ? t.accent : t.muted} />
      </View>
    </Pressable>
  );
}

/** The frame's body: one ScrollView, or (two columns) a plain view whose columns scroll. */
function Scroller({ twoColumn, contentStyle, children }: { twoColumn: boolean; contentStyle: StyleProp<ViewStyle>; children: ReactNode }) {
  if (twoColumn) return <View style={[contentStyle, styles.fixed]}>{children}</View>;
  return <KeyboardScroller contentStyle={contentStyle}>{children}</KeyboardScroller>;
}

/**
 * The one-column frame's ScrollView keeps the focused field above the keyboard (#260's helper): on
 * the cover at 2× text the keypad covered the plate editor's sled weight field. Every field in the
 * frame is covered (the equipment screen's sled weights, the add and hours screens' fields).
 */
function KeyboardScroller({ contentStyle, children }: { contentStyle: StyleProp<ViewStyle>; children: ReactNode }) {
  const { scrollRef, onScroll, padding } = useKeyboardAwareScroll();
  const base = StyleSheet.flatten(contentStyle)?.paddingBottom;
  return (
    <ScrollView
      ref={scrollRef}
      testID="gym-frame-scroll"
      onScroll={onScroll}
      scrollEventThrottle={32}
      contentContainerStyle={[contentStyle, padding(typeof base === 'number' ? base : 0)]}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

/**
 * Two columns side by side, each scrolling on its own, at 600 dp and up (inside a
 * `twoColumn` GymFrame); one under the other below. Unfolding re-parents the columns, so
 * their screens keep the edit in a store. A null `right` renders nothing there.
 */
export function Columns({ wide, left, right }: { wide: boolean; left: ReactNode; right: ReactNode }) {
  if (!wide) {
    return (
      <View style={styles.columnsNarrow}>
        <View style={styles.col}>{left}</View>
        {right ? <View style={styles.col}>{right}</View> : null}
      </View>
    );
  }
  // In a twoColumn GymFrame: each column scrolls on its own, above the navigation bar (the frame pads it).
  const pad = { paddingBottom: 32 };
  return (
    <View style={styles.columnsWide}>
      <ScrollView style={styles.colWide} contentContainerStyle={[styles.col, pad]} keyboardShouldPersistTaps="handled">
        {left}
      </ScrollView>
      {right ? (
        <ScrollView style={styles.colWide} contentContainerStyle={[styles.col, pad]} keyboardShouldPersistTaps="handled">
          {right}
        </ScrollView>
      ) : null}
    </View>
  );
}

export const gymStyles = StyleSheet.create({
  card: { borderRadius: radii.lg, overflow: 'hidden' },
});

const styles = StyleSheet.create({
  pane: { padding: 20 },
  cover: { paddingHorizontal: 16, paddingTop: 4, alignItems: 'center' },
  column: { width: '100%', maxWidth: 640, gap: 20 },
  columnWide: { maxWidth: 1040, flex: 1 },
  columnFull: { maxWidth: 1040 },
  fixed: { flex: 1 },
  columnsWide: { flex: 1, flexDirection: 'row', gap: 24 },
  columnsNarrow: { gap: 20 },
  col: { gap: 20 },
  colWide: { flex: 1, minWidth: 0 },
  paneHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { ...headline, fontFamily: fonts.numeral700, flexShrink: 1 },
  round: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  inputBox: { borderRadius: radii.md, paddingHorizontal: 14, minHeight: 52, justifyContent: 'center' },
  input: { ...body, fontSize: 15, paddingVertical: 12 },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  helpRow: { flexDirection: 'row', gap: 12 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: radii.lg,
    paddingHorizontal: 18,
    paddingVertical: 10,
    minHeight: 56,
  },
});
