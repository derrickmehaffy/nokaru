/**
 * "Sleep from your watch" (P7, design 2026-12-02-sleep-app §1–§2): the switch on the Health Connect
 * screen, shown only when the server keeps sleep nights (`sleepNights`). The weigh-ins pattern:
 * turning it on asks Health Connect for sleep read only, there and then (never at connect time or on
 * launch); denied, it stays off with a way to Health Connect's settings and no re-ask loop; access
 * revoked later turns it off and says why. "Sleep from" pins one app among those seen writing sleep,
 * or leaves the choice to Health Connect; a new pick re-reads 30 nights.
 */
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { appName } from '@/features/activity/sources';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { syncNow } from './connect';
import { healthCopy, hfmt } from './copy';
import { hasSleepPermission, openHcSettings, requestSleepPermission } from './hc';
import { setHealthState, useHealthState } from './healthState';
import { chooseSleepOrigin } from './sleep/readSleep';

export function SleepFromWatch() {
  const announced = useAppConfig((s) => s.sleepNights);
  if (!announced) return null;
  return <SleepSwitch />;
}

function SleepSwitch() {
  const { t } = useTheme();
  const db = useDb();
  const on = useHealthState((s) => s.sleepOn);
  const origin = useHealthState((s) => s.sleepOrigin);
  const origins = useHealthState((s) => s.sleepOrigins);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [denied, setDenied] = useState(false);
  const [revoked, setRevoked] = useState(false);
  // null: Health Connect's choice; then every app seen writing sleep
  const choices: (string | null)[] = [null, ...new Set([...(origin ? [origin] : []), ...origins])];

  // Checked when shown and each time the app comes back, never prompting (the #446 behaviour)
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    const check = () =>
      void hasSleepPermission().then((granted) => {
        if (!live || granted) return;
        setRevoked(true);
        setHealthState({ sleepOn: false });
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

  const pick = (o: string | null) => {
    setPicking(false);
    if (o === origin) return;
    chooseSleepOrigin(o);
    void syncNow(db);
  };

  const toggle = async () => {
    if (busy) return;
    if (on) {
      // Stop reading; nights already here stay
      setHealthState({ sleepOn: false });
      return;
    }
    setBusy(true);
    setDenied(false);
    setRevoked(false);
    try {
      if (!(await requestSleepPermission())) {
        setDenied(true);
        return;
      }
      setHealthState({ sleepOn: true });
      await syncNow(db);
    } finally {
      setBusy(false);
    }
  };

  const label = (o: string | null) => (o ? appName(o) : healthCopy['health.sleep.auto']);

  return (
    <View testID="health-sleep" style={[styles.card, { backgroundColor: t.surface }]}>
      <Pressable
        testID="health-sleep-switch"
        accessibilityRole="switch"
        accessibilityLabel={healthCopy['health.sleep.title']}
        accessibilityHint={healthCopy['health.sleep.why']}
        accessibilityState={{ checked: on, busy }}
        onPress={() => void toggle()}
        style={styles.row}
      >
        <Icon name="bedtime" size={24} color={t.accent} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{healthCopy['health.sleep.title']}</Text>
          <Text style={[caption, { color: t.muted }]}>{healthCopy['health.sleep.why']}</Text>
        </View>
        <Icon name={on ? 'toggle_on' : 'toggle_off'} size={40} color={on ? t.accent : t.muted} />
      </Pressable>
      {on ? (
        <Pressable
          testID="health-sleep-from"
          accessibilityRole="button"
          accessibilityState={{ disabled: choices.length < 2, expanded: picking }}
          disabled={choices.length < 2}
          onPress={() => setPicking((v) => !v)}
          style={styles.from}
        >
          <Text style={[caption, { color: t.muted, flex: 1 }]}>{origin ? hfmt('health.sleep.from', { app: appName(origin) }) : healthCopy['health.sleep.fromAuto']}</Text>
          {choices.length > 1 ? <Icon name={picking ? 'expand_less' : 'expand_more'} size={20} color={t.muted} /> : null}
        </Pressable>
      ) : null}
      {on && picking ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={healthCopy['health.sleep.pick']} style={{ gap: 4 }}>
          {choices.map((o) => (
            <Pressable
              key={o ?? 'auto'}
              testID={`health-sleep-origin-${o ?? 'auto'}`}
              accessibilityRole="radio"
              accessibilityLabel={label(o)}
              accessibilityState={{ checked: o === origin }}
              onPress={() => pick(o)}
              style={[styles.from, { backgroundColor: o === origin ? t.surfaceHi : t.surface2, borderRadius: radii.md, paddingHorizontal: 12 }]}
            >
              <Icon name={o === origin ? 'radio_button_checked' : 'radio_button_unchecked'} size={20} color={o === origin ? t.accent : t.muted} />
              <Text style={[body, { color: t.text }]}>{label(o)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {!on && revoked ? (
        <View testID="health-sleep-revoked" style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {healthCopy['health.sleep.revoked']}
          </Text>
          <Button variant="plain" icon="open_in_new" title={healthCopy['health.manage']} onPress={() => void openHcSettings()} />
        </View>
      ) : null}
      {denied ? (
        <View testID="health-sleep-denied" style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {healthCopy['health.sleep.denied']}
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
