import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { Profile } from '@nokaru/shared';
import { useRouter, type Href } from 'expo-router';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { PAUSES_COPY } from '@/features/pauses/copy';
import { dailyTargets } from '@/features/today/logic';
import { formatAmount, unitFor } from '@/features/water/units';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { addDays, dayRow, datesDesc, mondayOf, pageBounds, weekHeader, weekStats, type DayRow } from './logic';
import { historyRange } from './queries';
import { WeekSummary } from './WeekSummary';
import { useUnitPrefs } from '@/units/display';

const TABLES = ['meal_entries', 'day_offs', 'weight_entries', 'workout_sessions', 'activity_sessions', 'daily_steps', 'water_entries'] as const;

type Item = { type: 'week'; key: string; text: string } | { type: 'day'; key: string; row: DayRow };

/**
 * The loaded pages of the day list (newest first), the "Last 7 days" stats and the weekly
 * rollups, live. Each page adds 30 days to one bounded range read.
 */
export function useHistory(db: Db, today: string, profile: Profile | null, pages: number) {
  const showBoth = useUnitPrefs().showBoth;
  const start = profile?.startDate && profile.startDate <= today ? profile.startDate : today;
  const oldest = useMemo(() => {
    let from = today;
    for (let p = 0; p < pages; p++) {
      const b = pageBounds(today, start, p);
      if (!b) break;
      from = b.from;
    }
    return from;
  }, [today, start, pages]);
  const hasMore = pageBounds(today, start, pages) != null;
  const range = useLive(() => historyRange(db, oldest, today), [db, oldest, today], TABLES);

  return useMemo(() => {
    const targetOf = (d: string) => (profile ? (dailyTargets(profile, d)?.calories ?? null) : null);
    const unit = unitFor(profile?.units);
    const water = (ml: number) => formatAmount(ml, unit, showBoth);
    const proteinTarget = profile ? (dailyTargets(profile, today)?.proteinG ?? null) : null;
    // "Last 7 days": the seven finished days before today (today is still going)
    const last7 = datesDesc(addDays(today, -7), addDays(today, -1)).filter((d) => d >= start);
    const summary = weekStats(last7, range, proteinTarget);

    const items: Item[] = [];
    let week: string | null = null;
    for (const d of datesDesc(oldest, today)) {
      const monday = mondayOf(d);
      if (monday !== week) {
        week = monday;
        const finished = datesDesc(monday, addDays(monday, 6)).filter((x) => x < today && x >= start);
        items.push({ type: 'week', key: `w${monday}`, text: weekHeader(monday, weekStats(finished, range, proteinTarget)) });
      }
      items.push({ type: 'day', key: d, row: dayRow(d, today, range, targetOf, water) });
    }
    return { items, summary, hasMore, targets: profile ? dailyTargets(profile, today) : null, proteinTarget };
  }, [range, oldest, today, start, profile, hasMore, showBoth]);
}

/** The History day list: the summary tiles on top, then the days, newest first, paged. */
export function HistoryList({
  db,
  today,
  profile,
  selected,
  onOpen,
}: {
  db: Db;
  today: string;
  profile: Profile | null;
  /** The day open beside the list on the inner screen. */
  selected?: string | null;
  onOpen: (date: string) => void;
}) {
  const { t } = useTheme();
  const [pages, setPages] = useState(1);
  const { items, summary, hasMore, targets, proteinTarget } = useHistory(db, today, profile, pages);
  const pausesOn = useAppConfig((c) => c.pauses);

  return (
    <FlatList
      testID="history-list"
      data={items}
      keyExtractor={(i) => i.key}
      contentContainerStyle={styles.content}
      onEndReachedThreshold={0.5}
      onEndReached={() => {
        if (hasMore) setPages((p) => p + 1);
      }}
      ListHeaderComponent={
        <>
          {/* Planned breaks (pauses.md, #981): only while the server offers them */}
          {pausesOn ? <BreaksRow /> : null}
          <WeekSummary
            stats={summary}
            kcalTarget={profile ? (targets?.calories ?? null) : null}
            proteinTarget={proteinTarget}
            stepsTarget={profile?.stepsTarget ?? null}
          />
        </>
      }
      renderItem={({ item }) =>
        item.type === 'week' ? (
          <Text
            accessibilityRole="header"
            style={[caption, styles.week, { color: t.muted }]}
            maxFontSizeMultiplier={1.6}
          >
            {item.text}
          </Text>
        ) : (
          <DayRowView row={item.row} selected={item.row.localDate === selected} onPress={() => onOpen(item.row.localDate)} />
        )
      }
    />
  );
}

