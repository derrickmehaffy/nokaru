import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { timeLabel } from '@/features/today/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label, title } from '@/theme/type';
import { relogWater, removeWater, waterOn } from './data';
import { formatAmount, spokenAmount, type WaterUnit } from './units';
import { waterCopy } from './WaterCard';
import { useUnitPrefs } from '@/units/display';

export const waterDayCopy = {
  title: 'Water on {day}',
  empty: 'No water logged on {day}.',
} as const;
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');

/**
 * A past day's drinks (History › day): each with its time and amount, and Remove (with Undo through
 * the screen's toast), like Today's list.
 */
export function WaterDayList({
  db,
  date,
  day,
  tz,
  unit,
  visible,
  onClose,
  onToast,
}: {
  db: Db;
  date: string;
  /** "Wed, Nov 25", for the title. */
  day: string;
  tz: string;
  unit: WaterUnit;
  visible: boolean;
  onClose: () => void;
  onToast: (message: string, onUndo: () => void) => void;
}) {
  const showBoth = useUnitPrefs().showBoth;
  const { t } = useTheme();
  const rows = useLive(() => waterOn(db, date), [db, date], ['water_entries']);
  const remove = (row: (typeof rows)[number]) => {
    onClose();
    removeWater(db, row.clientId)
      .then(() => onToast(waterCopy.removed.replace('{amount}', formatAmount(row.amountMl, unit, showBoth)), () => void relogWater(db, row).catch(() => undefined)))
      .catch((e: unknown) => console.warn('water: could not remove', e));
  };
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable accessibilityLabel={waterCopy.close} style={[StyleSheet.absoluteFill, styles.scrim]} onPress={onClose} />
      <View style={styles.center} pointerEvents="box-none">
        <View testID="water-day-list" style={[styles.dialog, { backgroundColor: t.surfaceHi }]}>
          <Text accessibilityRole="header" style={[title, { color: t.text }]}>
            {fill(waterDayCopy.title, { day })}
          </Text>
          <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 4 }}>
            {rows.length === 0 ? <Text style={[body, { color: t.muted }]}>{fill(waterDayCopy.empty, { day })}</Text> : null}
            {rows.map((r) => (
              <View key={r.clientId} testID={`water-day-entry-${r.clientId}`} style={styles.entry}>
                <Text style={[body, { color: t.text, flex: 1 }]}>
                  {timeLabel(r.loggedAt, tz)} · {formatAmount(r.amountMl, unit, showBoth)}
                </Text>
                <Pressable
                  testID={`water-day-remove-${r.clientId}`}
                  accessibilityRole="button"
                  accessibilityLabel={waterCopy.removeA11y.replace('{amount}', spokenAmount(r.amountMl, unit, showBoth)).replace('{time}', timeLabel(r.loggedAt, tz))}
                  onPress={() => remove(r)}
                  style={styles.remove}
                >
                  <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{waterCopy.remove}</Text>
                </Pressable>
              </View>
            ))}
          </ScrollView>
          <Pressable accessibilityRole="button" onPress={onClose} style={[styles.close, { backgroundColor: t.surface2 }]}>
            <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{waterCopy.close}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: 'rgba(0,0,0,0.6)' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 480, borderRadius: radii.lg, padding: 16, gap: 12 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  remove: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 4, alignSelf: 'flex-start' },
  close: { minHeight: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
