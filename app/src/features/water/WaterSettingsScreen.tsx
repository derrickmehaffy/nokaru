import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { SwitchRow } from '@/features/gyms/ui';
import { reminderCopy, rfmt } from '@/features/reminders/copy';
import { askReminderPermission } from '@/features/reminders/notify';
import { setWaterReminderPref, timeLabel, useReminderPrefs } from '@/features/reminders/prefs';
import { TimeSheet } from '@/features/reminders/RemindersRows';
import { Section, SettingsScreen } from '@/features/settings/ui';
import { useDb } from '@/data/DbProvider';
import { flushProfileNow } from '@/features/checkin/profileSync';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import {
  addContainer,
  editContainer,
  MAX_CONTAINERS,
  MAX_GOAL_ML,
  MAX_NAME,
  MIN_GOAL_ML,
  moveContainer,
  QUICK_ADD_COUNT,
  removeContainer,
  setGoal,
  useWaterSettings,
  type Container,
  type ContainerError,
} from './settings';
import { amountNumber, formatAmount, fromMl, spokenAmount, unitFor, type WaterUnit } from './units';

export const waterSettingsCopy = {
  title: 'Water',
  goal: 'Daily goal',
  goalLabel: 'Goal ({unit} a day)',
  goalNote: 'A starting point: change it to whatever suits you.',
  // Research #522 W1 (PM): the goal stays 64 oz; say what it is, plainly (health copy #491)
  goalInfo: 'A habit goal for drinks. Food adds water too, and you need more in heat or after exercise. Thirst is a good guide.',
  goalSaved: 'Goal saved',
  // The profile's bounds (500–6,000 ml), in the user's unit
  goalBad: 'Enter {min} to {max} {unit}.',
  save: 'Save',
  containers: 'My containers',
  containersNote: 'The first {n} are the buttons on Today, in this order. Long-press one there to add half.',
  add: 'Add a container',
  name: 'Name',
  amount: 'Size ({unit})',
  full: 'Up to {n} containers.',
  errName: 'Give it a name.',
  errAmount: 'Enter a size above 0 (up to 5,000 ml).',
  edit: 'Edit {name}',
  up: 'Move {name} up',
  down: 'Move {name} down',
  delete: 'Delete',
  cancel: 'Cancel',
  local: 'Kept on this phone.',
} as const;
const sfmt = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
const ERR: Record<ContainerError, string> = {
  name: waterSettingsCopy.errName,
  amount: waterSettingsCopy.errAmount,
  full: sfmt(waterSettingsCopy.full, { n: MAX_CONTAINERS }),
};
const parse = (text: string) => Number(text.replace(',', '.'));

/** The goal's bounds in `unit`, whole numbers inside 500–6,000 ml: "17 to 202 oz", "500 to 6,000 ml". */
export function goalBounds(unit: WaterUnit): { min: string; max: string; unit: WaterUnit } {
  const min = Math.ceil(fromMl(MIN_GOAL_ML, unit));
  const max = Math.floor(fromMl(MAX_GOAL_ML, unit));
  return { min: min.toLocaleString('en-US'), max: max.toLocaleString('en-US'), unit };
}

