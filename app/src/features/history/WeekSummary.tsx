import { StyleSheet, Text, View } from 'react-native';

import { groupThousands } from '@/features/today/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts } from '@/theme/type';
import { historyCopy } from './copy';
import type { WeekStats } from './logic';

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
  return (
    <View style={{ gap: 8 }}>
      <View testID="week-summary" accessibilityLabel={historyCopy['summary.label']} style={styles.row}>
        {tiles.map((tile) => (
          <View
            key={tile.key}
            accessible
            accessibilityLabel={`${tile.name}: ${tile.value}${tile.sub ? `, ${tile.sub}` : ''}`}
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
  tile: { flex: 1, minWidth: 0, borderRadius: radii.md, padding: 12, gap: 2 },
  value: { fontFamily: fonts.numeral700, fontSize: 20, lineHeight: 26, fontVariant: ['tabular-nums'] },
});
