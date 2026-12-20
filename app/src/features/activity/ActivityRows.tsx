/**
 * A day's ad-hoc workouts in History (design goal 7), Nokaru's own and imported, one row each under
 * the day's gym sessions: "Run · 9:41 AM · 32 min · 3.10 mi", with "from Zepp" for one that came
 * from Health Connect, or how it felt. Nothing on a day without. A tap opens the workout's summary
 * (ActivitySummary, owner request 2026-12-07), as a gym session's row opens its review.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { timeLabel } from '@/features/today/logic';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { activityCopy, TYPE_ICON, typeName } from './copy';
import { activitiesBetween, movingMinutes } from './minutes';
import type { ActivitySessionRow } from './schema';
import { effortCopy } from './effort';
import { appName } from './sources';
import { distanceText } from './gps/distance';
import { spokenText } from '@/units/display';

const FEEL: Record<NonNullable<ActivitySessionRow['feel']>, string> = { easy: 'Felt easy', ok: 'Felt OK', hard: 'Felt hard' };

/** "Run · 9:41 AM · 32 min · Effort 7 · 3.10 mi" (pure, for tests and screen readers). Effort only when rated (P13). */
export function activityRowText(r: ActivitySessionRow, tz: string, units: 'imperial' | 'metric'): string {
  const parts = [typeName(r.type), timeLabel(r.startedAt, tz), `${movingMinutes(r)} min`];
  if (r.effort != null) parts.push(effortCopy.effort(r.effort));
  if (r.distanceM != null) parts.push(distanceText(r.distanceM, units));
  return parts.join(' · ');
}

/** "from Zepp", or how it felt; null when there's neither. */
export function activityRowNote(r: ActivitySessionRow): string | null {
  if (r.hcOrigin) return activityCopy.fromApp(appName(r.hcOrigin));
  return r.feel ? FEEL[r.feel] : null;
}

export function ActivityRows({ db, date, tz }: { db: Db; date: string; tz: string }) {
  const { t } = useTheme();
  const router = useRouter();
  const units = useProfile((p) => p.profile?.units) ?? 'imperial';
  const rows = useLive(() => activitiesBetween(db, date, date), [db, date], ['activity_sessions']);
  if (rows.length === 0) return null;
  return (
    <View style={styles.list}>
      {rows.map((r) => {
        const text = activityRowText(r, tz, units);
        const note = activityRowNote(r);
        return (
          <Pressable
            key={r.clientId}
            testID={`history-activity-${r.clientId}`}
            accessibilityRole="button"
            accessibilityLabel={spokenText(note ? `${text}, ${note}` : text)}
            accessibilityHint={activityCopy.summaryOpenHint}
            onPress={() => router.push(`/history/activity/${r.clientId}` as Href)}
            style={({ pressed }) => [styles.row, { backgroundColor: t.surface, opacity: pressed ? 0.8 : 1 }]}
          >
            <Icon name={TYPE_ICON[r.type]} size={20} color={t.accent} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[body, { color: t.text }]}>{text}</Text>
              {note ? <Text style={[caption, { color: t.muted }]}>{note}</Text> : null}
            </View>
            <Icon name="chevron_right" size={20} color={t.muted} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10, borderRadius: radii.lg },
});
