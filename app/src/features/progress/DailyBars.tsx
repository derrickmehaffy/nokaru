import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { fonts, label, sectionLabel } from '@/theme/type';
import { barGeometry, type BarDay, type BarRange } from './bars';
import { shortDate } from './logic';
import { RANGE_STACK_FONT_SCALE } from './WeightChart';

const RANGES: { key: BarRange; label: string; title: string }[] = [
  { key: '7d', label: '7d', title: 'Last 7 days' },
  { key: '30d', label: '30d', title: 'Last 30 days' },
];
const HEIGHT = 150;

/**
 * A Progress card with daily bars (water, steps): a title and a 7d / 30d switch, the caller's
 * summary lines, and the bars with the target as a dashed line. Bars at the target are the
 * accent colour, the others a muted one. The chart is one image for TalkBack, spoken by `spoken`.
 */
export function DailyBars({
  testID,
  title,
  range,
  onRange,
  days,
  target,
  format,
  spoken,
  children,
}: {
  testID: string;
  title: string;
  range: BarRange;
  onRange: (r: BarRange) => void;
  days: readonly BarDay[];
  target: number | null;
  format: (v: number) => string;
  spoken: string;
  children?: ReactNode;
}) {
  const { t } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const fontSize = Math.round(12 * Math.max(1, fontScale));
  const height = HEIGHT + 2 * (fontSize - 12);
  const g = width > 0 ? barGeometry({ days, target, width, height, fontSize, format }) : null;
  const stacked = fontScale >= RANGE_STACK_FONT_SCALE;
  const first = days[0]?.localDate;
  const last = days[days.length - 1]?.localDate;

  return (
    <View testID={testID} style={[styles.card, { backgroundColor: t.surface }]}>
      <View testID={`${testID}-head`} style={[styles.head, stacked && styles.headStacked]}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          {title}
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={`${title} range`} style={[styles.switch, { backgroundColor: t.surface2 }]}>
          {RANGES.map((r) => {
            const on = r.key === range;
            return (
              <Pressable
                key={r.key}
                testID={`${testID}-range-${r.key}`}
                accessibilityRole="radio"
                // Named for the card ("Water: Last 30 days"): the weight chart has its own "Last 30 days"
                accessibilityLabel={`${title}: ${r.title}`}
                accessibilityState={{ checked: on }}
                onPress={() => onRange(r.key)}
                hitSlop={8}
                style={[styles.option, on && { backgroundColor: t.surfaceHi }]}
              >
                <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{r.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {children}
      <View testID={`${testID}-chart`} onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))} style={{ height }}>
        {g ? (
          <Svg width={width} height={height} accessible accessibilityRole="image" accessibilityLabel={spoken}>
            <SvgText x={0} y={g.topY} fill={t.muted} fontSize={fontSize} fontFamily={fonts.body500}>
              {g.topLabel}
            </SvgText>
            <Line x1={g.plot.x0} y1={g.plot.y1} x2={g.plot.x1} y2={g.plot.y1} stroke={t.border} strokeWidth={1} />
            {g.bars.map((b) => (
              <Rect key={b.localDate} x={b.x} y={b.y} width={b.w} height={b.h} rx={Math.min(3, b.w / 2)} fill={b.atTarget ? t.accent : t.accentSoft} />
            ))}
            {g.targetY != null ? (
              <Line testID={`${testID}-target`} x1={g.plot.x0} y1={g.targetY} x2={g.plot.x1} y2={g.targetY} stroke={t.text} strokeWidth={1} strokeDasharray="4 4" />
            ) : null}
            {first ? (
              <SvgText x={g.plot.x0} y={height - 2} fill={t.muted} fontSize={fontSize} fontFamily={fonts.body500}>
                {shortDate(first)}
              </SvgText>
            ) : null}
            {last && last !== first ? (
              <SvgText x={g.plot.x1} y={height - 2} textAnchor="end" fill={t.muted} fontSize={fontSize} fontFamily={fonts.body500}>
                {shortDate(last)}
              </SvgText>
            ) : null}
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
