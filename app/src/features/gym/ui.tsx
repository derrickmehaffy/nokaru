/**
 * Gym-mode primitives: ≥56 dp targets, state shown by text/icon as well as colour.
 */
import { useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, fmt, stopSignKeys, type CopyKey } from './copy';

export const GYM_TARGET = 56;
/** The smallest touch target anywhere (a dense bar's buttons). */
export const MIN_TARGET = 48;

export function GymButton({
  label: text,
  onPress,
  onLongPress,
  primary,
  icon,
  testID,
  accessibilityLabel,
  accessibilityHint,
  accessibilityState,
  style,
  disabled,
  iconOnly,
  iconFilled,
  compact,
  buttonRef,
}: {
  label: string;
  onPress?: () => void;
  onLongPress?: () => void;
  primary?: boolean;
  icon?: string;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityState?: { checked?: boolean; disabled?: boolean };
  style?: ViewStyle;
  disabled?: boolean;
  /** Show only the icon (a square 56 dp target); `label` is still what screen readers hear. */
  iconOnly?: boolean;
  iconFilled?: boolean;
  /**
   * A smaller button for a dense bar (the cover's rest bar): Label type and a 48 dp target, the
   * floor for any touch target, instead of 56.
   */
  compact?: boolean;
  /** The button's view, for a screen reader's focus (the gym day's active set at first open). */
  buttonRef?: RefObject<ComponentRef<typeof View> | null>;
}) {
  const { t } = useTheme();
  const fg = primary ? t.onAccent : t.text;
  return (
    <Pressable
      ref={buttonRef}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? text}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, ...accessibilityState }}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      onLongPress={disabled ? undefined : onLongPress}
      delayLongPress={600}
      style={({ pressed }) => [
        {
          minHeight: primary ? 64 : compact ? MIN_TARGET : GYM_TARGET,
          minWidth: compact ? MIN_TARGET : GYM_TARGET,
          borderRadius: radii.md,
          paddingHorizontal: iconOnly ? 0 : compact ? 10 : 16,
          paddingVertical: 8,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          backgroundColor: primary ? t.accent : t.surface2,
          opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
        },
        style,
      ]}
    >
      {icon ? <Icon name={icon} filled={iconFilled} size={iconOnly ? 26 : 22} color={fg} /> : null}
      {iconOnly ? null : (
        <Text style={[compact ? label : title, { color: fg, textAlign: 'center', flexShrink: 1 }, compact ? { fontFamily: fonts.body600 } : null]}>
          {text}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * How long a hold takes: the workout screen's "Hold to finish" (activity's HOLD_MS, 1.2 s), so the two
 * holds feel the same. discardLink.test checks they match, and that the Pressable takes it.
 */
export const HOLD_MS = 1200;

/**
 * A press-and-hold button, the workout screen's "Hold to finish" pattern (ActivityScreen): a tap does
 * nothing; pressing shows it's held (the soft accent), and once held HOLD_MS it turns accent and
 * reads `release` (the visible progress); the action runs when the finger lifts, never mid-press (a
 * screen swapped in under a held press swallowed the next tap, QA on #343). Released early: nothing.
 * TalkBack: a double-tap-and-hold is awkward, so its "activate" action runs it, as Hold to finish.
 */
export function HoldButton({
  testID,
  label: text,
  release,
  accessibilityLabel,
  accessibilityHint,
  icon,
  onHeld,
}: {
  testID?: string;
  label: string;
  /** The words once held long enough ("Release to discard"). */
  release: string;
  accessibilityLabel: string;
  accessibilityHint: string;
  icon?: string;
  onHeld: () => void;
}) {
  const { t } = useTheme();
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);
  const fg = armed ? t.onAccent : t.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityActions={[{ name: 'activate', label: accessibilityLabel }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'activate') onHeld();
      }}
      delayLongPress={HOLD_MS}
      onPressIn={() => setHolding(true)}
      onLongPress={() => {
        armedRef.current = true;
        setArmed(true);
      }}
      onPressOut={() => {
        setHolding(false);
        if (!armedRef.current) return;
        armedRef.current = false;
        setArmed(false);
        onHeld();
      }}
      style={{
        minHeight: GYM_TARGET,
        minWidth: GYM_TARGET,
        borderRadius: radii.md,
        paddingHorizontal: 16,
        paddingVertical: 8,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: armed ? t.accent : holding ? t.accentSoft : t.surface2,
      }}
    >
      {icon ? <Icon name={icon} size={22} color={fg} /> : null}
      <Text style={[title, { color: fg, textAlign: 'center', flexShrink: 1 }]}>{armed ? release : text}</Text>
    </Pressable>
  );
}

