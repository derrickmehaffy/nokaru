import { useState, type ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';

import { useTheme } from '@/theme/ThemeProvider';
import { fonts } from '@/theme/type';
import { ChartFrame, type ChartRow } from '@/ui/ChartFrame';
import { barGeometry, type BarDay, type BarRange } from './bars';
import { shortDate } from './logic';

const RANGES: { key: BarRange; label: string; title: string }[] = [
  { key: '7d', label: '7d', title: 'Last 7 days' },
  { key: '30d', label: '30d', title: 'Last 30 days' },
];
const HEIGHT = 150;

/**
 * A Progress card with daily bars (water, steps): a title and a 7d / 30d switch, the caller's
 * summary lines, and the bars with the target as a dashed line. Bars at the target are the
 * accent colour, the others a muted one. In the shared ChartFrame: one image for TalkBack whose
 * label is `spoken` (also shown), and every day under "Show as list".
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
  // Every day, nothing recorded included, oldest first: the list says what the bars show
  const rows: ChartRow[] = days.map((d) => ({ key: d.localDate, label: shortDate(d.localDate), value: d.value == null ? 'Nothing recorded' : format(d.value) }));
  const first = days[0]?.localDate;
  const last = days[days.length - 1]?.localDate;

  return (
    <ChartFrame
      testID={testID}
      title={title}
      ranges={{
        options: RANGES,
        value: range,
        onChange: onRange,
        groupLabel: `${title} range`,
        // Named for the card ("Water: Last 30 days"): the weight chart has its own "Last 30 days"
        optionLabel: (r) => `${title}: ${r.title}`,
        optionTestID: (k) => `${testID}-range-${k}`,
      }}
      summary={spoken}
      rows={rows}
      extra={children}
      height={height}
      onWidth={setWidth}
    >
      {g ? (
      <Svg width={width} height={height}>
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
    </ChartFrame>
  );
}
