import { and, isNull, sql } from 'drizzle-orm';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import type { WeightUnit } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { workoutSessions } from '@/features/gym/schema';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, label, sectionLabel } from '@/theme/type';
import { liftCopy, liftGeometry, liftSeries, monthDay } from './lifts';

const HEIGHT = 160;

/** Live sessions with sets (strength sessions), for the chart. */
function strengthSessions(db: Db) {
  return db
    .select({ localDate: workoutSessions.localDate, sequenceNo: workoutSessions.sequenceNo, startedAt: workoutSessions.startedAt, sets: workoutSessions.sets })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), sql`json_array_length(${workoutSessions.sets}) > 0`))
    .all();
}

/**
 * The lift chart card (Progress): pick an exercise, see its top set's weight in each session.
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
  if (series.length === 0) return null;
  const s = series.find((x) => x.exerciseId === picked) ?? series[0];
  const g = width > 0 ? liftGeometry(s, width, HEIGHT) : null;
  const last = s.points[s.points.length - 1];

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
              <SvgText key={`l${tick.label}`} x={0} y={tick.y + 4} fill={t.muted} fontSize={12} fontFamily={fonts.body500}>
                {tick.label}
              </SvgText>
            ))}
            {g.line ? <Path testID="lift-line" d={g.line} fill="none" stroke={t.accent} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /> : null}
            {g.dots.map((d, i) => (
              <Circle key={i} testID="lift-dot" cx={d.x} cy={d.y} r={4} fill={t.accent} />
            ))}
            <SvgText x={g.plot.x0} y={HEIGHT - 6} fill={t.muted} fontSize={12} fontFamily={fonts.body500}>
              {g.startLabel}
            </SvgText>
            {s.points.length > 1 ? (
              <SvgText x={g.plot.x1} y={HEIGHT - 6} textAnchor="end" fill={t.muted} fontSize={12} fontFamily={fonts.body500}>
                {g.endLabel}
              </SvgText>
            ) : null}
          </Svg>
        ) : null}
      </View>
      <Text testID="lift-last" style={[label, { color: t.text }]}>
        {liftCopy.last
          .replace('{weight}', Number.isInteger(last.value) ? String(last.value) : last.value.toFixed(1))
          .replace('{unit}', s.unit)
          .replace('{date}', monthDay(last.localDate))}
      </Text>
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
});
