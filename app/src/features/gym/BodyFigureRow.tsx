/**
 * Settings › Gym › Body figure: Male or Female, the device preference (bodyFigureSetting.ts) the
 * session review's muscle figure draws. Two 48 dp radio chips that wrap at large text; the choice
 * shows by a tick and weight, never colour alone (as the review's effort chips).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { setBodyFigure, useBodyFigure, type BodyFigureBody } from './bodyFigureSetting';
import { copy } from './copy';

const CHOICES: { value: BodyFigureBody; label: string }[] = [
  { value: 'male', label: copy['settings.bodyFigure.male'] },
  { value: 'female', label: copy['settings.bodyFigure.female'] },
];

export function BodyFigureRow() {
  const { t } = useTheme();
  const current = useBodyFigure();
  return (
    <View testID="body-figure-row" style={[styles.row, { backgroundColor: t.surface }]}>
      <View style={{ gap: 2 }}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{copy['settings.bodyFigure']}</Text>
        <Text style={[caption, { color: t.muted }]}>{copy['settings.bodyFigure.sub']}</Text>
      </View>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={`${copy['settings.bodyFigure']}, ${copy['settings.bodyFigure.sub']}`}
        style={styles.chips}
      >
        {CHOICES.map((c) => {
          const on = current === c.value;
          return (
            <Pressable
              key={c.value}
              testID={`body-figure-${c.value}`}
              accessibilityRole="radio"
              accessibilityLabel={c.label}
              accessibilityState={{ checked: on }}
              onPress={() => setBodyFigure(c.value)}
              style={[styles.chip, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
            >
              {on ? <Icon name="check" size={18} color={t.text} /> : null}
              <Text style={[body, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{c.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { borderRadius: radii.lg, paddingHorizontal: 18, paddingVertical: 12, gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 48, flexGrow: 1, flexDirection: 'row', gap: 4, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
});
