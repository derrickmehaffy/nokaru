/**
 * The consistency calendar on Progress (design 2026-12-02-consistency-calendar): a month grid of what
 * happened each day (workout, activity, food logged, check-in, day off), from data on the device.
 * A record, not a score: no streaks, no "missed", no goals; an empty day looks like a future day.
 *
 * Cover first: seven columns of 48 dp+ cells; day numerals cap at 1.5× text so the grid holds at
 * 2×, and the marks are fixed-size icons with their own shapes (never colour alone). TalkBack: one
 * button per day with a full label; the legend is hidden (each day says it).
 */
import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Units } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, label, sectionLabel } from '@/theme/type';
import { MonthReviewRow } from '@/features/progress/MonthReview';
import { Icon } from '@/ui/Icon';
import { consistencyCopy as copy, dayLabel, factLine, marksOn, MARKS, monthGrid, monthOf, monthSpan, monthTitle, shiftMonth, shownDay, type Mark } from './consistency';
import { monthMarks } from './queries';

const MARK_ICON: Record<Mark, string> = {
  workout: 'fitness_center',
  activity: 'directions_walk',
  food: 'restaurant',
  checkIn: 'task_alt',
  dayOff: 'radio_button_unchecked',
  break: 'event_busy',
};

const TABLES = ['workout_sessions', 'activity_sessions', 'meal_entries', 'check_ins', 'day_offs', 'pauses'] as const;

export function ConsistencyCard({ db, today, startDate, units, onShareMonth }: { db: Db; today: string; startDate: string | null; units: Units; onShareMonth?: (month: string) => void }) {
  const { t } = useTheme();
  const router = useRouter();
  const first = monthOf(startDate && startDate <= today ? startDate : today);
  const last = monthOf(today);
  const [month, setMonth] = useState(last);
  const { from, to } = monthSpan(month);
  const marks = useLive(() => monthMarks(db, from, to), [db, from, to], TABLES);
  const color: Record<Mark, string> = { workout: t.accent, activity: t.steps, food: t.protein, checkIn: t.text, dayOff: t.muted, break: t.muted };
  const shown = (d: string) => shownDay(d, today, startDate);
  const fact = factLine(month, marks, shown);

  const open = (d: string) => router.push((d === today ? '/' : `/history/${d}`) as Href);

  return (
    <View testID="consistency" style={[styles.card, { backgroundColor: t.surface }]}>
      <View style={styles.head}>
        <Pressable
          testID="consistency-prev"
          accessibilityRole="button"
          accessibilityLabel={copy.prev}
          accessibilityState={{ disabled: month <= first }}
          disabled={month <= first}
          onPress={() => setMonth((m) => shiftMonth(m, -1))}
          style={styles.nav}
        >
          <Icon name="chevron_left" size={24} color={month <= first ? t.border : t.text} />
        </Pressable>
        <Text accessibilityRole="header" style={[sectionLabel, styles.title, { color: t.text }]}>
          {month === last ? copy.title : monthTitle(month)}
        </Text>
        <Pressable
          testID="consistency-next"
          accessibilityRole="button"
          accessibilityLabel={copy.next}
          accessibilityState={{ disabled: month >= last }}
          disabled={month >= last}
          onPress={() => setMonth((m) => shiftMonth(m, 1))}
          style={styles.nav}
        >
          <Icon name="chevron_right" size={24} color={month >= last ? t.border : t.text} />
        </Pressable>
      </View>
      {month === last ? <Text style={[caption, { color: t.muted, textAlign: 'center' }]}>{monthTitle(month)}</Text> : null}

      <View accessibilityRole="list" style={{ gap: 4 }}>
        {monthGrid(month).map((week, wi) => (
          <View key={wi} style={styles.week}>
            {week.map((d, i) => {
              if (!d || !shown(d)) {
                return (
                  <View key={d ?? `pad${i}`} style={styles.cell} importantForAccessibility="no" accessibilityElementsHidden>
                    {d ? (
                      <Text maxFontSizeMultiplier={1.5} style={[label, { color: t.border }]}>
                        {Number(d.slice(8))}
                      </Text>
                    ) : null}
                  </View>
                );
              }
              const ms = marksOn(d, marks);
              return (
                <Pressable
                  key={d}
                  testID={`consistency-day-${d}`}
                  accessibilityRole="button"
                  accessibilityLabel={dayLabel(d, ms)}
                  accessibilityHint={copy.hint}
                  onPress={() => open(d)}
                  // A planned break is a soft band: the cell's tint, never an empty or "missed" look
                  style={[styles.cell, ms.includes('break') ? { backgroundColor: t.surface2 } : null, d === today ? { borderColor: t.accent, borderWidth: 1 } : null]}
                >
                  <Text maxFontSizeMultiplier={1.5} style={[label, { color: t.text, fontFamily: fonts.body600 }]}>
                    {Number(d.slice(8))}
                  </Text>
                  <View style={styles.marks}>
                    {ms.map((k) => (
                      <Icon key={k} name={MARK_ICON[k]} size={11} color={color[k]} />
                    ))}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>

      <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {MARKS.filter((k) => k !== 'break' || (marks.breaks?.size ?? 0) > 0).map((k) => (
          <View key={k} style={styles.legendItem}>
            <Icon name={MARK_ICON[k]} size={14} color={color[k]} />
            <Text style={[caption, { color: t.muted }]}>{copy.mark[k]}</Text>
          </View>
        ))}
      </View>
      {fact ? (
        <Text testID="consistency-fact" style={[caption, { color: t.muted }]}>
          {fact}
        </Text>
      ) : null}
      {/* Month in review (owner decision 2026-12-03): the shown month's workouts, bests and trend */}
      <MonthReviewRow key={month} db={db} month={month} today={today} startDate={startDate} units={units} onShare={onShareMonth} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center' },
  title: { flex: 1, textAlign: 'center' },
  nav: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  week: { flexDirection: 'row', gap: 4 },
  cell: { flex: 1, minHeight: 48, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center', paddingVertical: 4, gap: 2 },
  marks: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 1, minHeight: 11 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
