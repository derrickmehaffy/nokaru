/**
 * Settings › Gym › Workout layout: List or Swipe, the device preference (workoutLayout.ts). Two
 * 48 dp radio chips with a line each, as Body figure's; the choice shows by a tick and weight,
 * never colour alone.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy } from './copy';
import { setWorkoutLayout, useWorkoutLayout, type WorkoutLayout } from './workoutLayout';

const CHOICES: { value: WorkoutLayout; label: string; sub: string }[] = [
  { value: 'list', label: copy['settings.layout.list'], sub: copy['settings.layout.list.sub'] },
  { value: 'swipe', label: copy['settings.layout.swipe'], sub: copy['settings.layout.swipe.sub'] },
];

export function WorkoutLayoutRow() {
  const { t } = useTheme();
  const current = useWorkoutLayout();
  return (
    <View testID="workout-layout-row" style={[styles.row, { backgroundColor: t.surface }]}>
      <View style={{ gap: 2 }}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{copy['settings.layout']}</Text>
        <Text style={[caption, { color: t.muted }]}>{copy['settings.layout.sub']}</Text>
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
              onPress={() => setWorkoutLayout(c.value)}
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
