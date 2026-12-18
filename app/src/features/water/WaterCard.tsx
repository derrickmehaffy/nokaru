import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import type { Db } from '@/data/db';
import { now } from '@/data/clock';
import { useLive } from '@/data/live';
import { timeLabel } from '@/features/today/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { logWater, relogWater, removeWater, totalMl, WaterDayFullError, waterOn } from './data';
import { halfOf, QUICK_ADD_COUNT, useWaterSettings, type Container } from './settings';
import { formatAmount, spokenAmount, systemFigure, systemUnit, toMl, type WaterUnit } from './units';
import { useUnitPrefs } from '@/units/display';

export const waterCopy = {
  title: 'Water',
  of: '{done} / {goal} {unit}',
  a11y: 'Water today: {done} of {goal}',
  add: '+ {name}',
  addA11y: 'Add {name}, {amount}',
  addHint: 'Long press to add half',
  other: 'Other…',
  otherTitle: 'Add water',
  otherLabel: 'Amount ({unit})',
  otherAdd: 'Add',
  cancel: 'Cancel',
  logged: '{amount} of water logged',
  loggedHalf: 'Half a {name} logged ({amount})',
  removed: '{amount} of water removed',
  full: "That's the most one day can hold (100 drinks).",
  listTitle: "Today's water",
  listEmpty: 'Nothing logged yet today.',
  remove: 'Remove',
  removeA11y: 'Remove {amount} at {time}',
  settings: 'Goal and containers',
  close: 'Close',
} as const;
const wfmt = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));

/**
 * Today's water (owner request): progress against the goal, and one-tap adds from "My containers"
 * (the first QUICK_ADD_COUNT, in his order; a long press adds half), plus "Other…". Every add and
 * remove offers Undo through Today's toast. Tapping the total lists the day's drinks to remove one.
 * On the phone only until the server has water entries (the outbox keeps them).
 */
