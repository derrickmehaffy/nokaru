/**
 * Progress › "Week by week" (P13; session-effort.md): six weeks of minutes stacked by kind (strength,
 * cardio, easy movement), each week's effort total (your rating × minutes) under its bar, and one
 * plain line comparing last week with your own four weeks before it. Shown only while the server
 * announces sessionEffort. Never risk, strain, ratios or targets.
 *
 * Cover first: plain Views (no chart library), bars in a row that fits 360 dp; numbers cap at 1.5×.
 * TalkBack (ChartFrame): the bars are one image read by the summary; each week's minutes and effort
 * are rows under "Show as list"; the legend is hidden.
 */
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { caption, fonts, label } from '@/theme/type';
import { ChartFrame, type ChartRow } from '@/ui/ChartFrame';
import { effortCopy, effortWeeks, lastWeekVsUsual, mondayOf, type EffortWeek, type SessionKind } from './effort';
import { effortSessions } from './effortData';
import { spokenText } from '@/units/display';

const BAR_HEIGHT = 96;
const KINDS: readonly SessionKind[] = ['strength', 'cardio', 'easy'];
const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`;

/** "strength 50 min, cardio 20 min, easy movement 30 min, effort 450" (pure): a week's list value. */
export function weekValue(w: EffortWeek): string {
  const parts = KINDS.filter((k) => w.minutes[k] > 0).map((k) => `${effortCopy[k].toLowerCase()} ${w.minutes[k]} min`);
  if (w.rated) parts.push(`effort ${w.total}`);
  return parts.length ? parts.join(', ') : 'no workouts';
}

/** "Week of Nov 30: strength 50 min, cardio 20 min, easy movement 30 min, effort 450" (pure). */
export function weekLabel(w: EffortWeek): string {
  return `Week of ${shortDate(w.weekOf)}: ${weekValue(w)}`;
}

/** The chart's summary: last week against your usual, or what it shows while that isn't known yet. */
export const EFFORT_SUMMARY_NO_COMPARISON = 'Workout minutes for the last 6 weeks, by kind.';

export function EffortWeeks({ db, today }: { db: Db; today: string }) {
  const { t } = useTheme();
  const on = useAppConfig((c) => c.sessionEffort);
  const from = new Date(Date.parse(`${mondayOf(today)}T00:00:00Z`) - 5 * 7 * DAY_MS).toISOString().slice(0, 10);
  const sessions = useLive(() => effortSessions(db, from, today), [db, from, today], ['workout_sessions', 'activity_sessions']);
  const weeks = useMemo(() => effortWeeks(sessions, today), [sessions, today]);
  if (!on) return null;
  const color: Record<SessionKind, string> = { strength: t.accent, cardio: t.protein, easy: t.steps };
  const max = Math.max(1, ...weeks.map((w) => w.minutes.strength + w.minutes.cardio + w.minutes.easy));
  const vs = lastWeekVsUsual(weeks);

  const summary = vs ? effortCopy[vs] : EFFORT_SUMMARY_NO_COMPARISON;
  const rows: ChartRow[] = weeks.map((w) => ({ key: w.weekOf, label: `Week of ${shortDate(w.weekOf)}`, value: weekValue(w), spoken: spokenText(weekValue(w)) }));

  // In the shared ChartFrame (accessible-charts.md): the bars are one image whose label is the
  // summary; each week's numbers are under "Show as list". The legend names the colours, and the
  // list carries every value, so colour is never the only way to read it.
  return (
    <ChartFrame
      testID="effort-weeks"
      title={effortCopy.weekByWeek}
      summary={summary}
      rows={rows}
      footer={
        <>
          <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {KINDS.map((k) => (
              <View key={k} style={styles.legendItem}>
                <View style={[styles.swatch, { backgroundColor: color[k] }]} />
                <Text style={[caption, { color: t.muted }]}>{effortCopy[k]}</Text>
              </View>
            ))}
          </View>
          <Text style={[caption, { color: t.muted }]}>{effortCopy.info}</Text>
        </>
      }
    >
      <View style={styles.bars}>
        {weeks.map((w) => (
          <View key={w.weekOf} testID={`effort-week-${w.weekOf}`} style={styles.col}>
            <View style={[styles.track, { height: BAR_HEIGHT }]}>
              {KINDS.map((k) =>
                w.minutes[k] > 0 ? <View key={k} style={{ height: (w.minutes[k] / max) * BAR_HEIGHT, backgroundColor: color[k], borderRadius: 2 }} /> : null,
              )}
            </View>
            <Text maxFontSizeMultiplier={1.5} style={[caption, { color: t.muted }]}>
              {shortDate(w.weekOf)}
            </Text>
            <Text maxFontSizeMultiplier={1.5} style={[label, { color: t.text, fontFamily: fonts.body600 }]}>
              {w.rated ? w.total : '–'}
            </Text>
          </View>
        ))}
      </View>
    </ChartFrame>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  col: { flex: 1, alignItems: 'center', gap: 2 },
  track: { width: 18, justifyContent: 'flex-end', gap: 1 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 2 },
});