export function Card({
  children,
  active,
  testID,
  onLayout,
  dense,
}: {
  children: ReactNode;
  active?: boolean;
  testID?: string;
  onLayout?: (e: LayoutChangeEvent) => void;
  /** Tighter padding and gaps (the gym day's open card, task COVER). */
  dense?: boolean;
}) {
  const { t } = useTheme();
  return (
    <View
      testID={testID}
      onLayout={onLayout}
      style={{
        backgroundColor: active ? t.surfaceHi : t.surface,
        borderRadius: radii.lg,
        padding: dense ? 12 : 16,
        gap: dense ? 8 : 12,
        borderWidth: active ? 1 : 0,
        borderColor: t.accentSoft,
      }}
    >
      {children}
    </View>
  );
}

export function SectionLabel({ children }: { children: string }) {
  const { t } = useTheme();
  return <Text style={[sectionLabel, { color: t.muted }]}>{children}</Text>;
}

/**
 * − value + stepper. The middle is whatever the caller renders (Text or TextInput).
 * `compact` sizes it to its content (for a row that also holds a label and a button) instead of
 * stretching across the width; the buttons stay 56 dp either way.
 */
export function Stepper({
  onMinus,
  onPlus,
  minusLabel,
  plusLabel,
  children,
  compact,
  minusText = '−',
  plusText = '+',
}: {
  onMinus: () => void;
  onPlus: () => void;
  minusLabel: string;
  plusLabel: string;
  children: ReactNode;
  compact?: boolean;
  /** The buttons' visible text (the weight stepper shows its step: "−5" / "+5"). */
  minusText?: string;
  plusText?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: compact ? 4 : 8 }}>
      <GymButton label={minusText} accessibilityLabel={minusLabel} onPress={onMinus} />
      <View style={compact ? { minWidth: 40, alignItems: 'center' } : { flex: 1, alignItems: 'center' }}>{children}</View>
      <GymButton label={plusText} accessibilityLabel={plusLabel} onPress={onPlus} />
    </View>
  );
}

const ALL_STOP_KEYS: CopyKey[] = [
  ...Object.values(stopSignKeys).flat(),
  'stop.soreness',
];

/** The stop-signs list (keyed to the library's stopSigns ids). */
export function StopSignsPanel() {
  const { t } = useTheme();
  return (
    <View testID="stop-signs-panel" style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={[title, { color: t.text }]}>
        {copy['stop.title']}
      </Text>
      {ALL_STOP_KEYS.map((k) => (
        <View key={k} style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={[body, { color: t.text }]}>•</Text>
          <Text style={[body, { color: t.text, flex: 1 }]}>{copy[k]}</Text>
        </View>
      ))}
    </View>
  );
}

/** Bottom sheet with the full stop-signs list. */
export function StopSignsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityLabel={copy['stop.close']}
        onPress={onClose}
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }}
      />
      <View
        style={{
          maxHeight: '85%',
          backgroundColor: t.surface,
          borderTopLeftRadius: radii.lg,
          borderTopRightRadius: radii.lg,
          paddingBottom: insets.bottom,
        }}
      >
        <ScrollView
          contentContainerStyle={{ padding: 20, gap: 16, maxWidth: 640, width: '100%', alignSelf: 'center' }}
        >
          <StopSignsPanel />
          <GymButton testID="stop-signs-close" label={copy['stop.close']} onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}

