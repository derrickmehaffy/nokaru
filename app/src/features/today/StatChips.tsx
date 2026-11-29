import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { HERO_MAX_SCALE } from './logic';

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
}

/** Steps, trend weight, next milestone: a compact row under the hero. */
export function StatChips({ chips }: { chips: Chip[] }) {
  const { t } = useTheme();
  return (
    <View style={styles.row}>
      {chips.map((c) => (
        <View
          key={c.name}
          accessible
          accessibilityLabel={`${c.name}: ${c.spoken ?? c.value}`}
          style={[styles.chip, { backgroundColor: t.surface }]}
        >
          <Icon name={c.icon} size={20} color={c.tint} />
          <View style={{ alignSelf: 'stretch' }}>
            <Text numberOfLines={1} maxFontSizeMultiplier={HERO_MAX_SCALE} style={[styles.value, { color: t.text }]}>
              {c.value}
            </Text>
            <Text numberOfLines={1} maxFontSizeMultiplier={HERO_MAX_SCALE} style={[caption, { color: t.muted }]}>
              {c.sub}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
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
