/**
 * Building blocks for the auth screens (mockups Login, SignUp, CheckEmail,
 * Pending, ForgotPassword, ResetPassword, EmailCode, LoginErrors).
 * Touch targets are ≥48 dp, heights are minimums so 200% font scale grows
 * them, and state always carries an icon or text as well as colour.
 */
import { useState, type ReactNode, type Ref } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { KeyboardGroup, KeyboardHost, useKeepAboveKeyboard, useKeyboardCover } from '@/ui/keyboard';
import { WIDE_BREAKPOINT } from '@/ui/navItems';

// The real app icon (the mockups draw a placeholder gauge).
const ICON = require('../../../assets/nokaru-icon-1024.png');

/** Space under the scroll content when a footer is pinned below it. */
export const FOOTER_CLEARANCE = 32;

export function useWide(): boolean {
  return useWindowDimensions().width >= WIDE_BREAKPOINT;
}

/**
 * Scrolling screen frame. Cover: one 28 dp-padded column. Inner (≥600 dp):
 * with `aside`, the Login-inner two-pane layout (304 dp panel + form column);
 * without, a centred column of at most 400 dp.
 *
 * While the keyboard is up the column (scroll and footer) ends at the keyboard's top, as if the
 * window resized (it doesn't, edge to edge), and a `KeepAboveKeyboard` button in it is scrolled
 * into view (ui/keyboard.tsx).
 */
export function AuthScreen({
  children,
  aside,
  footer,
  testID,
}: {
  children: ReactNode;
  aside?: ReactNode;
  /** Pinned to the bottom when there's room (e.g. "New here? Create an account"). */
  footer?: ReactNode;
  testID?: string;
}) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const wide = useWide();
  const twoPane = wide && aside != null;
  // What the keyboard covers of the column: two-pane, the frame already pads by the bottom inset.
  const cover = useKeyboardCover();
  const lift = Math.max(0, cover - (twoPane ? insets.bottom : 0));
  const { scrollProps, host } = useKeepAboveKeyboard(lift);
  // Lifted, the column ends above the navigation bar, so the bottom inset is already clear.
  const bottomInset = twoPane || lift > 0 ? 0 : insets.bottom;

  // The footer (e.g. "Verified it? Sign in") is pinned outside the scroll and pads itself
  // by the bottom inset, so it is never under the navigation bar (two-pane: the frame
  // already pads by the inset). The scroll content stops above it.
  const footerPad = bottomInset + 12;
  const column = (
    <View testID="auth-column" style={{ flex: 1, paddingBottom: lift }}>
      <ScrollView
        testID="auth-scroll"
        {...scrollProps}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: (twoPane ? 24 : insets.top) + (wide ? 48 : 40),
            // With a footer, the last control (e.g. Check email's Resend) keeps clear of it.
            paddingBottom: footer ? FOOTER_CLEARANCE : bottomInset + 24,
            paddingHorizontal: twoPane ? 48 : 28,
          },
          wide && { justifyContent: 'center' },
        ]}
      >
        <KeyboardHost host={host}>
          <KeyboardGroup testID="auth-content" style={[styles.column, wide && { maxWidth: twoPane ? 360 : 400 }]}>
            {children}
          </KeyboardGroup>
        </KeyboardHost>
      </ScrollView>
      {footer ? (
        <View
          testID="auth-footer"
          style={{ paddingTop: 8, paddingBottom: footerPad, paddingHorizontal: twoPane ? 48 : 28, backgroundColor: t.bg }}
        >
          <View style={[{ width: '100%', alignSelf: 'center' }, wide && { maxWidth: twoPane ? 360 : 400 }]}>{footer}</View>
        </View>
      ) : null}
    </View>
  );

  return (
    <View testID={testID} style={{ flex: 1, backgroundColor: t.bg }}>
      {twoPane ? (
        <View testID="auth-two-pane" style={[styles.twoPane, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          {/* Scrolls when large text makes it taller than the screen, rather than clip or overlap */}
          <ScrollView
            testID="auth-aside"
            style={[styles.aside, { backgroundColor: t.surface }]}
            contentContainerStyle={styles.asideContent}
          >
            {aside}
          </ScrollView>
          {column}
        </View>
      ) : (
        column
      )}
    </View>
  );
}

export function BrandMark({ size = 48 }: { size?: number }) {
  const { t } = useTheme();
  const big = size >= 64;
  return (
    <View style={styles.brand} accessibilityRole="header" accessibilityLabel="Nokaru">
      <Image
        source={ICON}
        accessible={false}
        style={{ width: size, height: size, borderRadius: big ? radii.lg : radii.md }}
      />
      <Text
        maxFontSizeMultiplier={1.6}
        style={{ fontFamily: fonts.numeral700, fontSize: big ? 26 : 18, lineHeight: big ? 30 : 24, color: t.text }}
      >
        Nokaru
      </Text>
    </View>
  );
}

/** 72 dp tile with an icon, above the title on single-purpose screens. */
export function IconTile({ name }: { name: string }) {
  const { t } = useTheme();
  return (
    <View style={[styles.tile, { backgroundColor: t.surfaceHi }]}>
      <Icon name={name} size={32} color={t.accent} />
    </View>
  );
}

export function Title({ children, sub }: { children: string; sub?: ReactNode }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={[styles.title, { color: t.text }]}>
        {children}
      </Text>
      {sub != null ? <Text style={[body, { color: t.muted }]}>{sub}</Text> : null}
    </View>
  );
}

