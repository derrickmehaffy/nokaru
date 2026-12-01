import { and, isNull, sql } from 'drizzle-orm';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import type { WeightUnit } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { workoutSessions } from '@/features/gym/schema';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, label, sectionLabel } from '@/theme/type';
import { liftChartHeight, liftCopy, liftGeometry, liftSeries, monthDay } from './lifts';


/** Live sessions with sets (strength sessions), for the chart. */
function strengthSessions(db: Db) {
  return db
    .select({ localDate: workoutSessions.localDate, sequenceNo: workoutSessions.sequenceNo, startedAt: workoutSessions.startedAt, sets: workoutSessions.sets })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), sql`json_array_length(${workoutSessions.sets}) > 0`))
    .all();
}

/**
 * The lift chart card (Progress): pick an exercise, see its top set's weight in each session, and a
 * dashed estimated one-rep max (Epley, from sets of 12 reps or fewer; display only).
 * Local sessions only, so it works offline. Primitive SVG shapes only (SEC-038). Nothing when no
 * loaded lift has been logged yet.
 */
export function LiftChart({ db, units }: { db: Db; units: 'imperial' | 'metric' }) {
  const { t } = useTheme();
  const preferred: WeightUnit = units === 'metric' ? 'kg' : 'lb';
  const rows = useLive(() => strengthSessions(db), [db], ['workout_sessions']);
  const series = liftSeries(rows, preferred);
  const [picked, setPicked] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const fontScale = useWindowDimensions().fontScale;
  const HEIGHT = liftChartHeight(fontScale);
  if (series.length === 0) return null;
  const s = series.find((x) => x.exerciseId === picked) ?? series[0];
  const g = width > 0 ? liftGeometry(s, width, HEIGHT, fontScale) : null;
  const last = s.points[s.points.length - 1];
  // The latest session with a usable set (reps of 12 or fewer) gives the estimate shown
  const lastEst = [...s.points].reverse().find((p) => p.e1rm != null);

  return (
    <View testID="lift-chart-card" style={[styles.card, { backgroundColor: t.surface }]}>
      <View style={{ gap: 2 }}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          {liftCopy.title}
        </Text>
        <Text style={[caption, { color: t.muted }]}>{liftCopy.sub}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Exercise">
        {series.map((x) => {
          const on = x.exerciseId === s.exerciseId;
          return (
            <Pressable
              key={x.exerciseId}
              testID={`lift-pick-${x.exerciseId}`}
              accessibilityRole="radio"
              accessibilityLabel={x.name}
              accessibilityState={{ checked: on }}
              onPress={() => setPicked(x.exerciseId)}
              style={[styles.chip, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
            >
              <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{x.name}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <View testID="lift-chart" onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))} style={{ height: HEIGHT }}>
        {g ? (
          <Svg width={width} height={HEIGHT} accessible accessibilityRole="image" accessibilityLabel={g.spoken}>
            {g.yTicks.map((tick) => (
              <Line key={`g${tick.label}`} x1={g.plot.x0} y1={tick.y} x2={g.plot.x1} y2={tick.y} stroke={t.border} strokeWidth={1} />
            ))}
            {g.yTicks.map((tick) => (
              <SvgText key={`l${tick.label}`} x={0} y={tick.y + g.fontSize / 3} fill={t.muted} fontSize={g.fontSize} fontFamily={fonts.body500}>
                {tick.label}
              </SvgText>
            ))}
            <SvgText testID="lift-unit" x={g.unitLabel.x} y={g.unitLabel.y} fill={t.muted} fontSize={g.fontSize} fontFamily={fonts.body600}>
              {g.unitLabel.text}
            </SvgText>
            {g.e1rmLine ? (
              <Path testID="lift-e1rm-line" d={g.e1rmLine} fill="none" stroke={t.protein} strokeWidth={2} strokeDasharray="6 5" strokeLinecap="round" strokeLinejoin="round" />
            ) : null}
            {g.e1rmDots.map((d, i) => (
              <Circle key={`e${i}`} testID="lift-e1rm-dot" cx={d.x} cy={d.y} r={3} fill={t.surface} stroke={t.protein} strokeWidth={2} />
            ))}
            {g.line ? <Path testID="lift-line" d={g.line} fill="none" stroke={t.accent} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /> : null}
            {g.dots.map((d, i) => (
              <Circle key={i} testID="lift-dot" cx={d.x} cy={d.y} r={4} fill={t.accent} />
            ))}
            {g.dateLabels.map((d) => (
              <SvgText key={`${d.anchor}${d.text}`} testID="lift-date" x={d.x} y={d.y} textAnchor={d.anchor} fill={t.muted} fontSize={g.fontSize} fontFamily={fonts.body500}>
                {d.text}
              </SvgText>
            ))}
          </Svg>
        ) : null}
      </View>
      {lastEst ? (
        <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.legendItem}>
            <View style={[styles.swatch, { backgroundColor: t.accent }]} />
            <Text style={[caption, { color: t.muted }]}>{liftCopy.legendTop}</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.swatch, styles.swatchDashed, { borderColor: t.protein }]} />
            <Text style={[caption, { color: t.muted }]}>{liftCopy.legendE1rm}</Text>
          </View>
        </View>
      ) : null}
      <Text testID="lift-last" style={[label, { color: t.text }]}>
        {/* As entered (45 kg stays 45 kg): the converted value is only for the chart (QA) */}
        {liftCopy.last
          .replace('{weight}', Number.isInteger(last.weight) ? String(last.weight) : String(Number(last.weight.toFixed(2))))
          .replace('{unit}', last.unit)
          .replace('{date}', monthDay(last.localDate))}
      </Text>
      {lastEst ? (
        <Text testID="lift-e1rm" style={[caption, { color: t.muted }]}>
          {liftCopy.e1rm.replace('{weight}', String(Math.round(lastEst.e1rm!))).replace('{unit}', s.unit)}
        </Text>
      ) : null}
      {s.converted ? (
        <Text testID="lift-converted" style={[caption, { color: t.muted }]}>
          {liftCopy.converted.replace('{unit}', s.unit).replace('{other}', s.unit === 'lb' ? 'kg' : 'lb')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  chips: { gap: 8, paddingVertical: 2 },
  chip: { minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full, justifyContent: 'center' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 18, height: 3, borderRadius: 2 },
  swatchDashed: { height: 0, borderTopWidth: 2, borderStyle: 'dashed', backgroundColor: 'transparent' },
});
