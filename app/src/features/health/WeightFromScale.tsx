/**
 * "Weight from your scale" (backlog P3): the switch on the Health Connect screen. Turning it on asks
 * Health Connect for weight read only, there and then (never at connect time or on launch); denied,
 * it stays off with a way to Health Connect's own settings, and no re-ask loop. The app weigh-ins
 * come from is shown ("Weight from: <app>", picked automatically at first) and can be changed among
 * the apps seen writing weight; another app's last 30 days are then read, and readings already in are
 * never counted twice.
 */
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { useDb } from '@/data/DbProvider';
import { appName } from '@/features/activity/sources';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Button } from '@/auth/ui/kit';
import { Icon } from '@/ui/Icon';
import { syncNow } from './connect';
import { healthCopy, hfmt } from './copy';
import { hasWeightPermission, openHcSettings, requestWeightPermission } from './hc';
import { setHealthState, useHealthState } from './healthState';
import { chooseWeightOrigin } from './readWeights';

export function WeightFromScale() {
  const { t } = useTheme();
  const db = useDb();
  const on = useHealthState((s) => s.weightOn);
  const origin = useHealthState((s) => s.weightOrigin);
  const origins = useHealthState((s) => s.weightOrigins);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const choices = [...new Set([...(origin ? [origin] : []), ...origins])];
  const pick = (o: string) => {
    setPicking(false);
    if (o === origin) return;
    chooseWeightOrigin(o);
    void syncNow(db);
  };
  const [denied, setDenied] = useState(false);
  // Weight access was revoked in Health Connect since it was turned on (QA 2 on #426; the PM):
  // checked when shown and each time the app comes back, never prompting. Revoked, the switch turns
  // off (weigh-ins already in stay) and says why, with Health Connect's settings.
  const [revoked, setRevoked] = useState(false);
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    const check = () =>
      void hasWeightPermission().then((granted) => {
        if (!live || granted) return;
        setRevoked(true);
        setHealthState({ weightOn: false });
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
      // Stop reading; weigh-ins already brought in stay
      setHealthState({ weightOn: false });
      return;
    }
    setBusy(true);
    setDenied(false);
    setRevoked(false);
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
        <Pressable
          testID="health-weight-from"
          accessibilityRole="button"
          accessibilityState={{ disabled: choices.length < 2, expanded: picking }}
          disabled={choices.length < 2}
          onPress={() => setPicking((v) => !v)}
          style={styles.from}
        >
          <Text style={[caption, { color: t.muted, flex: 1 }]}>
            {origin ? hfmt('health.weight.from', { app: appName(origin) }) : healthCopy['health.weight.fromNone']}
          </Text>
          {choices.length > 1 ? <Icon name={picking ? 'expand_less' : 'expand_more'} size={20} color={t.muted} /> : null}
        </Pressable>
      ) : null}
      {on && picking ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={healthCopy['health.weight.pick']} style={{ gap: 4 }}>
          {choices.map((o) => (
            <Pressable
              key={o}
              testID={`health-weight-origin-${o}`}
              accessibilityRole="radio"
              accessibilityLabel={appName(o)}
              accessibilityState={{ checked: o === origin }}
              onPress={() => pick(o)}
              style={[styles.from, { backgroundColor: o === origin ? t.surfaceHi : t.surface2, borderRadius: radii.md, paddingHorizontal: 12 }]}
            >
              <Icon name={o === origin ? 'radio_button_checked' : 'radio_button_unchecked'} size={20} color={o === origin ? t.accent : t.muted} />
              <Text style={[body, { color: t.text }]}>{appName(o)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {!on && revoked ? (
        <View testID="health-weight-revoked" style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {healthCopy['health.weight.revoked']}
          </Text>
          <Button variant="plain" icon="open_in_new" title={healthCopy['health.manage']} onPress={() => void openHcSettings()} />
        </View>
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
  from: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
});