/** Settings › Water: the daily goal (on the profile too, so it follows the owner) and "My containers" (device settings, settings.ts). */
export function WaterSettingsScreen() {
  const { t } = useTheme();
  const unit = unitFor(useProfile((s) => s.profile?.units));
  const s = useWaterSettings(unit);
  const [goalText, setGoalText] = useState(amountNumber(s.goalMl, unit).replace(/,/g, ''));
  const [goalNote, setGoalNote] = useState<string | null>(null);
  const db = useDb();
  const online = useNetwork((n) => n.online !== false);
  // Saved on the device and queued on the profile; sent at once when online, as Targets does (QA 2 on #296)
  const saveGoal = (amount: number) => {
    if (!setGoal(unit, amount)) {
      setGoalNote(sfmt(waterSettingsCopy.goalBad, goalBounds(unit)));
      return;
    }
    setGoalNote(waterSettingsCopy.goalSaved);
    if (online && useProfile.getState().profile) {
      flushProfileNow(db).catch((e: unknown) => console.warn('water: could not send the goal now; sync will', e));
    }
  };
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  return (
    <SettingsScreen title={waterSettingsCopy.title} keyboard>
      <Section title={waterSettingsCopy.goal}>
        <View style={styles.pad}>
          <Text style={[label, { color: t.muted }]}>{sfmt(waterSettingsCopy.goalLabel, { unit })}</Text>
          <View style={styles.inline}>
            <TextInput
              testID="water-goal-input"
              accessibilityLabel={sfmt(waterSettingsCopy.goalLabel, { unit })}
              value={goalText}
              onChangeText={(v) => {
                setGoalText(v.replace(/[^0-9.,]/g, '').slice(0, 7));
                setGoalNote(null);
              }}
              keyboardType="decimal-pad"
              style={[body, styles.input, { flex: 1, color: t.text, borderColor: t.inputBorder }]}
            />
            <SmallButton
              testID="water-goal-save"
              text={waterSettingsCopy.save}
              onPress={() => saveGoal(parse(goalText))}
            />
          </View>
          <Text testID="water-goal-note" accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
            {goalNote ?? waterSettingsCopy.goalNote}
          </Text>
          <Text testID="water-goal-info" style={[caption, { color: t.muted }]}>
            {waterSettingsCopy.goalInfo}
          </Text>
        </View>
      </Section>

      <WaterReminderSection />

      <Section title={waterSettingsCopy.containers}>
        <View style={styles.pad}>
          <Text style={[caption, { color: t.muted }]}>{sfmt(waterSettingsCopy.containersNote, { n: QUICK_ADD_COUNT })}</Text>
          {s.containers.map((c, i) =>
            editing === c.id ? (
              <ContainerForm
                key={c.id}
                unit={unit}
                initial={c}
                onSave={(name, amount) => {
                  const err = editContainer(unit, c.id, name, amount);
                  if (!err) setEditing(null);
                  return err;
                }}
                onDelete={() => {
                  removeContainer(unit, c.id);
                  setEditing(null);
                }}
                onCancel={() => setEditing(null)}
              />
            ) : (
              <View key={c.id} testID={`water-container-${i}`} style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${sfmt(waterSettingsCopy.edit, { name: c.name })}, ${spokenAmount(c.ml, unit)}`}
                  onPress={() => setEditing(c.id)}
                  style={{ flex: 1, minHeight: 48, justifyContent: 'center' }}
                >
                  <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{c.name}</Text>
                  <Text style={[caption, { color: t.muted }]}>{formatAmount(c.ml, unit)}</Text>
                </Pressable>
                <IconButton icon="arrow_upward" label={sfmt(waterSettingsCopy.up, { name: c.name })} disabled={i === 0} onPress={() => moveContainer(unit, c.id, -1)} />
                <IconButton
                  icon="arrow_downward"
                  label={sfmt(waterSettingsCopy.down, { name: c.name })}
                  disabled={i === s.containers.length - 1}
                  onPress={() => moveContainer(unit, c.id, 1)}
                />
              </View>
            ),
          )}
          {adding ? (
            <ContainerForm
              unit={unit}
              onSave={(name, amount) => {
                const err = addContainer(unit, name, amount);
                if (!err) setAdding(false);
                return err;
              }}
              onCancel={() => setAdding(false)}
            />
          ) : s.containers.length < MAX_CONTAINERS ? (
            <SmallButton testID="water-container-add" text={`+ ${waterSettingsCopy.add}`} onPress={() => setAdding(true)} />
          ) : (
            <Text style={[caption, { color: t.muted }]}>{sfmt(waterSettingsCopy.full, { n: MAX_CONTAINERS })}</Text>
          )}
          <Text style={[caption, { color: t.muted }]}>{waterSettingsCopy.local}</Text>
        </View>
      </Section>
    </SettingsScreen>
  );
}

/**
 * The water reminder (off by default): every 2 h within his window, skipped right after a drink.
 * Turning it on asks for the notification permission (the reminders' own ask); ReminderSync
 * schedules it locally. The notification says only "Time for some water?".
 */
function WaterReminderSection() {
  const { t } = useTheme();
  const water = useReminderPrefs((s) => s.prefs.water);
  const [denied, setDenied] = useState(false);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  // A window that would end before it starts is refused: say so instead of doing nothing (QA 2)
  const [backwards, setBackwards] = useState(false);
  const toggle = async (on: boolean) => {
    if (!on) {
      setWaterReminderPref({ on: false });
      return;
    }
    const ok = await askReminderPermission();
    setDenied(!ok);
    if (ok) setWaterReminderPref({ on: true });
  };
  return (
    <Section title={reminderCopy['water.title']}>
      <View style={styles.pad}>
        <SwitchRow
          testID="water-reminder"
          title={reminderCopy['water.title']}
          sub={rfmt('water.row', { from: timeLabel(water.from), to: timeLabel(water.to) })}
          on={water.on}
          onChange={(on) => void toggle(on)}
        />
        {denied ? (
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {reminderCopy.denied}
          </Text>
        ) : null}
        {water.on ? (
          <View style={styles.inline}>
            <SmallButton testID="water-reminder-from" text={`${reminderCopy['water.from']} ${timeLabel(water.from)}`} onPress={() => setPicking('from')} />
            <SmallButton testID="water-reminder-to" text={`${reminderCopy['water.to']} ${timeLabel(water.to)}`} onPress={() => setPicking('to')} />
          </View>
        ) : null}
        {backwards && water.on ? (
          <Text testID="water-reminder-backwards" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {reminderCopy['water.backwards']}
          </Text>
        ) : null}
        <Text style={[caption, { color: t.muted }]}>{reminderCopy.tz}</Text>
      </View>
      <TimeSheet
        visible={picking !== null}
        value={picking === 'to' ? water.to : water.from}
        title={picking === 'to' ? reminderCopy['water.to'] : reminderCopy['water.from']}
        onPick={(time) => {
          if (picking) {
            const next = { ...water, [picking]: time };
            const bad = next.from >= next.to;
            setBackwards(bad);
            if (!bad) setWaterReminderPref({ [picking]: time });
          }
          setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
    </Section>
  );
}

function ContainerForm({
  unit,
  initial,
  onSave,
  onDelete,
  onCancel,
}: {
  unit: WaterUnit;
  initial?: Container;
  onSave: (name: string, amount: number) => ContainerError | null;
  onDelete?: () => void;
  onCancel: () => void;
}) {
  const { t } = useTheme();
  const [name, setName] = useState(initial?.name ?? '');
  const [amount, setAmount] = useState(initial ? amountNumber(initial.ml, unit).replace(/,/g, '') : '');
  const [err, setErr] = useState<ContainerError | null>(null);
  return (
    <View testID="water-container-form" style={[styles.form, { borderColor: t.border }]}>
      <TextInput
        testID="water-container-name"
        accessibilityLabel={waterSettingsCopy.name}
        placeholder={waterSettingsCopy.name}
        placeholderTextColor={t.muted}
        value={name}
        maxLength={MAX_NAME}
        onChangeText={setName}
        style={[body, styles.input, { color: t.text, borderColor: t.inputBorder }]}
      />
      <TextInput
        testID="water-container-amount"
        accessibilityLabel={sfmt(waterSettingsCopy.amount, { unit })}
        placeholder={sfmt(waterSettingsCopy.amount, { unit })}
        placeholderTextColor={t.muted}
        value={amount}
        onChangeText={(v) => setAmount(v.replace(/[^0-9.,]/g, '').slice(0, 7))}
        keyboardType="decimal-pad"
        style={[body, styles.input, { color: t.text, borderColor: t.inputBorder }]}
      />
      {err ? (
        <Text testID="water-container-error" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
          {ERR[err]}
        </Text>
      ) : null}
      <View style={styles.inline}>
        <SmallButton testID="water-container-save" text={waterSettingsCopy.save} onPress={() => setErr(onSave(name, parse(amount)))} />
        <SmallButton text={waterSettingsCopy.cancel} onPress={onCancel} />
        {onDelete ? <SmallButton testID="water-container-delete" text={waterSettingsCopy.delete} onPress={onDelete} /> : null}
      </View>
    </View>
  );
}

function SmallButton({ text, onPress, testID }: { text: string; onPress: () => void; testID?: string }) {
  const { t } = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={[styles.small, { backgroundColor: t.surface2 }]}>
      <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{text}</Text>
    </Pressable>
  );
}

function IconButton({ icon, label: a11y, onPress, disabled }: { icon: string; label: string; onPress: () => void; disabled?: boolean }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.icon, { opacity: disabled ? 0.35 : 1 }]}
    >
      <Icon name={icon} size={22} color={t.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pad: { padding: 14, gap: 10 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  form: { gap: 8, borderWidth: 1, borderRadius: radii.md, padding: 10 },
  small: { minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full, justifyContent: 'center' },
  icon: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
