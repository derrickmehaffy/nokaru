import { useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { ChartFrame, type ChartRow } from '@/ui/ChartFrame';
import { labelStride, STAIR_GAP, STAIR_LABEL_SIZE, type StaircaseView } from './staircase';

const TALLEST = 58;
const LABEL_MAX_SCALE = 1.3;

/**
 * The milestone staircase card (Progress mockups) in the shared ChartFrame: the steps are one image
 * read by `view.spoken`, and each milestone with its state is under "Show as list". The maths is
 * staircase.ts.
 */
export function Staircase({ view, goalDate }: { view: StaircaseView; goalDate: string | null }) {
  const { t } = useTheme();
  const fontScale = useWindowDimensions().fontScale;
  const [width, setWidth] = useState(0);
  const n = view.stairs.length;
  const stride = labelStride({
    count: n,
    longest: Math.max(...view.stairs.map((s) => s.label.length)),
    width,
    fontScale,
    maxScale: LABEL_MAX_SCALE,
  });
  const colW = n > 0 ? (width - STAIR_GAP * (n - 1)) / n : 0;
  // A shown label may use the bars either side of it whose labels are skipped
  const boxW = stride * colW + (stride - 1) * STAIR_GAP;
  const STATE = { done: 'reached', next: 'next', todo: 'ahead' } as const;
  const rows: ChartRow[] = view.stairs.map((st, i) => ({ key: String(i), label: st.goal ? `${st.label} (goal)` : st.label, value: STATE[st.state] }));
  return (
    <ChartFrame
      testID="staircase-card"
      chartTestID="staircase"
      title="Milestones"
      summary={view.spoken}
      rows={rows}
      extra={
        <Text style={[caption, { color: t.muted, fontSize: 13 }]}>
          Goal <Text style={{ color: t.text, fontFamily: fonts.numeral600 }}>{view.goalLabel}</Text>
          {goalDate ? ` · ${goalDate}` : ''}
        </Text>
      }
      footer={
        <>
          <Text testID="staircase-next" style={[body, { color: t.text }]}>
            {view.nextLabel ? (
              <>
                Next <Text style={{ fontFamily: fonts.numeral700 }}>{view.nextLabel}</Text> ·{' '}
                <Text style={{ fontFamily: fonts.numeral500 }}>{view.toGo}</Text> to go
              </>
            ) : (
              view.nextLine
            )}
          </Text>
          {view.bestLine ? <Text style={[caption, { color: t.muted }]}>{view.bestLine}</Text> : null}
        </>
      }
    >
      <View style={styles.stairs}>
        {view.stairs.map((s, i) => (
          <View key={i} style={styles.col}>
            <View testID={`stair-${s.state}`} style={[styles.step, { height: TALLEST * s.height, backgroundColor: t.track }]}>
              <View style={{ width: `${s.fill * 100}%`, backgroundColor: s.goal ? t.gold : t.accent }} />
            </View>
          </View>
        ))}
      </View>
      <View
        testID="staircase-labels"
        onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}
        style={styles.labels}
      >
        {/* Sets the row's height; the labels are placed over it once the width is known */}
        <Text style={[caption, styles.label, { opacity: 0 }]} maxFontSizeMultiplier={LABEL_MAX_SCALE}>
          {' '}
        </Text>
        {width > 0
          ? view.stairs.map((s, k) => {
              if ((n - 1 - k) % stride !== 0) return null;
              const center = k * (colW + STAIR_GAP) + colW / 2;
              const left = Math.min(Math.max(0, center - boxW / 2), width - boxW);
              const align = left <= 0 && center - boxW / 2 < 0 ? 'left' : left >= width - boxW && center + boxW / 2 > width ? 'right' : 'center';
              return (
                <Text
                  key={k}
                  testID="stair-label"
                  numberOfLines={1}
                  maxFontSizeMultiplier={LABEL_MAX_SCALE}
                  style={[caption, styles.label, { position: 'absolute', left, width: boxW, textAlign: align, color: s.state === 'next' ? t.text : t.muted }]}
                >
                  {s.label}
                </Text>
              );
            })
          : null}
      </View>
    </ChartFrame>
  );
}

const styles = StyleSheet.create({
  stairs: { flexDirection: 'row', alignItems: 'flex-end', gap: STAIR_GAP, height: TALLEST },
  col: { flex: 1 },
  step: { borderRadius: radii.sm, overflow: 'hidden', flexDirection: 'row' },
  labels: { position: 'relative' },
  label: { fontSize: STAIR_LABEL_SIZE, fontVariant: ['tabular-nums'] },
});
