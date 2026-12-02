/**
 * "Weight from your scale" (backlog P3): the switch on the Health Connect screen. Turning it on asks
 * Health Connect for weight read only, there and then (never at connect time or on launch); denied,
 * it stays off with a way to Health Connect's own settings, and no re-ask loop. The app weigh-ins
 * come from is shown; the picker to change it comes with the next PR.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useDb } from '@/data/DbProvider';
import { appName } from '@/features/activity/sources';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Button } from '@/auth/ui/kit';
import { Icon } from '@/ui/Icon';
import { syncNow } from './connect';
import { healthCopy, hfmt } from './copy';
import { openHcSettings, requestWeightPermission } from './hc';
import { setHealthState, useHealthState } from './healthState';

export function WeightFromScale() {
  const { t } = useTheme();
  const db = useDb();
  const on = useHealthState((s) => s.weightOn);
  const origin = useHealthState((s) => s.weightOrigin);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);

  const toggle = async () => {
    if (busy) return;
    if (on) {
      // Stop reading; weigh-ins already brought in stay
      setHealthState({ weightOn: false });
      return;
    }
    setBusy(true);
    setDenied(false);
    try {
      if (!(await requestWeightPermission())) {
        setDenied(true);
        return;
      }
      setHealthState({ weightOn: true });
      await syncNow(db);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID="health-weight" style={[styles.card, { backgroundColor: t.surface }]}>
      <Pressable
        testID="health-weight-switch"
        accessibilityRole="switch"
        accessibilityLabel={healthCopy['health.weight.title']}
        accessibilityHint={healthCopy['health.weight.why']}
        accessibilityState={{ checked: on, busy }}
        onPress={() => void toggle()}
        style={styles.row}
      >
        <Icon name="monitor_weight" size={24} color={t.accent} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{healthCopy['health.weight.title']}</Text>
          <Text style={[caption, { color: t.muted }]}>{healthCopy['health.weight.why']}</Text>
        </View>
        <Icon name={on ? 'toggle_on' : 'toggle_off'} size={40} color={on ? t.accent : t.muted} />
      </Pressable>
      {on ? (
        <Text testID="health-weight-from" style={[caption, { color: t.muted }]}>
          {origin ? hfmt('health.weight.from', { app: appName(origin) }) : healthCopy['health.weight.fromNone']}
        </Text>
      ) : null}
      {denied ? (
        <View style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {healthCopy['health.weight.denied']}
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
