/**
 * Settings › Health › Heart rate (heart-rate-zones.md, Z1): the maximum heart rate the light,
 * moderate and vigorous bands use after a walk or ride. Empty, it's estimated from the age. Kept on
 * this phone only: never sent to the server, the connector or a model.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { MAX_HR_MAX, MAX_HR_MIN, parseMaxHr, setOwnMaxHr, useOwnMaxHr } from '@/features/activity/hrZones';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';

// App copy, signed off by the PM (2026-12-18)
export const maxHrCopy = {
  section: 'Heart rate',
  title: 'Maximum heart rate',
  value: (max: number) => `${max} bpm`,
  fromAge: 'From your age',
  intro: 'Used for the light, moderate and vigorous bands after a walk or ride. Leave it empty to estimate it from your age.',
  field: 'Beats per minute',
  save: 'Save',
  useAge: 'Use my age',
  error: `Enter ${MAX_HR_MIN} to ${MAX_HR_MAX}, or leave it empty.`,
} as const;

export function MaxHrSetting() {
  const { t } = useTheme();
  const own = useOwnMaxHr();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState(false);

  const start = () => {
    setText(own == null ? '' : String(own));
    setError(false);
    setOpen(true);
  };
  const save = () => {
    const trimmed = text.trim();
    if (trimmed === '') {
      setOwnMaxHr(null);
      setOpen(false);
      return;
    }
    const n = parseMaxHr(trimmed);
    if (n == null) {
      setError(true);
      return;
    }
    setOwnMaxHr(n);
    setOpen(false);
  };
  const useAge = () => {
    setOwnMaxHr(null);
    setOpen(false);
  };

  const value = own == null ? maxHrCopy.fromAge : maxHrCopy.value(own);
  return (
    <View testID="max-hr" style={[styles.card, { backgroundColor: t.surface }]}>
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
        {maxHrCopy.section}
      </Text>
      <Pressable
        testID="max-hr-row"
        accessibilityRole="button"
        accessibilityLabel={`${maxHrCopy.title}, ${own == null ? maxHrCopy.fromAge : `${own} beats per minute`}`}
        onPress={start}
        style={styles.row}
      >
        <Text style={[body, { color: t.text, fontFamily: fonts.body500, flex: 1 }]}>{maxHrCopy.title}</Text>
        <Text style={[body, { color: t.text, fontFamily: fonts.numeral600 }]}>{value}</Text>
      </Pressable>
      {open ? (
        <View style={{ gap: 8 }}>
          <Text style={[caption, { color: t.muted }]}>{maxHrCopy.intro}</Text>
          <TextInput
            testID="max-hr-input"
            accessibilityLabel={maxHrCopy.field}
            placeholder={maxHrCopy.field}
            placeholderTextColor={t.muted}
            keyboardType="number-pad"
            maxLength={3}
            value={text}
            onChangeText={(v) => {
              setText(v.replace(/[^0-9]/g, ''));
              setError(false);
            }}
            style={[styles.input, { color: t.text, borderColor: error ? t.text : t.inputBorder, backgroundColor: t.surface2 }]}
          />
          {error ? (
            <Text testID="max-hr-error" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
              {maxHrCopy.error}
            </Text>
          ) : null}
          <View style={styles.buttons}>
            <Pressable testID="max-hr-save" accessibilityRole="button" onPress={save} style={[styles.button, { backgroundColor: t.accent }]}>
              <Text style={[label, { color: t.onAccent, fontFamily: fonts.body600 }]}>{maxHrCopy.save}</Text>
            </Pressable>
            <Pressable testID="max-hr-age" accessibilityRole="button" onPress={useAge} style={[styles.button, { backgroundColor: t.surface2 }]}>
              <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{maxHrCopy.useAge}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: 48 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12, fontSize: 18 },
  // Wraps at large font: each button takes the full width
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 48, paddingHorizontal: 20, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
