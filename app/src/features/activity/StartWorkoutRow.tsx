import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { activityCopy, TYPE_ICON, typeName } from './copy';
import { loadActivityDraft } from './timer';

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
  if (!on) return null;
  const title = draft ? `${activityCopy.inProgress} · ${typeName(draft.type)}` : activityCopy.start;
  const sub = draft ? activityCopy.backToIt : activityCopy.startSub;
  return (
    <Pressable
      testID="start-workout"
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${sub}`}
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