/** Header icon: one tap to the stop signs from any gym screen. */
export function StopSignsIconButton({ hint }: { hint?: string } = {}) {
  const { t } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        testID="stop-signs-button"
        accessibilityRole="button"
        accessibilityLabel={copy['stop.open']}
        accessibilityHint={hint}
        onPress={() => setOpen(true)}
        style={{
          minWidth: GYM_TARGET,
          minHeight: GYM_TARGET,
          paddingHorizontal: 6,
          paddingVertical: 4,
          borderRadius: radii.md,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: t.surface2,
        }}
      >
        <Icon name="health_and_safety" size={20} color={t.text} />
        {/* Labelled, not a bare shield (deep dive, small gym items): the gym day's one fixed stop-signs
            entry, so it never scrolls away mid-set. Capped so it stays beside End workout. */}
        <Text testID="stop-signs-button-label" maxFontSizeMultiplier={1.3} style={[caption, { color: t.text, textAlign: 'center' }]}>
          {copy['stop.open']}
        </Text>
      </Pressable>
      <StopSignsSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * The hold tier's emergency line (`ready.result.hold.urgent`, verbatim). Shown on the
 * result, the held gym screen and the held Move card, in the text colour with an icon
 * (never colour alone), and announced as an alert by screen readers.
 */
export function UrgentLine() {
  const { t } = useTheme();
  return (
    <View
      testID="ready-hold-urgent"
      accessible
      accessibilityRole="alert"
      accessibilityLabel={copy['ready.result.hold.urgent']}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        padding: 12,
        borderRadius: radii.sm,
        backgroundColor: t.surface2,
      }}
    >
      <Icon name="emergency" size={22} color={t.text} />
      <Text style={[body, { color: t.text, flex: 1 }]}>{copy['ready.result.hold.urgent']}</Text>
    </View>
  );
}

/**
 * One calm line plus a text button that opens the full list. `compact` (the gym day, task COVER):
 * the shield and the link only, on one short line, the full list still one tap away, unchanged. It
 * is hidden from screen readers there (QA: two "Stop signs" stops in a row): the top bar's
 * stop-signs button is the one stop, and it carries the line as its hint.
 */
export function StopSignsRow({ compact = false }: { compact?: boolean } = {}) {
  const { t } = useTheme();
  const [open, setOpen] = useState(false);
  // Large text: stack the link under the line instead of squeezing it.
  const stacked = useWindowDimensions().fontScale > 1.3;
  if (compact) {
    return (
      <View testID="stop-signs-row" style={{ flexShrink: 0 }}>
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Pressable
            testID="stop-signs-row-open"
            accessibilityRole="button"
            accessibilityLabel={copy['stop.open']}
            onPress={() => setOpen(true)}
            style={{ minHeight: MIN_TARGET, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 }}
          >
            <Icon name="health_and_safety" size={20} color={t.accent} />
            <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{copy['stop.open']}</Text>
          </Pressable>
        </View>
        <StopSignsSheet open={open} onClose={() => setOpen(false)} />
      </View>
    );
  }
  return (
    <View
      testID="stop-signs-row"
      style={{ flexDirection: stacked ? 'column' : 'row', alignItems: stacked ? 'flex-start' : 'center', gap: stacked ? 0 : 10 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: stacked ? undefined : 1 }}>
        <Icon name="health_and_safety" size={20} color={t.muted} />
        <Text style={[label, { color: t.muted, flex: 1 }]}>{copy['stop.summary']}</Text>
      </View>
      <Pressable
        testID="stop-signs-row-open"
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={{ minHeight: GYM_TARGET, justifyContent: 'center', paddingHorizontal: 8 }}
      >
        <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{copy['stop.open']}</Text>
      </Pressable>
      <StopSignsSheet open={open} onClose={() => setOpen(false)} />
    </View>
  );
}

export function Muted({ children, testID, accessibilityLabel }: { children: ReactNode; testID?: string; accessibilityLabel?: string }) {
  const { t } = useTheme();
  return (
    <Text testID={testID} accessibilityLabel={accessibilityLabel} style={[label, { color: t.muted }]}>
      {children}
    </Text>
  );
}

export { fmt };
