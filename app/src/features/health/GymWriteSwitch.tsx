/**
 * "Save gym sessions to Health Connect" (docs/contracts/gym.md, #168): the switch on the Health
 * Connect screen, off by default. The recovery hint's pattern: turning it on asks Health Connect
 * for WRITE_EXERCISE only, there and then, never at startup or connect time. Denied, it stays off
 * with a way to Health Connect's settings and no re-ask loop. Access revoked later turns it off and
 * says why. Turning it off stops writing and deletes nothing. Not behind a server flag: the server
 * stores nothing for this.
 */
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { healthCopy } from './copy';
import { setGymWriteOn, useGymWriteState } from './gymWrite/store';
import { hasExerciseWritePermission, openHcSettings, requestExerciseWritePermission } from './hc';

export function GymWriteSwitch() {
  const { t } = useTheme();
  const on = useGymWriteState((s) => s.on);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [revoked, setRevoked] = useState(false);

  // Checked when shown and each time the app comes back, never prompting (as for the recovery hint)
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    const check = () =>
      void hasExerciseWritePermission().then((held) => {
        if (!live || held) return;
        setRevoked(true);
        setGymWriteOn(false);
      });
    check();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') check();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, [on]);

  const toggle = async () => {
    if (busy) return;
    if (on) {
      setGymWriteOn(false);
      return;
    }
    setBusy(true);
    setDenied(false);
    setRevoked(false);
    try {
      if (!(await requestExerciseWritePermission())) {
        setDenied(true);
        return;
      }
      setGymWriteOn(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID="health-gym-write" style={[styles.card, { backgroundColor: t.surface }]}>
      <Pressable
        testID="health-gym-write-switch"
        accessibilityRole="switch"
        accessibilityLabel={healthCopy['health.gymWrite.title']}
        accessibilityHint={healthCopy['health.gymWrite.why']}
        accessibilityState={{ checked: on, busy }}
        onPress={() => void toggle()}
        style={styles.row}
      >
        <Icon name="fitness_center" size={24} color={t.accent} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{healthCopy['health.gymWrite.title']}</Text>
          <Text style={[caption, { color: t.muted }]}>{healthCopy['health.gymWrite.why']}</Text>
        </View>
        <Icon name={on ? 'toggle_on' : 'toggle_off'} size={40} color={on ? t.accent : t.muted} />
      </Pressable>
      {on ? <Text testID="health-gym-write-off-note" style={[caption, { color: t.muted }]}>{healthCopy['health.gymWrite.off']}</Text> : null}
      {!on && revoked ? (
        <View testID="health-gym-write-revoked" style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {healthCopy['health.gymWrite.revoked']}
          </Text>
          <Button variant="plain" icon="open_in_new" title={healthCopy['health.manage']} onPress={() => void openHcSettings()} />
        </View>
      ) : null}
      {denied ? (
        <View testID="health-gym-write-denied" style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {healthCopy['health.gymWrite.denied']}
          </Text>
          <Button variant="plain" icon="open_in_new" title={healthCopy['health.manage']} onPress={() => void openHcSettings()} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
});
