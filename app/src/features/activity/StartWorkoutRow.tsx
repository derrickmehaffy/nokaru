import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useProfileToday } from '@/features/gym/profileDate';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { activityCopy, TYPE_ICON, typeName } from './copy';
import { activitiesBetween } from './minutes';
import { loadActivityDraft } from './timer';
import { spokenText } from '@/units/display';

/**
 * "Start a workout" on Today and Move (1.4.0): only once the server announces `activities`
 * (app-config). With a workout in progress (or finished but not saved) it leads back to it.
 * `refreshKey` re-reads the draft (the screens pass their focus).
 */
export function StartWorkoutRow({ refreshKey }: { refreshKey?: unknown }) {
  const { t } = useTheme();
  const router = useRouter();
  const on = useAppConfig((s) => s.activities);
  // Read again on each refresh (focus). A bare read in render is cached by the React Compiler,
  // so Today, which stays mounted, kept "Start a workout" during a workout (found on #343).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshKey is the re-read trigger
  const draft = useMemo(() => loadActivityDraft(), [refreshKey]);
  // Today's workouts so far (design goal 7): "Today: 2 workouts · 52 min" under Start a workout.
  // Re-read on focus like the draft (finishing a workout always comes back here), not a live query.
  const db = useDb();
  // The profile's day, like Today's header and the check-ins (#264): a workout is saved on the
  // profile zone's date (activityPayload), so the device's date counted the wrong day when the two
  // zones differ (QA 1, 1.5 pre-release)
  const today = useProfileToday();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshKey is the re-read trigger
  const done = useMemo(() => activitiesBetween(db, today, today), [db, today, refreshKey]);
  if (!on) return null;
  const title = draft ? `${activityCopy.inProgress} · ${typeName(draft.type)}` : activityCopy.start;
  // Seconds summed, then rounded once, as Progress does (QA on #348: four short walks read 1 min here, 2 there)
  const doneMinutes = Math.round(done.reduce((sum, w) => sum + w.movingSeconds, 0) / 60);
  const sub = draft ? activityCopy.backToIt : done.length > 0 ? activityCopy.doneToday(doneMinutes, done.length) : activityCopy.startSub;
  return (
    <Pressable
      testID="start-workout"
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${spokenText(sub)}`}
      onPress={() => router.push('/activity' as Href)}
      style={[styles.row, { backgroundColor: t.surface }]}
    >
      <Icon name={draft ? TYPE_ICON[draft.type] : 'directions_run'} size={24} color={t.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{title}</Text>
        <Text style={[caption, { color: t.muted }]}>{sub}</Text>
      </View>
      <Icon name="chevron_right" size={22} color={t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, borderRadius: radii.lg, paddingHorizontal: 16, paddingVertical: 12 },
});