export function SectionLabel({ children }: { children: string }) {
  const { t } = useTheme();
  return <Text style={[sectionLabel, { color: t.muted, paddingHorizontal: 6 }]}>{children}</Text>;
}

export function BackButton() {
  const { t } = useTheme();
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/login'))}
      style={styles.back}
      hitSlop={4}
    >
      <Icon name="arrow_back" color={t.text} />
    </Pressable>
  );
}

type FieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  /** The input itself (React 19 passes ref as a prop), e.g. to move focus to it from the field above. */
  ref?: Ref<TextInputInstance>;
  /** Adds the show/hide toggle and hides the text by default. */
  password?: boolean;
  /** Accent outline (the field that's being validated). */
  active?: boolean;
  error?: string | null;
};

export function Field({ label: text, password, active, error, ...input }: FieldProps) {
  const { t } = useTheme();
  const [shown, setShown] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <Text style={[sectionLabel, { color: t.muted }]} accessible={false} importantForAccessibility="no">
        {text}
      </Text>
      <View
        style={[
          styles.inputBox,
          { backgroundColor: t.surface2 },
          // A visible edge at rest (3:1, WCAG 1.4.11), solid accent while typing, text colour on error
          { borderColor: error ? t.text : active ? t.accent : t.inputBorder },
        ]}
      >
        <TextInput
          accessibilityLabel={text}
          // TalkBack reads the error with the field (RN has no aria-describedby on Android).
          accessibilityHint={error ?? input.accessibilityHint}
          placeholderTextColor={t.muted}
          secureTextEntry={password && !shown}
          autoCapitalize={password ? 'none' : input.autoCapitalize}
          autoCorrect={false}
          style={[styles.input, { color: t.text }]}
          {...input}
        />
        {password ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown ? 'Hide password' : 'Show password'}
            onPress={() => setShown((s) => !s)}
            style={styles.eye}
          >
            <Icon name={shown ? 'visibility_off' : 'visibility'} color={t.muted} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <View style={styles.fieldError}>
          <Icon name="error" size={16} color={t.text} />
          <Text style={[caption, { color: t.text, flex: 1 }]}>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  disabled,
  busy,
  icon,
  detail,
  accessibilityLabel,
}: {
  title: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'plain';
  disabled?: boolean;
  busy?: boolean;
  icon?: string;
  /** Small trailing text, e.g. "· 14:52" or "· 3 digits to go". */
  detail?: string;
  accessibilityLabel?: string;
}) {
  const { t } = useTheme();
  const off = disabled || busy;
  const bg =
    variant === 'plain' ? 'transparent' : off ? t.surface2 : variant === 'primary' ? t.accent : t.surface;
  const fg = off ? t.muted : variant === 'primary' ? t.onAccent : t.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (detail ? `${title}, ${detail.replace(/^·\s*/, '')}` : title)}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: pressed ? 0.85 : 1 },
        variant === 'plain' && { minHeight: 48 },
      ]}
    >
      {icon ? <Icon name={icon} size={20} color={fg} /> : null}
      <Text style={[variant === 'primary' ? styles.primaryLabel : styles.secondaryLabel, styles.buttonText, { color: fg }]}>
        {busy ? `${title}…` : title}
      </Text>
      {detail ? (
        <Text style={[caption, styles.buttonText, { color: fg, fontFamily: fonts.numeral500, fontVariant: ['tabular-nums'] }]}>
          {detail}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function TextLink({
  title,
  onPress,
  align = 'auto',
  size = 'label',
}: {
  title: string;
  onPress: () => void;
  align?: 'auto' | 'flex-end' | 'center' | 'flex-start';
  size?: 'label' | 'body';
}) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={title}
      onPress={onPress}
      style={[styles.link, { alignSelf: align }]}
    >
      <Text style={[size === 'body' ? body : label, { color: t.accent, fontFamily: fonts.body600 }]}>{title}</Text>
    </Pressable>
  );
}

/** "New here? Create an account" footers. */
export function FooterPrompt({ prompt, action, onPress }: { prompt: string; action: string; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <View style={styles.footer}>
      <Text style={[body, { color: t.muted }]}>{prompt}</Text>
      <TextLink title={action} onPress={onPress} size="body" />
    </View>
  );
}

