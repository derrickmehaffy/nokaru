import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { HERO_MAX_SCALE } from './logic';

/** From this font scale the chips stack (the same threshold as setup's tiles and History's rows). */
export const STACK_FONT_SCALE = 1.3;

export interface Chip {
  icon: string;
  tint: string;
  /** For screen readers: "Trend weight". */
  name: string;
  /** Shown: short, no unit ("218.3"). */
  value: string;
  sub: string;
  /** For screen readers, with the unit ("218.3 lb"); defaults to value. */
  spoken?: string;
  /** Makes the chip a button (the steps chip opens Connect while not connected). */
  onPress?: () => void;
  accessibilityHint?: string;
}

/**
 * Steps, trend weight, next milestone: a compact row under the hero. `notes`: short lines under the
 * row (the steps baseline caption, the time-zone note); they wrap rather than clip.
 */
export function StatChips({ chips, notes = [] }: { chips: Chip[]; notes?: string[] }) {
  const { t } = useTheme();
  // At large text the chips stack, full width, and their text keeps the user's size: the 3-across
  // row only fits by shrinking it (adjustsFontSizeToFit), which undoes the setting.
  const stacked = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  const fit = stacked ? {} : ({ numberOfLines: 1, adjustsFontSizeToFit: true } as const);
  const row = (
    <View testID="stat-chips" style={[styles.row, stacked && styles.rowStacked]}>
      {chips.map((c) => {
        const inner = (
          <>
            <Icon name={c.icon} size={20} color={c.tint} testID={`chip-icon-${c.name}`} />
            <View style={{ alignSelf: 'stretch' }}>
              <Text
                testID={`chip-value-${c.name}`}
                {...fit}
                maxFontSizeMultiplier={HERO_MAX_SCALE}
                style={[styles.value, { color: t.text }]}
              >
                {c.value}
              </Text>
              <Text
                testID={`chip-sub-${c.name}`}
                {...fit}
                maxFontSizeMultiplier={HERO_MAX_SCALE}
                style={[caption, { color: t.muted }]}
              >
                {c.sub}
              </Text>
            </View>
          </>
        );
        const label = `${c.name}: ${c.spoken ?? c.value}`;
        return c.onPress ? (
          <Pressable
            key={c.name}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={c.accessibilityHint}
            onPress={c.onPress}
            style={({ pressed }) => [
              styles.chip,
              stacked && styles.chipStacked,
              { backgroundColor: t.surface, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            {inner}
          </Pressable>
        ) : (
          <View
            key={c.name}
            accessible
            accessibilityLabel={label}
            style={[styles.chip, stacked && styles.chipStacked, { backgroundColor: t.surface }]}
          >
            {inner}
          </View>
        );
      })}
    </View>
  );
  if (notes.length === 0) return row;
  return (
    <View style={{ gap: 6 }}>
      {row}
      {notes.map((n) => (
        <Text key={n} style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>
          {n}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  rowStacked: { flexDirection: 'column' },
  // Stacked: the icon beside the text, which wraps rather than shrinks
  chipStacked: { flex: 0, flexDirection: 'row', alignItems: 'center', gap: 12 },
  chip: {
    flex: 1,
    minHeight: 56,
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    // Icon above the text: the full chip width goes to the numbers (the inner column is narrow).
    alignItems: 'flex-start',
    gap: 4,
  },
  value: { fontFamily: fonts.numeral700, fontSize: 15, lineHeight: 20, fontVariant: ['tabular-nums'] },
});