export function WaterCard({
  db,
  date,
  tz,
  unit,
  onToast,
}: {
  db: Db;
  date: string;
  tz: string;
  unit: WaterUnit;
  /** Today's undo toast: its message and what Undo does. */
  /** onUndo null: a notice with nothing to undo (the toast shows no Undo). */
  onToast: (message: string, onUndo: (() => void) | null) => void;
}) {
  const showBoth = useUnitPrefs().showBoth;
  const { t } = useTheme();
  const router = useRouter();
  const settings = useWaterSettings(unit);
  const rows = useLive(() => waterOn(db, date), [db, date], ['water_entries']);
  const [other, setOther] = useState(false);
  const [list, setList] = useState(false);
  const done = totalMl(rows);
  const pct = Math.min(1, done / settings.goalMl);
  const quick = settings.containers.slice(0, QUICK_ADD_COUNT);

  const add = (ml: number, message: string) => {
    logWater(db, { ml, tz, at: now() })
      .then((id) => onToast(message, () => void removeWater(db, id).catch(() => undefined)))
      .catch((e: unknown) => {
        if (e instanceof WaterDayFullError) onToast(waterCopy.full, null);
        else console.warn('water: could not log', e);
      });
  };
  const remove = (row: (typeof rows)[number]) => {
    setList(false);
    removeWater(db, row.clientId)
      .then(() => onToast(wfmt(waterCopy.removed, { amount: formatAmount(row.amountMl, unit, showBoth) }), () => void relogWater(db, row).catch(() => undefined)))
      .catch((e: unknown) => console.warn('water: could not remove', e));
  };

  return (
    <View testID="water-card" style={[styles.card, { backgroundColor: t.surface }]}>
      <Pressable
        testID="water-total"
        accessibilityRole="button"
        accessibilityLabel={wfmt(waterCopy.a11y, { done: spokenAmount(done, unit, showBoth), goal: spokenAmount(settings.goalMl, unit, showBoth) })}
        accessibilityHint={waterCopy.listTitle}
        onPress={() => setList(true)}
        style={styles.head}
      >
        <Icon name="water_drop" size={20} color={t.steps} />
        {/* The title never shrinks: at large text the amount moves to its own line instead of breaking
            "Water" mid-word (UX deep dive #6) */}
        <Text style={[label, { color: t.text, fontFamily: fonts.body600, flexGrow: 1, flexShrink: 0 }]}>{waterCopy.title}</Text>
        <Text style={[label, { color: t.text, fontFamily: fonts.numeral600 }]}>
          {wfmt(waterCopy.of, { done: systemFigure(done, unit), goal: systemFigure(settings.goalMl, unit), unit: systemUnit(unit) })}
        </Text>
        <Icon name="chevron_right" size={18} color={t.muted} />
      </Pressable>
      <View style={[styles.track, { backgroundColor: t.track }]}>
        <View testID="water-bar" style={{ width: `${Math.round(pct * 100)}%`, height: '100%', borderRadius: radii.full, backgroundColor: t.steps }} />
      </View>
      {/* Wraps onto more lines rather than cutting an amount short (cover screen, large text) */}
      <View style={styles.buttons}>
        {quick.map((c: Container) => (
          <Pressable
            key={c.id}
            testID={`water-add-${c.id}`}
            accessibilityRole="button"
            accessibilityLabel={wfmt(waterCopy.addA11y, { name: c.name, amount: spokenAmount(c.ml, unit, showBoth) })}
            accessibilityHint={waterCopy.addHint}
            onPress={() => add(c.ml, wfmt(waterCopy.logged, { amount: formatAmount(c.ml, unit, showBoth) }))}
            onLongPress={() => add(halfOf(c.ml), wfmt(waterCopy.loggedHalf, { name: c.name, amount: formatAmount(halfOf(c.ml), unit, showBoth) }))}
            style={({ pressed }) => [styles.button, { backgroundColor: t.surface2, opacity: pressed ? 0.8 : 1 }]}
          >
            <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{wfmt(waterCopy.add, { name: c.name })}</Text>
            <Text style={[caption, { color: t.muted }]}>{formatAmount(c.ml, unit, showBoth)}</Text>
          </Pressable>
        ))}
        <Pressable
          testID="water-other"
          accessibilityRole="button"
          accessibilityLabel={waterCopy.otherTitle}
          onPress={() => setOther(true)}
          style={({ pressed }) => [styles.button, { backgroundColor: t.surface2, opacity: pressed ? 0.8 : 1 }]}
        >
          <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{waterCopy.other}</Text>
        </Pressable>
      </View>

      <OtherSheet
        // A fresh field each time it opens
        key={other ? 'open' : 'closed'}
        visible={other}
        unit={unit}
        onClose={() => setOther(false)}
        onAdd={(ml) => {
          setOther(false);
          add(ml, wfmt(waterCopy.logged, { amount: formatAmount(ml, unit, showBoth) }));
        }}
      />

      <Modal visible={list} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => setList(false)}>
        <Pressable accessibilityLabel={waterCopy.close} style={[StyleSheet.absoluteFill, styles.scrim]} onPress={() => setList(false)} />
        <View style={styles.center} pointerEvents="box-none">
          <View testID="water-list" style={[styles.dialog, { backgroundColor: t.surfaceHi }]}>
            <Text accessibilityRole="header" style={[title, { color: t.text }]}>
              {waterCopy.listTitle}
            </Text>
            <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 4 }}>
              {rows.length === 0 ? <Text style={[body, { color: t.muted }]}>{waterCopy.listEmpty}</Text> : null}
              {rows.map((r) => (
                <View key={r.clientId} testID={`water-entry-${r.clientId}`} style={styles.entry}>
                  <Text style={[body, { color: t.text, flex: 1 }]}>
                    {timeLabel(r.loggedAt, tz)} · {formatAmount(r.amountMl, unit, showBoth)}
                  </Text>
                  <Pressable
                    testID={`water-remove-${r.clientId}`}
                    accessibilityRole="button"
                    accessibilityLabel={wfmt(waterCopy.removeA11y, { amount: spokenAmount(r.amountMl, unit, showBoth), time: timeLabel(r.loggedAt, tz) })}
                    onPress={() => remove(r)}
                    style={styles.remove}
                  >
                    <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{waterCopy.remove}</Text>
                  </Pressable>
                </View>
              ))}
            </ScrollView>
            <Pressable
              testID="water-settings"
              accessibilityRole="link"
              onPress={() => {
                setList(false);
                router.push('/settings/water' as Href);
              }}
              style={styles.remove}
            >
              <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{waterCopy.settings}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setList(false)} style={[styles.close, { backgroundColor: t.surface2 }]}>
              <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{waterCopy.close}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/** "Other…": an amount in the user's unit. */