export function OrDivider() {
  const { t } = useTheme();
  return (
    <View style={styles.or} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={[styles.rule, { backgroundColor: t.border }]} />
      <Text style={[label, { color: t.muted }]}>or</Text>
      <View style={[styles.rule, { backgroundColor: t.border }]} />
    </View>
  );
}

/**
 * Message box. `alert` tone is for errors (role alert, announced); `warning`
 * (gold outline) for lockout; `info` for calm notices. Always an icon + text.
 */
export function Banner({
  tone = 'alert',
  icon,
  title,
  children,
  action,
}: {
  tone?: 'alert' | 'warning' | 'info';
  icon?: string;
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const { t } = useTheme();
  const accent = tone === 'warning' ? t.gold : tone === 'alert' ? t.text : t.accent;
  return (
    <View
      style={[
        styles.banner,
        { backgroundColor: tone === 'info' ? t.surface : t.surfaceHi },
        tone === 'warning' && { borderColor: t.gold, borderWidth: 1 },
        tone === 'alert' && { borderColor: t.border, borderWidth: 1 },
      ]}
    >
      {/* The message is one accessibility node (announced); the action stays separately focusable. */}
      <View
        accessible
        accessibilityRole={tone === 'info' ? 'text' : 'alert'}
        accessibilityLiveRegion="polite"
        style={styles.bannerMessage}
      >
        <Icon name={icon ?? (tone === 'warning' ? 'lock_clock' : tone === 'alert' ? 'error' : 'info')} color={accent} />
        <View style={{ flex: 1, gap: 6 }}>
          {title ? <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{title}</Text> : null}
          {typeof children === 'string' ? <Text style={[body, { color: t.text }]}>{children}</Text> : children}
        </View>
      </View>
      {action ? <View style={{ paddingLeft: 36 }}>{action}</View> : null}
    </View>
  );
}

/** Small calm note row ("New accounts are approved by whoever runs this server."). */
export function Note({ icon, children }: { icon: string; children: string }) {
  const { t } = useTheme();
  return (
    <View style={[styles.note, { backgroundColor: t.surface }]}>
      <Icon name={icon} size={20} color={t.muted} />
      <Text style={[label, { color: t.muted, flex: 1 }]}>{children}</Text>
    </View>
  );
}

export interface ChecklistItem {
  label: string;
  met: boolean;
  hiddenWhenMet?: boolean;
}

/** Live password policy. Each row: icon + text + "Met"/"Not yet", so it never relies on colour. */
export function Checklist({ items }: { items: ChecklistItem[] }) {
  const { t } = useTheme();
  return (
    <View style={[styles.checklist, { backgroundColor: t.surface }]}>
      {items.filter((item) => !(item.hiddenWhenMet && item.met)).map((item) => (
        <View
          key={item.label}
          accessible
          accessibilityLabel={`${item.label}: ${item.met ? 'met' : 'not met'}`}
          style={styles.checkRow}
        >
          <Icon
            name={item.met ? 'check_circle' : 'radio_button_unchecked'}
            filled={item.met}
            size={20}
            color={item.met ? t.accent : t.muted}
          />
          <Text style={[label, { color: t.text, flex: 1, fontSize: 15, lineHeight: 20 }]}>{item.label}</Text>
          <Text style={[caption, { color: t.muted }]}>{item.met ? 'Met' : 'Not yet'}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1 },
  column: { flexGrow: 1, width: '100%', alignSelf: 'center', gap: 20 },
  twoPane: { flex: 1, flexDirection: 'row' },
  aside: { width: 304, flexGrow: 0, margin: 24, marginRight: 8, borderRadius: radii.lg, overflow: 'hidden' },
  asideContent: { flexGrow: 1, padding: 28 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 72, height: 72, borderRadius: radii.lg, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fonts.numeral700, fontSize: 40, lineHeight: 44 },
  back: { width: 48, height: 48, marginLeft: -12, alignItems: 'center', justifyContent: 'center' },
  inputBox: {
    minHeight: 56,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 4,
    borderWidth: 1,
  },
  input: { flex: 1, minWidth: 0, minHeight: 48, fontFamily: fonts.body400, fontSize: 18, paddingVertical: 10 },
  eye: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  fieldError: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  button: {
    minHeight: 56,
    borderRadius: radii.md,
    // No flexWrap: at large text the icon stays beside the title and the title wraps instead
    // (with wrap, the icon took a line of its own above it).
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  buttonText: { flexShrink: 1 },
  primaryLabel: { fontFamily: fonts.body600, fontSize: 18, lineHeight: 24, textAlign: 'center' },
  secondaryLabel: { fontFamily: fonts.body600, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  link: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 6 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 2 },
  or: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rule: { flex: 1, height: 1 },
  banner: { gap: 8, padding: 18, paddingBottom: 12, borderRadius: radii.lg },
  bannerMessage: { flexDirection: 'row', gap: 12 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: radii.md },
  checklist: { borderRadius: radii.md, paddingVertical: 8, paddingHorizontal: 16 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 30, paddingVertical: 2 },
});
