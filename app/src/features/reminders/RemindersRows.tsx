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
import { reminderCopy, rfmt } from './copy';
import { askReminderPermission } from './notify';
import { setReminderPref, timeLabel, TIME_CHOICES, useReminderPrefs, type ReminderKey } from './prefs';

/**
 * The two opt-in reminders (Setup5 and Settings mockups): a switch and a time each. Turning one
 * on asks for the notification permission first; refused, the switch stays off and one line
 * says where to turn notifications on. ReminderSync schedules whatever is on.
 */
export function RemindersRows() {
  const { t } = useTheme();
  const prefs = useReminderPrefs((s) => s.prefs);
  const [denied, setDenied] = useState(false);
  const [picking, setPicking] = useState<ReminderKey | null>(null);
  const profileTz = useProfile((s) => s.profile?.timezone ?? null);
  const otherZone = !!profileTz && profileTz !== deviceTimeZone();

  const toggle = async (key: ReminderKey, on: boolean) => {
    if (!on) {
      setReminderPref(key, { on: false });
      return;
    }
    const ok = await askReminderPermission();
    setDenied(!ok);
    if (ok) setReminderPref(key, { on: true });
  };

  const rows: { key: ReminderKey; title: string; sub: string; row: string }[] = [
    {
      key: 'evening',
      title: reminderCopy['evening.title'],
      sub: reminderCopy['evening.sub'],
      row: rfmt('evening.row', { time: timeLabel(prefs.evening.time) }),
    },
  ];
  if (CHECKIN_UI_ENABLED) {
    rows.push({
      key: 'checkin',
      title: reminderCopy['checkin.title'],
      sub: reminderCopy['checkin.sub'],
      row: rfmt('checkin.row', { time: timeLabel(prefs.checkin.time) }),
    });
  }

  return (
    <View testID="reminders-rows" style={{ gap: 8 }}>
      {rows.map((r) => (
        <View key={r.key} style={{ gap: 4 }}>
          <SwitchRow testID={`reminder-${r.key}`} title={r.title} sub={r.row} on={prefs[r.key].on} onChange={(on) => void toggle(r.key, on)} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={rfmt('time.change', { name: r.title }) + `, now ${timeLabel(prefs[r.key].time)}`}
            onPress={() => setPicking(r.key)}
            style={[styles.time, { backgroundColor: t.surface2 }]}
          >
            <Icon name="schedule" size={18} color={t.muted} />
            <Text style={[label, { color: t.muted, flex: 1 }]}>{reminderCopy['time.label']}</Text>
            <Text style={[label, { color: t.text, fontFamily: fonts.numeral600 }]}>{timeLabel(prefs[r.key].time)}</Text>
          </Pressable>
        </View>
      ))}
      {denied ? (
        <Text accessibilityLiveRegion="polite" style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>
          {reminderCopy.denied}
        </Text>
      ) : null}
      {otherZone ? <Text style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>{reminderCopy.tz}</Text> : null}
      <TimeSheet
        visible={picking != null}
        value={picking ? prefs[picking].time : '20:00'}
        title={picking ? rows.find((r) => r.key === picking)?.title ?? '' : ''}
        onPick={(time) => {
          if (picking) setReminderPref(picking, { time });
          setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

/** A list of times, 5:00 AM to 11:00 PM in 15-minute steps (nothing fires at night). */
/** The 15-minute time picker the reminders use (also Settings › Water's reminder window). */
export function TimeSheet({
  visible,
  value,
  title,
  onPick,
  onClose,
}: {
  visible: boolean;
  value: string;
  title: string;
  onPick: (time: string) => void;
  onClose: () => void;
}) {
  const { t } = useTheme();
  const index = Math.max(0, TIME_CHOICES.indexOf(value));
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]} onPress={onClose} />
      <View testID="reminder-time-sheet" style={[styles.sheet, { backgroundColor: t.surfaceHi }]}>
        <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600, padding: 16 }]}>
          {title}
        </Text>
        <FlatList
          data={TIME_CHOICES}
          keyExtractor={(x) => x}
          initialScrollIndex={Math.max(0, index - 2)}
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
  sheet: { position: 'absolute', left: 24, right: 24, top: '15%', bottom: '15%', borderRadius: radii.lg, overflow: 'hidden' },
  choice: { height: 48, justifyContent: 'center', paddingHorizontal: 20 },
});