/** History's way to "Planned breaks" (pauses.md, #981). */
function BreaksRow() {
  const { t } = useTheme();
  const router = useRouter();
  return (
    <Pressable
      testID="history-breaks"
      accessibilityRole="button"
      accessibilityLabel={`${PAUSES_COPY.row}. ${PAUSES_COPY.rowSub}`}
      onPress={() => router.push('/history/breaks' as Href)}
      style={[styles.breaks, { backgroundColor: t.surface }]}
    >
      <Icon name="event_busy" color={t.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{PAUSES_COPY.row}</Text>
        <Text style={[caption, { color: t.muted }]}>{PAUSES_COPY.rowSub}</Text>
      </View>
      <Icon name="chevron_right" color={t.muted} />
    </Pressable>
  );
}

/** From this font scale the status gets its own line under the date (QA on #106: at 200% it was cut). */
export const STACK_FONT_SCALE = 1.3;

export function DayRowView({ row, selected, onPress }: { row: DayRow; selected: boolean; onPress: () => void }) {
  const { t } = useTheme();
  const stacked = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  return (
    <Pressable
      testID={`history-day-${row.localDate}`}
      accessibilityRole="button"
      accessibilityLabel={row.spoken}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.row, { backgroundColor: selected ? t.surfaceHi : t.surface }]}
    >
      <View testID="history-row-top" style={stacked ? styles.topStacked : styles.top}>
        <View style={styles.date}>
          <Icon name={row.icon} size={18} color={t.muted} />
          <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]} maxFontSizeMultiplier={1.6}>
            {row.label}
          </Text>
          {row.workout ? <Icon name="fitness_center" size={16} color={t.muted} /> : null}
        </View>
        <Text
          testID="history-row-main"
          style={[body, styles.main, stacked && styles.mainStacked, { color: row.muted ? t.muted : t.text }]}
          maxFontSizeMultiplier={1.6}
        >
          {row.main}
        </Text>
      </View>
      <MiniBar row={row} />
      <Text style={[caption, { color: t.muted }]} maxFontSizeMultiplier={1.6}>
        {row.sub}
      </Text>
    </Pressable>
  );
}

/**
 * The row's segment bar with the target tick. A day off has a dashed empty track and an
 * unlogged day a dotted one (mockup History-cover): neutral, never red.
 */
function MiniBar({ row }: { row: DayRow }) {
  const { t } = useTheme();
  const tints = [t.seg1, t.seg2, t.seg3, t.seg4];
  const blank = row.kind === 'off' || row.kind === 'empty' || row.segments.length === 0;
  const target = row.target;
  // The mockup's scale: 125 % of the target, so the tick sits at 80 %
  const scale = Math.max((target ?? 0) * 1.25, row.segments.reduce((a, b) => a + b, 0), 1);
  let used = 0;
  const parts: { w: number; tint: string | null }[] = [];
  row.segments.forEach((kcal, i) => {
    const within = target == null ? kcal : Math.max(0, Math.min(kcal, target - used));
    used += kcal;
    if (within > 0) parts.push({ w: within, tint: tints[i % tints.length] });
    if (kcal - within > 0) parts.push({ w: kcal - within, tint: null });
  });
  return (
    <View
      testID={`history-bar-${row.kind}`}
      accessible={false}
      style={[
        styles.bar,
        blank
          ? {
              backgroundColor: 'transparent',
              borderWidth: 1,
              borderStyle: row.kind === 'off' ? 'dashed' : 'dotted',
              borderColor: row.kind === 'off' ? t.border : t.muted,
            }
          : { backgroundColor: t.track },
      ]}
    >
      {blank
        ? null
        : parts.map((p, i) => (
            <View
              key={i}
              style={{
                width: `${(p.w / scale) * 100}%`,
                // Past the target: a neutral muted segment (the big bar's hatch, simplified)
                backgroundColor: p.tint ?? t.muted,
                opacity: p.tint ? 1 : 0.45,
                marginRight: 2,
              }}
            />
          ))}
      {!blank && target != null ? (
        <View testID="history-tick" style={[styles.tick, { left: `${(target / scale) * 100}%`, backgroundColor: t.text }]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  breaks: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, padding: 12, borderRadius: 16, marginBottom: 12 },
  content: { paddingHorizontal: 16, paddingBottom: 96, gap: 8 },
  week: { ...label, paddingTop: 12, paddingHorizontal: 4 },
  row: { borderRadius: radii.md, paddingHorizontal: 16, paddingVertical: 12, gap: 8, minHeight: 48 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  date: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topStacked: { gap: 4 },
  main: { fontFamily: fonts.numeral600, fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' },
  mainStacked: { textAlign: 'left' },
  bar: { height: 10, borderRadius: radii.sm, flexDirection: 'row', overflow: 'visible' },
  tick: { position: 'absolute', top: -3, bottom: -3, width: 2, marginLeft: -1, borderRadius: 1 },
});
