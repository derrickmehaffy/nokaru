import { useState } from 'react';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import { useTheme } from '@/theme/ThemeProvider';
import { fonts } from '@/theme/type';
import { ChartFrame, type ChartRow } from '@/ui/ChartFrame';
import { chartGeometry, type ChartInput, type ChartRange } from './chart';
import { shortDate } from './logic';
import { useUnitPrefs } from '@/units/display';
import { weightSpoken, weightText } from '@/units/weight';

const RANGES: { key: ChartRange; label: string; title: string }[] = [
  { key: '30d', label: '30d', title: 'Last 30 days' },
  { key: '90d', label: '90d', title: 'Last 90 days' },
  { key: 'all', label: 'All', title: 'All time' },
];
const HEIGHT = 170;
/** Kept for callers: from this font scale the range switch gets its own row (QA on #108). */
export { RANGE_STACK_FONT_SCALE } from '@/ui/ChartFrame';

/**
 * The weight chart card (Progress mockups) in the shared ChartFrame (accessible-charts.md): an SVG
 * of primitive shapes only (SEC-038), the summary as its label and visible line, and the weigh-ins
 * (with the trend) under "Show as list". The geometry is chart.ts; this file only draws it.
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
  // The summary exists before the drawing is measured (it's the frame's label and visible line)
  const spoken = g?.spoken ?? chartGeometry({ ...input, width: 320, height: HEIGHT }).spoken;
  const trendOn = new Map(input.trend.map((p) => [p.localDate, p.trendKg]));
  // The list under the chart carries Show both; the chart keeps one axis (preferences.md §3)
  const prefs = { units: input.units, showBoth: useUnitPrefs().showBoth };
  const rows: ChartRow[] = input.weighIns.map((w) => {
    const tr = trendOn.get(w.localDate);
    return { key: w.localDate, label: shortDate(w.localDate), value: tr != null ? `${weightText(w.weightKg, prefs)} · trend ${weightText(tr, prefs)}` : weightText(w.weightKg, prefs),
      spoken: tr != null ? `${weightSpoken(w.weightKg, prefs)}, trend ${weightSpoken(tr, prefs)}` : weightSpoken(w.weightKg, prefs),
    };
  });

  return (
    <ChartFrame
      testID="weight-card"
      chartTestID="weight-chart"
      title={title}
      ranges={{ options: RANGES, value: range, onChange: onRange, groupLabel: 'Range' }}
      summary={spoken}
      rows={rows}
      height={HEIGHT}
      onWidth={setWidth}
    >
      {g ? (
      <Svg width={width} height={HEIGHT}>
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
    </ChartFrame>
  );
}
