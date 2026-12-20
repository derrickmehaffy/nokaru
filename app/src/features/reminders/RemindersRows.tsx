import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { SwitchRow } from '@/features/gyms/ui';
import { CHECKIN_UI_ENABLED } from '@/features/checkin/flags';
import { useProfile } from '@/state/profile';
import { deviceTimeZone } from '@/setup/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { DAY_NAMES, daysLabel, KIND_NAME, reminderCopy, rfmt, windowName } from './copy';
import { askReminderPermission } from './notify';
import { setQuietHours, setReminderPref, setWindowTime, timeLabel, TIME_CHOICES, useReminderPrefs, WINDOW_KEYS, windowTimes, type PushKind, type WindowKey } from './prefs';
import { isQuiet, windowKinds } from './schedule';

/**
 * The reminders under the reminder budget (#495): a switch for each, all off until turned on; the
 * three windows' times; quiet hours. Turning a reminder on asks for the notification permission
 * first; refused, the switch stays off and one line says where to turn notifications on.
 * ReminderSync plans whatever is on. `setup` shows only the two the setup step offers.
 */
export function RemindersRows({ setup = false }: { setup?: boolean }) {
  const { t } = useTheme();
  const prefs = useReminderPrefs((s) => s.prefs);
  const [denied, setDenied] = useState(false);
  const [picking, setPicking] = useState<{ title: string; value: string; choices: string[]; onPick: (v: string) => void } | null>(null);
  const profileTz = useProfile((s) => s.profile?.timezone ?? null);
  const otherZone = !!profileTz && profileTz !== deviceTimeZone();

  // A window whose time is in quiet hours never fires: say which reminders that silences (QA 2 on #501)
  const silenced = WINDOW_KEYS.filter((w) => isQuiet(prefs.times[w], prefs.quiet))
    .map((w) => {
      const n = windowKinds(prefs, w).map((k) => KIND_NAME[k]);
      return { w, names: n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : (n[0] ?? '') };
    })
    .filter((x) => x.names !== '');

  const toggle = async (key: PushKind, on: boolean) => {
    if (!on) {
      setReminderPref(key, { on: false });
      return;
    }
    const ok = await askReminderPermission();
    setDenied(!ok);
    if (ok) setReminderPref(key, { on: true });
  };

  const windowChips = (value: WindowKey, onPick: (w: WindowKey) => void, testID: string) => (
    <View accessibilityRole="radiogroup" accessibilityLabel={reminderCopy['window.pick']} style={styles.chips}>
      {WINDOW_KEYS.map((w) => (
        <Pressable key={w} testID={`${testID}-${w}`} accessibilityRole="radio" accessibilityState={{ checked: value === w }} onPress={() => onPick(w)} style={[styles.chip, { backgroundColor: value === w ? t.surfaceHi : t.surface2 }]}>
          <Text style={[label, { color: t.text }]}>{windowName(w)}</Text>
        </Pressable>
      ))}
    </View>
  );

  return (
    <View testID="reminders-rows" style={{ gap: 8 }}>
      <SwitchRow testID="reminder-evening" title={reminderCopy['evening.title']} sub={reminderCopy['evening.row']} on={prefs.evening.on} onChange={(on) => void toggle('evening', on)} />
      {CHECKIN_UI_ENABLED ? (
        <View style={{ gap: 4 }}>
          <SwitchRow testID="reminder-checkin" title={reminderCopy['checkin.title']} sub={rfmt('checkin.row', { window: windowName(prefs.checkin.window) })} on={prefs.checkin.on} onChange={(on) => void toggle('checkin', on)} />
          {prefs.checkin.on && !setup ? windowChips(prefs.checkin.window, (w) => setReminderPref('checkin', { window: w }), 'reminder-checkin-window') : null}
        </View>
      ) : null}
      {setup ? null : (
        <>
          <SwitchRow testID="reminder-weighIn" title={reminderCopy['weighIn.title']} sub={reminderCopy['weighIn.row']} on={prefs.weighIn.on} onChange={(on) => void toggle('weighIn', on)} />
          <View style={{ gap: 4 }}>
            <SwitchRow
              testID="reminder-gym"
              title={reminderCopy['gym.title']}
              sub={rfmt('gym.row', { days: daysLabel(prefs.gym.days), window: windowName(prefs.gym.window) })}
              on={prefs.gym.on}
              onChange={(on) => void toggle('gym', on)}
            />
            {prefs.gym.on ? (
              <>
                {windowChips(prefs.gym.window, (w) => setReminderPref('gym', { window: w }), 'reminder-gym-window')}
                <View accessibilityLabel={reminderCopy['days.pick']} style={styles.chips}>
                  {DAY_NAMES.map((name, d) => {
                    const sel = prefs.gym.days.includes(d);
                    return (
                      <Pressable
                        key={name}
                        testID={`reminder-gym-day-${d}`}
                        accessibilityRole="checkbox"
                        accessibilityLabel={name}
                        accessibilityState={{ checked: sel }}
                        onPress={() => setReminderPref('gym', { days: sel ? prefs.gym.days.filter((x) => x !== d) : [...prefs.gym.days, d].sort() })}
                        style={[styles.chip, { backgroundColor: sel ? t.surfaceHi : t.surface2 }]}
                      >
                        <Text style={[label, { color: t.text }]}>{name}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : null}
          </View>
          {/* Water's switch and windows live here, its one place (settings audit 2026-12-17, J); Food › Water shows the state */}
          <View style={{ gap: 4 }}>
            <SwitchRow
              testID="water-reminder"
              title={reminderCopy['water.title']}
              sub={rfmt('water.row', { windows: WINDOW_KEYS.filter((w) => prefs.water.windows.includes(w)).map((w) => timeLabel(prefs.times[w])).join(', ') })}
              on={prefs.water.on}
              onChange={(on) => void toggle('water', on)}
            />
            {prefs.water.on ? (
              <View accessibilityLabel={reminderCopy['water.windows']} style={styles.chips}>
                {WINDOW_KEYS.map((w) => {
                  const sel = prefs.water.windows.includes(w);
                  return (
                    <Pressable
                      key={w}
                      testID={`water-reminder-${w}`}
                      accessibilityRole="checkbox"
                      accessibilityLabel={windowName(w)}
                      accessibilityState={{ checked: sel }}
                      onPress={() => setReminderPref('water', { windows: sel ? prefs.water.windows.filter((x) => x !== w) : WINDOW_KEYS.filter((x) => x === w || prefs.water.windows.includes(x)) })}
                      style={[styles.chip, { backgroundColor: sel ? t.surfaceHi : t.surface2 }]}
                    >
                      <Text style={[label, { color: t.text }]}>{windowName(w)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>
          {/* The waist and photo check-in cards never notify: Settings › Check-in & progress (settings audit 2026-12-17, I) */}
        </>
      )}
      {denied ? (
        <Text accessibilityLiveRegion="polite" style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>
          {reminderCopy.denied}
        </Text>
      ) : null}

      <Text accessibilityRole="header" style={[label, { color: t.muted, paddingHorizontal: 4, paddingTop: 8 }]}>
        {reminderCopy['windows.title']}
      </Text>
      {WINDOW_KEYS.map((w) => (
        <TimeRow
          key={w}
          testID={`reminder-window-${w}`}
          quiet={isQuiet(prefs.times[w], prefs.quiet)}
          name={windowName(w)}
          a11y={rfmt('window.change', { window: windowName(w).toLowerCase(), time: timeLabel(prefs.times[w]) })}
          value={prefs.times[w]}
          onPress={() => setPicking({ title: windowName(w), value: prefs.times[w], choices: windowTimes(w), onPick: (v) => setWindowTime(w, v) })}
        />
      ))}
      {setup ? null : (
        <>
          <TimeRow testID="reminder-quiet-from" name={reminderCopy['quiet.from']} a11y={`${reminderCopy['quiet.from']}, now ${timeLabel(prefs.quiet.from)}`} value={prefs.quiet.from} onPress={() => setPicking({ title: reminderCopy['quiet.from'], value: prefs.quiet.from, choices: TIME_CHOICES, onPick: (v) => setQuietHours({ from: v }) })} />
          <TimeRow testID="reminder-quiet-to" name={reminderCopy['quiet.to']} a11y={`${reminderCopy['quiet.to']}, now ${timeLabel(prefs.quiet.to)}`} value={prefs.quiet.to} onPress={() => setPicking({ title: reminderCopy['quiet.to'], value: prefs.quiet.to, choices: TIME_CHOICES, onPick: (v) => setQuietHours({ to: v }) })} />
        </>
      )}
      {silenced.map(({ w, names }) => (
        <Text key={w} testID={`reminder-quiet-affected-${w}`} accessibilityLiveRegion="polite" style={[caption, { color: t.text, paddingHorizontal: 4 }]}>
          {rfmt('quiet.affected', { window: windowName(w).toLowerCase(), names })}
        </Text>
      ))}
      <Text style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>{reminderCopy['budget.note']}</Text>
      {otherZone ? <Text style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>{reminderCopy.tz}</Text> : null}
      <TimeSheet
        visible={picking != null}
        value={picking?.value ?? '20:00'}
        title={picking?.title ?? ''}
        choices={picking?.choices}
        onPick={(time) => {
          picking?.onPick(time);
          setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

function TimeRow({ testID, name, a11y, value, onPress, quiet = false }: { testID: string; name: string; a11y: string; value: string; onPress: () => void; quiet?: boolean }) {
  const { t } = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={quiet ? `${a11y}. ${reminderCopy['quiet.window']}` : a11y} onPress={onPress} style={[styles.time, { backgroundColor: t.surface2 }]}>
      <Icon name={quiet ? 'notifications_paused' : 'schedule'} size={18} color={t.muted} />
      <View style={{ flex: 1 }}>
        <Text style={[label, { color: t.muted }]}>{name}</Text>
        {quiet ? (
          <Text testID={`${testID}-quiet`} style={[caption, { color: t.text }]}>
            {reminderCopy['quiet.window']}
          </Text>
        ) : null}
      </View>
      <Text style={[label, { color: t.text, fontFamily: fonts.numeral600 }]}>{timeLabel(value)}</Text>
    </Pressable>
  );
}

/** The 15-minute time picker the reminders use (a window's own times, or any time of day). */
export function TimeSheet({
  visible,
  value,
  title,
  choices = TIME_CHOICES,
  onPick,
  onClose,
}: {
  visible: boolean;
  value: string;
  title: string;
  choices?: string[];
  onPick: (time: string) => void;
  onClose: () => void;
}) {
  const { t } = useTheme();
  const index = Math.max(0, choices.indexOf(value));
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]} onPress={onClose} />
      <View testID="reminder-time-sheet" style={[styles.sheet, { backgroundColor: t.surfaceHi }]}>
        <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600, padding: 16 }]}>
          {title}
        </Text>
        <FlatList
          data={choices}
          keyExtractor={(x) => x}
          initialScrollIndex={Math.max(0, Math.min(index - 2, choices.length - 1))}
          getItemLayout={(_, i) => ({ length: 48, offset: 48 * i, index: i })}
          renderItem={({ item }) => {
            const on = item === value;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityLabel={timeLabel(item)}
                accessibilityState={{ checked: on }}
                onPress={() => onPick(item)}
                style={[styles.choice, on && { backgroundColor: t.surface2 }]}
              >
                <Text style={[body, { color: on ? t.accent : t.text, fontFamily: on ? fonts.body600 : fonts.body400 }]}>
                  {timeLabel(item)}
                </Text>
              </Pressable>
            );
          }}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  time: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, borderRadius: radii.md, paddingHorizontal: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 4 },
  chip: { minHeight: 48, minWidth: 48, borderRadius: radii.md, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center' },
  sheet: { position: 'absolute', left: 24, right: 24, top: '15%', bottom: '15%', borderRadius: radii.lg, overflow: 'hidden' },
  choice: { height: 48, justifyContent: 'center', paddingHorizontal: 20 },
});
