import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { fonts, label, sectionLabel } from '@/theme/type';
import { chartGeometry, type ChartInput, type ChartRange } from './chart';

const RANGES: { key: ChartRange; label: string; title: string }[] = [
  { key: '30d', label: '30d', title: 'Last 30 days' },
  { key: '90d', label: '90d', title: 'Last 90 days' },
  { key: 'all', label: 'All', title: 'All time' },
];
const HEIGHT = 170;
/** From this font scale the range switch gets its own row under the title (QA on #108: at 200% "All" was off-screen). */
export const RANGE_STACK_FONT_SCALE = 1.3;

/**
 * The weight chart card (Progress mockups): a range switch and an SVG of primitive shapes only
 * (SEC-038). The geometry is chart.ts; this file only draws it.
 */
export function WeightChart({
  range,
  onRange,
  input,
}: {
  range: ChartRange;
  onRange: (r: ChartRange) => void;
  input: Omit<ChartInput, 'width' | 'height'>;
}) {
  const { t } = useTheme();
  const [width, setWidth] = useState(0);
  const g = width > 0 ? chartGeometry({ ...input, width, height: HEIGHT }) : null;
  const title = RANGES.find((r) => r.key === range)?.title ?? '';
  const stacked = useWindowDimensions().fontScale >= RANGE_STACK_FONT_SCALE;

  return (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      <View testID="chart-head" style={[styles.head, stacked && styles.headStacked]}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          {title}
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Range" style={[styles.switch, { backgroundColor: t.surface2 }]}>
          {RANGES.map((r) => {
            const on = r.key === range;
            return (
              <Pressable
                key={r.key}
                accessibilityRole="radio"
                accessibilityLabel={r.title}
                accessibilityState={{ checked: on }}
                onPress={() => onRange(r.key)}
                hitSlop={8}
                style={[styles.option, on && { backgroundColor: t.surfaceHi }]}
              >
                <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>
                  {r.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View testID="weight-chart" onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))} style={{ height: HEIGHT }}>
        {g ? (
          <Svg width={width} height={HEIGHT} accessibilityRole="image" accessibilityLabel={g.spoken} accessible>
            {g.yTicks.map((tick) => (
              <Line key={`g${tick.label}`} x1={g.plot.x0} y1={tick.y} x2={g.plot.x1} y2={tick.y} stroke={t.border} strokeWidth={1} />
            ))}
            {g.yTicks.map((tick) => (
              <SvgText key={`l${tick.label}`} x={0} y={tick.y + 4} fill={t.muted} fontSize={12} fontFamily={fonts.body500}>
                {tick.label}
              </SvgText>
            ))}
            {g.milestone ? (
              <>
                <Line
                  testID="chart-milestone"
                  x1={g.plot.x0}
                  y1={g.milestone.y}
                  x2={g.plot.x1}
                  y2={g.milestone.y}
                  stroke={t.gold}
                  strokeWidth={1.5}
                  strokeDasharray="5 5"
                />
                <SvgText x={g.milestone.labelX} y={g.milestone.y - 6} textAnchor={g.milestone.labelAnchor} fill={t.gold} fontSize={12} fontFamily={fonts.body600}>
                  {g.milestone.label}
                </SvgText>
              </>
            ) : null}
            {g.area ? <Path d={g.area} fill={t.accent} fillOpacity={0.12} /> : null}
            {g.dots.map((d, i) => (
              <Circle key={i} testID="chart-dot" cx={d.x} cy={d.y} r={3} fill={t.muted} fillOpacity={0.5} />
            ))}
            {g.line ? (
              <Path testID="chart-trend" d={g.line} fill="none" stroke={t.accent} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
            ) : null}
            {g.end ? (
              <>
                <Circle cx={g.end.x} cy={g.end.y} r={5} fill={t.accent} />
                <SvgText x={g.end.labelX} y={g.end.labelY} textAnchor={g.end.labelAnchor} fill={t.text} fontSize={13} fontFamily={fonts.numeral700}>
                  {g.end.label}
                </SvgText>
              </>
            ) : null}
            {g.startLabel ? (
              <>
                <SvgText x={g.plot.x0} y={HEIGHT - 6} fill={t.muted} fontSize={12} fontFamily={fonts.body500}>
                  {g.startLabel}
                </SvgText>
                <SvgText x={g.plot.x1} y={HEIGHT - 6} textAnchor="end" fill={t.muted} fontSize={12} fontFamily={fonts.body500}>
                  Today
                </SvgText>
              </>
            ) : (
              <SvgText x={width / 2} y={HEIGHT / 2} textAnchor="middle" fill={t.muted} fontSize={13} fontFamily={fonts.body400}>
                {g.spoken}
              </SvgText>
            )}
          </Svg>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  headStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  switch: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, borderRadius: radii.full, padding: 4 },
  option: { minHeight: 32, minWidth: 44, paddingHorizontal: 12, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
