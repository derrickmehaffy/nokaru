import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { groupThousands } from '@/features/today/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts } from '@/theme/type';
import { historyCopy } from './copy';
import type { WeekStats } from './logic';

/** From this font scale the tiles stack (History's rows use the same threshold; kept here, no cycle). */
export const STACK_FONT_SCALE = 1.3;

/** The "Last 7 days" tiles: average kcal, protein days and average steps (days off left out). */
export function WeekSummary({
  stats,
  kcalTarget,
  proteinTarget,
  stepsTarget,
}: {
  stats: WeekStats;
  kcalTarget: number | null;
  proteinTarget: number | null;
  stepsTarget: number | null;
}) {
  const { t } = useTheme();
  const n = (x: number | null) => (x == null ? '—' : groupThousands(Math.round(x)));
  const tiles = [
    {
      key: 'kcal',
      name: historyCopy['tile.kcal'],
      value: n(stats.avgKcal),
      tint: t.text,
      sub: kcalTarget != null ? `target ${groupThousands(kcalTarget)}` : '',
    },
    {
      key: 'protein',
      name: historyCopy['tile.protein'],
      value: proteinTarget != null && stats.protein.of > 0 ? `${stats.protein.reached} of ${stats.protein.of}` : '—',
      tint: t.protein,
      sub: stats.avgProteinG != null ? `avg ${Math.round(stats.avgProteinG)} g` : '',
    },
    {
      key: 'steps',
      name: historyCopy['tile.steps'],
      value: n(stats.avgSteps),
      tint: t.steps,
      sub: stepsTarget != null ? `target ${groupThousands(stepsTarget)}` : '',
    },
  ];
  // At large text the tiles stack, full width: three across, a number like "10,234" wraps or clips
  const stacked = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  return (
    <View style={{ gap: 8 }}>
      <View testID="week-summary" style={[styles.row, stacked && styles.rowStacked]}>
        {tiles.map((tile, i) => (
          <View
            key={tile.key}
            accessible
            // The first tile says what they cover ("Last 7 days"): a label on the row isn't read on Android
            accessibilityLabel={`${i === 0 ? `${historyCopy['summary.label']}. ` : ''}${tile.name}: ${tile.value}${
              tile.sub ? `, ${tile.sub}` : ''
            }`}
            style={[styles.tile, { backgroundColor: t.surface }]}
          >
            <Text style={[caption, { color: t.muted }]} maxFontSizeMultiplier={1.6}>
              {tile.name}
            </Text>
            <Text style={[styles.value, { color: tile.tint }]} maxFontSizeMultiplier={1.4}>
              {tile.value}
            </Text>
            {tile.sub ? (
              <Text style={[caption, { color: t.muted }]} maxFontSizeMultiplier={1.6}>
                {tile.sub}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
      <Text style={[caption, { color: t.muted, paddingHorizontal: 4 }]} maxFontSizeMultiplier={1.6}>
        {historyCopy['summary.caption']}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  rowStacked: { flexDirection: 'column' },
  tile: { flex: 1, minWidth: 0, borderRadius: radii.md, padding: 12, gap: 2 },
  value: { fontFamily: fonts.numeral700, fontSize: 20, lineHeight: 26, fontVariant: ['tabular-nums'] },
});
