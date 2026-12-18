import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import type { Profile } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { DayRowView } from '@/features/history/HistoryList';
import { addDays, datesDesc, dayRow } from '@/features/history/logic';
import { historyRange } from '@/features/history/queries';
import { dailyTargets } from '@/features/today/logic';
import { formatAmount, unitFor } from '@/features/water/units';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts, label, sectionLabel } from '@/theme/type';
import { useUnitPrefs } from '@/units/display';

const TABLES = ['meal_entries', 'day_offs', 'weight_entries', 'workout_sessions', 'daily_steps', 'water_entries'] as const;

/** Progress's History card: the last 3 days (as in History) and "See all". */
export function HistoryPreview({ db, today, profile }: { db: Db; today: string; profile: Profile | null }) {
  const showBoth = useUnitPrefs().showBoth;
  const { t } = useTheme();
  const router = useRouter();
  const from = addDays(today, -2);
  const range = useLive(() => historyRange(db, from, today), [db, from, today], TABLES);
  const start = profile?.startDate ?? today;
  const rows = datesDesc(from, today)
    .filter((d) => d >= start)
    .map((d) =>
      dayRow(
        d,
        today,
        range,
        (x) => (profile ? (dailyTargets(profile, x)?.calories ?? null) : null),
        (ml) => formatAmount(ml, unitFor(profile?.units), showBoth),
      ),
    );

  return (
    <View testID="history-preview" style={{ gap: 8 }}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          History
        </Text>
        <Pressable accessibilityRole="link" accessibilityLabel="See all history" onPress={() => router.push('/history' as Href)} style={styles.link}>
          <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>See all</Text>
        </Pressable>
      </View>
      {rows.map((row) => (
        <DayRowView
          key={row.localDate}
          row={row}
          selected={false}
          onPress={() => (row.localDate === today ? router.navigate('/') : router.push(`/history/${row.localDate}` as Href))}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4 },
  link: { minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'flex-end', paddingHorizontal: 4 },
});
