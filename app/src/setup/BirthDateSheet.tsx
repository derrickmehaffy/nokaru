/**
 * Birth date picker: a bottom sheet with month chips and day/year fields.
 * No native date-picker module: three plain controls work with TalkBack, a
 * keyboard and 200% text, and the value is checked with the shared BirthDate
 * schema (an adult, not in the future) before it's accepted.
 */
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BirthDate } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label, sectionLabel } from '@/theme/type';

import { FieldError, NumberInput } from './ui';

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** '1968-11-23' → { full: '23 November 1968', short: 'Nov 1968' }. */
export function formatBirthDate(date: string): { full: string; short: string } {
  const [y, m, d] = date.split('-').map(Number);
  const month = MONTHS[m - 1] ?? '';
  return { full: `${d} ${month} ${y}`, short: `${month.slice(0, 3)} ${y}` };
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** The YYYY-MM-DD for the parts, or an error message. */
export function birthDateFrom(month: number | null, day: string, year: string): { date: string } | { error: string } {
  const d = Number(day.trim());
  const y = Number(year.trim());
  if (month == null || !/^\d{1,2}$/.test(day.trim()) || !/^\d{4}$/.test(year.trim())) {
    return { error: 'Choose a month, then enter the day and the 4-digit year.' };
  }
  const date = `${y}-${pad2(month)}-${pad2(d)}`;
  const parsed = BirthDate.safeParse(date);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? '';
    if (/calendar date|YYYY/.test(msg)) return { error: 'That date doesn’t exist. Check the day.' };
    if (/future/.test(msg)) return { error: 'That date is in the future.' };
    return { error: 'Nokaru is for adults, 18 and over.' };
  }
  return { date };
}

export function BirthDateSheet({
  visible,
  initial,
  onDone,
  onCancel,
}: {
  visible: boolean;
  initial: string | null;
  onDone: (date: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const [y0, m0, d0] = initial ? initial.split('-') : ['', '', ''];
  const [month, setMonth] = useState<number | null>(initial ? Number(m0) : null);
  const [day, setDay] = useState(initial ? String(Number(d0)) : '');
  const [year, setYear] = useState(y0);
  const [error, setError] = useState<string | null>(null);

  const done = () => {
    const r = birthDateFrom(month, day, year);
    if ('error' in r) setError(r.error);
    else onDone(r.date);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Close" accessibilityRole="button" onPress={onCancel} />
        <View style={[styles.sheet, { backgroundColor: t.surface, paddingBottom: insets.bottom + 20 }]}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 16 }}>
            {/* Actions sit at the top: the keyboard covers the bottom of a sheet. */}
            <View style={styles.header}>
              <Text
                accessibilityRole="header"
                style={{ flexGrow: 1, fontFamily: fonts.numeral700, fontSize: 26, lineHeight: 30, color: t.text }}
              >
                Birth date
              </Text>
              <View style={styles.actions}>
                <Button variant="plain" title="Cancel" onPress={onCancel} />
                <Button title="Done" onPress={done} />
              </View>
            </View>
            <View style={styles.row}>
              <View style={[styles.field, { backgroundColor: t.surface2, flexBasis: 100 }]}>
                <Text style={[sectionLabel, { color: t.muted }]} importantForAccessibility="no">
                  Day
                </Text>
                <NumberInput
                  accessibilityLabel="Day"
                  keyboardType="number-pad"
                  inputMode="numeric"
                  maxLength={2}
                  value={day}
                  placeholder="DD"
                  onChangeText={(v) => {
                    setDay(v);
                    setError(null);
                  }}
                />
              </View>
              <View style={[styles.field, { backgroundColor: t.surface2, flexBasis: 140 }]}>
                <Text style={[sectionLabel, { color: t.muted }]} importantForAccessibility="no">
                  Year
                </Text>
                <NumberInput
                  accessibilityLabel="Year"
                  keyboardType="number-pad"
                  inputMode="numeric"
                  maxLength={4}
                  value={year}
                  placeholder="YYYY"
                  onChangeText={(v) => {
                    setYear(v);
                    setError(null);
                  }}
                />
              </View>
            </View>
            <FieldError message={error} />
            <Text style={[sectionLabel, { color: t.muted }]}>Month</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="Month" style={styles.months}>
              {MONTHS.map((name, i) => {
                const on = month === i + 1;
                return (
                  <Pressable
                    key={name}
                    accessibilityRole="radio"
                    accessibilityLabel={name}
                    accessibilityState={{ checked: on }}
                    onPress={() => {
                      setMonth(i + 1);
                      setError(null);
                    }}
                    style={[styles.month, { backgroundColor: on ? t.accent : t.surface2 }]}
                  >
                    <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{name.slice(0, 3)}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={[body, { color: t.muted }]}>Used for your age in the calorie formula. Only you can see it.</Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    paddingTop: 24,
    paddingHorizontal: 20,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  months: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  month: {
    flexGrow: 1,
    flexBasis: 70,
    minHeight: 48,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  field: { flexGrow: 1, borderRadius: radii.md, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4, gap: 2 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  actions: { flexDirection: 'row', gap: 8, marginLeft: 'auto' },
});
