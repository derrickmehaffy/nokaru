/** Building blocks shared by the Settings, About, Developer options and licences screens. */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { hostOf, isDefaultServer, resolveServerUrl, useServerUrl } from '@/state/serverUrl';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { useAnnounceUnderSheet, useBackCloses } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { KeyboardGroup, KeyboardHost, useKeepAboveKeyboard, useKeyboardCover } from '@/ui/keyboard';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { spokenText } from '@/units/display';

export function SettingsScreen({
  title,
  children,
  overlay,
  keyboard = false,
}: {
  title: string;
  children: ReactNode;
  /** Rendered above the scroll view (sheets, toasts). */
  overlay?: ReactNode;
  /**
   * A form: while the keyboard is up the scroll ends at its top (edge to edge, the window doesn't
   * resize), and a `KeepAboveKeyboard` button is scrolled into view (ui/keyboard.tsx).
   */
  keyboard?: boolean;
}) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const lift = useKeyboardCover(keyboard);
  const { scrollProps, host } = useKeepAboveKeyboard(lift);
  const [sheets, setSheets] = useState(0);
  const modal = useMemo(() => ({ open: () => setSheets((n) => n + 1), close: () => setSheets((n) => Math.max(0, n - 1)) }), []);
  const covered = sheets > 0;
  return (
    <SheetHost.Provider value={modal}>
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        {/* While a sheet is open, TalkBack can't reach the screen behind it (accessibilityViewIsModal is iOS-only) */}
        <View
          testID="settings-screen-content"
          style={{ flex: 1, paddingBottom: lift }}
          importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
          accessibilityElementsHidden={covered}
        >
          <ScreenHeader title={title} back />
          <ScrollView
            testID="settings-scroll"
            {...scrollProps}
            contentContainerStyle={[styles.scroll, { paddingBottom: (lift > 0 ? 0 : insets.bottom) + 32 }]}
            keyboardShouldPersistTaps="handled"
          >
            <KeyboardHost host={host}>
              <KeyboardGroup testID="settings-column" style={styles.column}>
                {children}
              </KeyboardGroup>
            </KeyboardHost>
          </ScrollView>
        </View>
        {overlay}
      </View>
    </SheetHost.Provider>
  );
}

/** Lets a Sheet hide its SettingsScreen from TalkBack while it's open. */
const SheetHost = createContext<{ open: () => void; close: () => void } | null>(null);

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {title ? (
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted, paddingHorizontal: 6 }]}>
          {title}
        </Text>
      ) : null}
      <View style={[styles.card, { backgroundColor: t.surface }]}>{children}</View>
    </View>
  );
}

export function Row({
  icon,
  title,
  sub,
  value,
  onPress,
  disabled,
  chevron = !!onPress,
  accessibilityLabel,
  testID,
  last,
}: {
  icon?: string;
  title: string;
  sub?: string;
  value?: string;
  onPress?: () => void;
  disabled?: boolean;
  chevron?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  /** No divider under the last row of a card. */
  last?: boolean;
}) {
  const { t } = useTheme();
  const fg = disabled ? t.muted : t.text;
  // Read in words when the row has no label of its own: a measure's value never reads as "lb (kg)"
  const said = accessibilityLabel ?? (value ? [title, sub, spokenText(value)].filter(Boolean).join(', ') : undefined);
  const content = (
    <>
      {icon ? <Icon name={icon} size={22} color={disabled ? t.muted : t.text} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[body, { color: fg, fontFamily: fonts.body500 }]}>{title}</Text>
        {sub ? <Text style={[caption, { color: t.muted }]}>{sub}</Text> : null}
      </View>
      {value ? (
        <Text
          maxFontSizeMultiplier={1.6}
          style={[body, { color: fg, fontFamily: fonts.numeral600, fontVariant: ['tabular-nums'] }]}
        >
          {value}
        </Text>
      ) : null}
      {chevron && !disabled ? <Icon name="chevron_right" size={22} color={t.muted} /> : null}
    </>
  );
  const style = [styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }];
  if (!onPress && !disabled) {
    return (
      <View style={style} testID={testID} accessible accessibilityLabel={said}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={said ?? [title, sub].filter(Boolean).join(', ')}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [...style, { opacity: pressed ? 0.85 : 1 }]}
    >
      {content}
    </Pressable>
  );
}

