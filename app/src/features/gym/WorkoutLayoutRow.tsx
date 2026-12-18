/**
 * Settings › Gym › Workout layout: List or Swipe, the device preference (workoutLayout.ts). Two
 * 48 dp radio chips with a line each, as Body figure's; the choice shows by a tick and weight,
 * never colour alone.
 *
 * With synced preferences (app-config `preferences`, preferences.md §4) it's one row of three,
 * `gymDayLayout`: List, One at a time, Swipe; One exercise at a time's own switch goes. Either way a
 * pick goes through changePref, so it counts as the user's choice.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { changePref, type GymDayLayout } from '@/features/preferences/prefs';
import { copy } from './copy';
import { onePageOn, useOnePage } from './onePage';
import { useWorkoutLayout } from './workoutLayout';

type Choice = 'list' | 'swipe' | GymDayLayout;

const TWO: { value: Choice; label: string; sub: string }[] = [
  { value: 'list', label: copy['settings.layout.list'], sub: copy['settings.layout.list.sub'] },
  { value: 'swipe', label: copy['settings.layout.swipe'], sub: copy['settings.layout.swipe.sub'] },
];

const THREE: { value: Choice; label: string; sub: string }[] = [
  { value: 'list', label: copy['settings.dayLayout.list'], sub: copy['settings.dayLayout.list.sub'] },
  { value: 'one-at-a-time', label: copy['settings.dayLayout.oneAtATime'], sub: copy['settings.dayLayout.oneAtATime.sub'] },
  { value: 'swipe', label: copy['settings.dayLayout.swipe'], sub: copy['settings.dayLayout.swipe.sub'] },
];

export function WorkoutLayoutRow() {
  const { t } = useTheme();
  const synced = useAppConfig((s) => s.preferences);
  const layout = useWorkoutLayout();
  const onePage = useOnePage();
  const CHOICES = synced ? THREE : TWO;
  const current: Choice = layout === 'swipe' ? 'swipe' : synced ? (onePage ? 'one-at-a-time' : 'list') : 'list';
  const pick = (v: Choice) => {
    // The two-choice row's List keeps One exercise at a time as it is
    if (!synced && v === 'list') changePref('gymDayLayout', onePageOn() ? 'one-at-a-time' : 'list');
    else changePref('gymDayLayout', v as GymDayLayout);
  };
  return (
    <View testID="workout-layout-row" style={[styles.row, { backgroundColor: t.surface }]}>
      <View style={{ gap: 2 }}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{copy['settings.layout']}</Text>
        <Text style={[caption, { color: t.muted }]}>{copy[synced ? 'settings.dayLayout.sub' : 'settings.layout.sub']}</Text>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={copy['settings.layout']} style={{ gap: 8 }}>
        {CHOICES.map((c) => {
          const on = current === c.value;
          return (
            <Pressable
              key={c.value}
              testID={`workout-layout-${c.value}`}
              accessibilityRole="radio"
              accessibilityLabel={`${c.label}. ${c.sub}`}
              accessibilityState={{ checked: on }}
              onPress={() => pick(c.value)}
              style={[styles.chip, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
            >
              <View style={{ width: 18 }}>{on ? <Icon name="check" size={18} color={t.text} /> : null}</View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[body, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{c.label}</Text>
                <Text style={[caption, { color: t.muted }]}>{c.sub}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { borderRadius: radii.lg, paddingHorizontal: 18, paddingVertical: 12, gap: 10 },
  chip: { minHeight: 48, flexDirection: 'row', gap: 8, borderRadius: radii.lg, alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8 },
});
