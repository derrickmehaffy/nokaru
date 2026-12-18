/**
 * The check-in sheet's small kit (CheckInSheet-cover / -inner): cards on radius 24, buttons on
 * radius 14 at 48 dp or more, text that wraps (never a line count or a fixed height) so 200 %
 * font scale doesn't clip. No red, no warning icons: state is always said in words.
 */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import type { Units } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { weightText } from '@/units/weight';

export { groupThousands } from '@/features/today/logic';

/** A signed weight change in the user's units: "−0.9 lb", "+0.4 lb", "0.0 lb". */
/** The other system's figure, signed as the big one ("−0.8 kg"), for Show both's muted line. */
export function signedWeightOther(kg: number, units: Units): string {
  return signedWeight(kg, units === 'imperial' ? 'metric' : 'imperial');
}

export function signedWeight(kg: number, units: Units, showBoth = false): string {
  const text = weightText(Math.abs(kg), { units, showBoth });
  if (text.startsWith('0.0 ')) return text;
  return `${kg < 0 ? '−' : '+'}${text}`;
}

export function Card({
  testID,
  children,
  tone = 'surface2',
  style,
}: {
  testID?: string;
  children: ReactNode;
  tone?: 'surface2' | 'surfaceHi';
  style?: ViewStyle;
}) {
  const { t } = useTheme();
  return (
    <View testID={testID} style={[styles.card, { backgroundColor: tone === 'surfaceHi' ? t.surfaceHi : t.surface2 }, style]}>
      {children}
    </View>
  );
}

/** A card's heading: an icon and an uppercase label (the mockup's "One idea for this week" row). */
export function CardLabel({ icon, children }: { icon: string; children: string }) {
  const { t } = useTheme();
  return (
    <View style={styles.labelRow}>
      <Icon name={icon} size={18} color={t.accent} />
      <Text accessibilityRole="header" style={[sectionLabel, styles.flex, { color: t.muted }]}>
        {children}
      </Text>
    </View>
  );
}

export function Para({ children, muted, strong, testID }: { children: string; muted?: boolean; strong?: boolean; testID?: string }) {
  const { t } = useTheme();
  return (
    <Text testID={testID} style={[strong ? styles.strong : body, { color: muted ? t.muted : t.text }]}>
      {children}
    </Text>
  );
}

export function Note({ children }: { children: string }) {
  const { t } = useTheme();
  return (
    <Text accessibilityLiveRegion="polite" style={[label, { color: t.muted }]}>
      {children}
    </Text>
  );
}

export function CardButton({
  title,
  onPress,
  variant = 'secondary',
  disabled,
  testID,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'plain';
  disabled?: boolean;
  testID?: string;
}) {
  const { t } = useTheme();
  const bg = variant === 'primary' ? t.accent : variant === 'secondary' ? t.surface : 'transparent';
  const fg = variant === 'primary' ? t.onAccent : variant === 'secondary' ? t.text : t.muted;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: bg, opacity: disabled ? 0.6 : pressed ? 0.85 : 1 }]}
    >
      <Text style={[styles.buttonLabel, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

/** A row of buttons that wraps at large font scales instead of squeezing them. */
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={styles.buttons}>{children}</View>;
}

/**
 * A 7-day mini bar chart with the target as a dashed tick (the mockups' sparklines, from the kit:
 * no chart dependency). A day with no data has no bar. Decorative: the line beside it says it.
 */
export function MiniBars({ values, target, color }: { values: readonly (number | null)[]; target: number; color: string }) {
  const { t } = useTheme();
  const max = Math.max(target * 1.25, ...values.map((v) => v ?? 0));
  const H = 36;
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.bars, { height: H }]}>
      <View style={[styles.tick, { bottom: (target / max) * H, borderColor: t.muted }]} />
      {values.map((v, i) => (
        <View key={i} style={styles.barSlot}>
          {v !== null ? <View style={[styles.bar, { height: Math.max(2, (v / max) * H), backgroundColor: color }]} /> : null}
        </View>
      ))}
    </View>
  );
}

export const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 12 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1, flexShrink: 1 },
  strong: { fontFamily: fonts.numeral600, fontSize: 18, lineHeight: 24 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: {
    // Sized to its label (never a word broken mid-way at 200 % font), then grown to fill the
    // row; the row wraps when the labels don't fit side by side
    flexGrow: 1,
    flexBasis: 'auto',
    minWidth: 88,
    minHeight: 48,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonLabel: { fontFamily: fonts.body600, fontSize: 15, lineHeight: 20, textAlign: 'center' },
  bars: { width: 84, flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  barSlot: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  bar: { borderRadius: 2 },
  tick: { position: 'absolute', left: 0, right: 0, borderTopWidth: 1, borderStyle: 'dashed' },
  caption: caption,
});