/** A disabled row for a later phase. The words say it, not just the colour. */
export function ComingSoonRow({ icon, title, last }: { icon: string; title: string; last?: boolean }) {
  return <Row icon={icon} title={title} sub="Coming soon" disabled last={last} />;
}

/** Quiet toast at the bottom; hides itself after `ms`. A new message restarts the timer. */
export function Toast({ message, ms = 2500, onHide }: { message: string | null; ms?: number; onHide: () => void }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const hide = useRef(onHide);
  useEffect(() => {
    hide.current = onHide;
  }, [onHide]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => hide.current(), ms);
    return () => clearTimeout(timer);
  }, [message, ms]);
  useAnnounceUnderSheet(message, message);
  if (!message) return null;
  return (
    <View pointerEvents="none" style={[styles.toastWrap, { bottom: insets.bottom + 24 }]}>
      <View
        testID="toast"
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={[styles.toast, { backgroundColor: t.surfaceHi }]}
      >
        <Text style={[label, { color: t.text }]}>{message}</Text>
      </View>
    </View>
  );
}

/** Bottom sheet over a scrim (in-screen; no native Modal). */
export function Sheet({ children, onDismiss }: { children: ReactNode; onDismiss: () => void }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  // Edge to edge, the keyboard covers the bottom of the screen: the sheet sits on its top instead,
  // and gives way (its scrolling part shrinks) so it never runs under the status bar.
  const cover = useKeyboardCover();
  // Android Back closes this sheet only, not the screen under it (QA: Back left Settings).
  useBackCloses(true, onDismiss);
  const host = useContext(SheetHost);
  useEffect(() => {
    if (!host) return;
    host.open();
    return host.close;
  }, [host]);
  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable
        accessibilityLabel="Close"
        accessibilityRole="button"
        onPress={onDismiss}
        style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.55)' }]}
      />
      <View style={{ flex: 1, minHeight: insets.top + 24 }} pointerEvents="box-none" />
      <View
        testID="settings-sheet"
        accessibilityViewIsModal
        style={[styles.sheet, { backgroundColor: t.surface, paddingBottom: cover > 0 ? cover + 12 : insets.bottom + 20 }]}
      >
        <View style={[styles.grabber, { backgroundColor: t.border }]} />
        {children}
      </View>
    </View>
  );
}

/** "DEV · 10.0.2.2:1337" — words, an icon and a colour (never colour alone). */
export function DevPill({ host }: { host: string }) {
  const { t } = useTheme();
  return (
    <View
      testID="dev-pill"
      accessible
      accessibilityLabel={`Developer server ${host}`}
      style={[styles.pill, { backgroundColor: t.gold }]}
    >
      <Icon name="lan" size={14} color={t.bg} />
      <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[caption, { color: t.bg, fontFamily: fonts.body600 }]}>
        {`DEV · ${host}`}
      </Text>
    </View>
  );
}

/**
 * Persistent header pill while the app isn't on Nokaru Cloud (spec §8.8), so
 * test data is never mistaken for real data. It takes the status-bar inset and
 * hands the screens below a zero top inset, so their headers don't double it.
 */
export function DevServerFrame({ children }: { children: ReactNode }) {
  const { t } = useTheme();
  const stored = useServerUrl((s) => s.serverUrl);
  const insets = useSafeAreaInsets();
  const url = resolveServerUrl(stored);
  const dev = !isDefaultServer(url);
  // The tree keeps the same shape either way: toggling the pill must not remount the app.
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {dev ? (
        <View style={[styles.pillBar, { paddingTop: insets.top + 4 }]}>
          <DevPill host={hostOf(url)} />
        </View>
      ) : null}
      <SafeAreaInsetsContext.Provider value={dev ? { ...insets, top: 0 } : insets}>
        <View style={{ flex: 1 }}>{children}</View>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingTop: 4, alignItems: 'center' },
  column: { width: '100%', maxWidth: 640, gap: 20 },
  card: { borderRadius: radii.lg, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 12, minHeight: 56 },
  toastWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: { borderRadius: radii.full, paddingHorizontal: 18, paddingVertical: 12, maxWidth: 480 },
  sheet: { flexShrink: 1, gap: 14, padding: 20, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: radii.full },
  pillBar: { alignItems: 'center', paddingBottom: 4 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 3,
    borderRadius: radii.full,
    maxWidth: '90%',
  },
});
