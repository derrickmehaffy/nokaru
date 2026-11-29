/**
 * The five preset cards (brief §2.1): a label, what's there, and what it means for the
 * plan (computed from the shared rules, so it can't drift). The choice shows by a radio
 * glyph, a bold label and an outline, never by colour alone. `null` checks none (the
 * equipment editor, while the profile is custom).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PRESET_IDS, PRESETS, type PresetId } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { planLine } from './preview';
import { PRESET_DESCRIPTIONS, PRESET_LABELS } from './summary';

// Computed once: the presets are constants.
const PLAN_LINES = Object.fromEntries(PRESET_IDS.map((id) => [id, planLine(PRESETS[id])])) as Record<PresetId, string>;

export function PresetCards({ value, onChange }: { value: PresetId | null; onChange: (id: PresetId) => void }) {
  const { t } = useTheme();
  return (
    <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
      {PRESET_IDS.map((id) => {
        const on = value === id;
        return (
          <Pressable
            key={id}
            testID={`preset-${id}`}
            accessibilityRole="radio"
            accessibilityLabel={`${PRESET_LABELS[id]}, ${PRESET_DESCRIPTIONS[id]}, ${PLAN_LINES[id]}`}
            accessibilityState={{ checked: on }}
            onPress={() => onChange(id)}
            style={({ pressed }) => [
              styles.card,
              { backgroundColor: on ? t.surfaceHi : t.surface, borderColor: on ? t.accent : t.border },
              on && styles.cardOn,
              { opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Icon name={on ? 'radio_button_checked' : 'radio_button_unchecked'} filled={on} color={on ? t.accent : t.muted} />
            <View style={styles.text}>
              <Text style={[body, { color: t.text, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{PRESET_LABELS[id]}</Text>
              <Text style={[caption, { color: t.muted }]}>{PRESET_DESCRIPTIONS[id]}</Text>
              <Text style={[label, { color: t.text }]}>{PLAN_LINES[id]}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 56,
  },
  cardOn: { borderWidth: 2 },
  text: { flex: 1, gap: 2 },
});
