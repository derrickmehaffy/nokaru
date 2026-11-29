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
  value: string;
  sub: string;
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
          accessibilityLabel={`${c.name}: ${c.value}`}
          style={[styles.chip, { backgroundColor: t.surface }]}
        >
          <Icon name={c.icon} size={20} color={c.tint} />
          <View style={{ flexShrink: 1 }}>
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  value: { fontFamily: fonts.numeral700, fontSize: 15, lineHeight: 20, fontVariant: ['tabular-nums'] },
});
