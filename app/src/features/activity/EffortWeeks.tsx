/**
 * Progress › "Week by week" (P13; session-effort.md): six weeks of minutes stacked by kind (strength,
 * cardio, easy movement), each week's effort total (your rating × minutes) under its bar, and one
 * plain line comparing last week with your own four weeks before it. Shown only while the server
 * announces sessionEffort. Never risk, strain, ratios or targets.
 *
 * Cover first: plain Views (no chart library), bars in a row that fits 360 dp; numbers cap at 1.5×.
 * TalkBack: each week is one element with its minutes and effort; the legend is hidden.
 */
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, label, sectionLabel } from '@/theme/type';
import { effortCopy, effortWeeks, lastWeekVsUsual, mondayOf, type EffortWeek, type SessionKind } from './effort';
import { effortSessions } from './effortData';

const BAR_HEIGHT = 96;
const KINDS: readonly SessionKind[] = ['strength', 'cardio', 'easy'];
const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`;

/** "Week of Nov 30: strength 50 min, cardio 20 min, easy movement 30 min, effort 450" (pure, for TalkBack). */
export function weekLabel(w: EffortWeek): string {
  const parts = KINDS.filter((k) => w.minutes[k] > 0).map((k) => `${effortCopy[k].toLowerCase()} ${w.minutes[k]} min`);
  if (w.rated) parts.push(`effort ${w.total}`);
  return `Week of ${shortDate(w.weekOf)}: ${parts.length ? parts.join(', ') : 'no workouts'}`;
}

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

  return (
    <View testID="effort-weeks" style={[styles.card, { backgroundColor: t.surface }]}>
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
        {effortCopy.weekByWeek}
      </Text>
      <View style={styles.bars}>
        {weeks.map((w) => (
          <View key={w.weekOf} testID={`effort-week-${w.weekOf}`} accessible accessibilityLabel={weekLabel(w)} style={styles.col}>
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
      <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {KINDS.map((k) => (
          <View key={k} style={styles.legendItem}>
            <View style={[styles.swatch, { backgroundColor: color[k] }]} />
            <Text style={[caption, { color: t.muted }]}>{effortCopy[k]}</Text>
          </View>
        ))}
      </View>
      {vs ? (
        <Text testID="effort-vs" style={[label, { color: t.text }]}>
          {effortCopy[vs]}
        </Text>
      ) : null}
      <Text style={[caption, { color: t.muted }]}>{effortCopy.info}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  bars: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  col: { flex: 1, alignItems: 'center', gap: 2 },
  track: { width: 18, justifyContent: 'flex-end', gap: 1 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 2 },
});