function OtherSheet({ visible, unit, onClose, onAdd }: { visible: boolean; unit: WaterUnit; onClose: () => void; onAdd: (ml: number) => void }) {
  const { t } = useTheme();
  const [text, setText] = useState('');
  const n = Number(text.replace(',', '.'));
  const ml = Number.isFinite(n) && n > 0 ? toMl(n, unit) : 0;
  const ok = ml > 0 && ml <= 5000;
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable accessibilityLabel={waterCopy.cancel} style={[StyleSheet.absoluteFill, styles.scrim]} onPress={onClose} />
      <View style={styles.center} pointerEvents="box-none">
        <View testID="water-other-sheet" style={[styles.dialog, { backgroundColor: t.surfaceHi }]}>
          <Text accessibilityRole="header" style={[title, { color: t.text }]}>
            {waterCopy.otherTitle}
          </Text>
          <Text style={[label, { color: t.muted }]}>{wfmt(waterCopy.otherLabel, { unit })}</Text>
          <TextInput
            testID="water-other-input"
            accessibilityLabel={wfmt(waterCopy.otherLabel, { unit })}
            value={text}
            onChangeText={(v) => setText(v.replace(/[^0-9.,]/g, '').slice(0, 7))}
            keyboardType="decimal-pad"
            autoFocus
            style={[body, styles.input, { color: t.text, borderColor: t.inputBorder }]}
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable accessibilityRole="button" onPress={onClose} style={[styles.close, { flex: 1, backgroundColor: t.surface2 }]}>
              <Text style={[body, { color: t.text }]}>{waterCopy.cancel}</Text>
            </Pressable>
            <Pressable
              testID="water-other-add"
              accessibilityRole="button"
              accessibilityState={{ disabled: !ok }}
              disabled={!ok}
              onPress={() => onAdd(ml)}
              style={[styles.close, { flex: 1, backgroundColor: ok ? t.accent : t.surface2 }]}
            >
              <Text style={[body, { color: ok ? t.onAccent : t.muted, fontFamily: fonts.body600 }]}>{waterCopy.otherAdd}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // The same card as Today's meal composer (LogBox: padding 16, gap 8), so the cards line up
  card: { borderRadius: radii.lg, padding: 16, gap: 8 },
  // alignContent: a wrapping row otherwise puts its line at the top of the 48 dp, leaving an
  // empty band above the bar (QA 2's UX audit, cover)
  head: { flexDirection: 'row', alignItems: 'center', alignContent: 'center', gap: 8, minHeight: 48, flexWrap: 'wrap' },
  track: { height: 8, borderRadius: radii.full, overflow: 'hidden' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 6, borderRadius: radii.md, justifyContent: 'center', alignItems: 'flex-start', flexGrow: 1 },
  scrim: { backgroundColor: 'rgba(0,0,0,0.6)' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 480, borderRadius: radii.lg, padding: 16, gap: 12 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  remove: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 4, alignSelf: 'flex-start' },
  close: { minHeight: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12 },
});
