/**
 * "Recovery hint" (P11, design §1, §3, §6): the switch on the Health Connect screen. The sleep
 * pattern: turning it on asks Health Connect for resting heart rate and HRV (read only), there and
 * then, never at connect time; either alone is enough. Denied, it stays off with a way to Health
 * Connect's settings and no re-ask loop; access revoked later turns it off and says why. While on,
 * it says where it stands: learning (N of 14 nights), no data yet (after a read that found nothing, or
 * 7 days), or comparing.
 * Not behind a server flag: nothing is stored or sent off the phone.
 */
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { appName } from '@/features/activity/sources';
import { useLocalDate } from '@/features/today/useTodayData';
import { deviceTimeZone } from '@/setup/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { syncNow } from './connect';
import { healthCopy, hfmt } from './copy';
import { openHcSettings, recoveryPermissions, requestRecoveryPermissions } from './hc';
import { learnedNights, MIN_BASELINE_NIGHTS } from './recovery/rules';
import { setRecoveryState, useRecoveryState } from './recovery/store';

const NO_DATA_AFTER_MS = 7 * 86_400_000;

export function RecoveryHintSwitch() {
  const { t } = useTheme();
  const db = useDb();
  const today = useLocalDate(deviceTimeZone());
  const on = useRecoveryState((s) => s.on);
  const nights = useRecoveryState((s) => s.nights);
  const onSince = useRecoveryState((s) => s.onSince);
  const lastReadAt = useRecoveryState((s) => s.lastReadAt);
  const origin = useRecoveryState((s) => s.restingOrigin ?? s.hrvOrigin);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [revoked, setRevoked] = useState(false);

  // Checked when shown and each time the app comes back, never prompting (as for sleep)
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    const check = () =>
      void recoveryPermissions().then((p) => {
        if (!live || p.restingHr || p.hrv) return;
        setRevoked(true);
        setRecoveryState({ on: false, granted: false });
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
      // Off: nothing is read or shown; the nights stay until sign-out or a wipe
      setRecoveryState({ on: false });
      return;
    }
    setBusy(true);
    setDenied(false);
    setRevoked(false);
    try {
      const p = await requestRecoveryPermissions();
      if (!p.restingHr && !p.hrv) {
        setDenied(true);
        return;
      }
      // Turned (back) on: read the whole 35 nights again
      setRecoveryState({ on: true, granted: true, onSince: new Date(now()).toISOString(), lastReadAt: null });
      await syncNow(db);
    } finally {
      setBusy(false);
    }
  };

  const learned = learnedNights(nights, today);
  const sinceMs = onSince ? Date.parse(onSince) : NaN;
  // The first read looks back 35 nights: nothing at all then means no app shares these types (Samsung
  // Health shares neither, Research 2026-12), so say so now rather than "learning" for a week
  const nothingRead = lastReadAt != null && nights.length === 0;
  const status =
    learned === 0
      ? nothingRead || (Number.isFinite(sinceMs) && now() - sinceMs >= NO_DATA_AFTER_MS)
        ? healthCopy['health.recovery.noData']
        : hfmt('health.recovery.learning', { n: 0 })
      : learned < MIN_BASELINE_NIGHTS
        ? hfmt('health.recovery.learning', { n: learned })
        : origin
          ? hfmt('health.recovery.ready', { app: appName(origin) })
          : hfmt('health.recovery.learning', { n: learned });

  return (
    <View testID="health-recovery" style={[styles.card, { backgroundColor: t.surface }]}>
      <Pressable
        testID="health-recovery-switch"
        accessibilityRole="switch"
        accessibilityLabel={healthCopy['health.recovery.title']}
        accessibilityHint={healthCopy['health.recovery.why']}
        accessibilityState={{ checked: on, busy }}
        onPress={() => void toggle()}
        style={styles.row}
      >
        <Icon name="monitor_heart" size={24} color={t.accent} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{healthCopy['health.recovery.title']}</Text>
          <Text style={[caption, { color: t.muted }]}>{healthCopy['health.recovery.why']}</Text>
        </View>
        <Icon name={on ? 'toggle_on' : 'toggle_off'} size={40} color={on ? t.accent : t.muted} />
      </Pressable>
      {on ? (
        <Text testID="health-recovery-status" accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
          {status}
        </Text>
      ) : null}
      {!on && revoked ? (
        <View testID="health-recovery-revoked" style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {healthCopy['health.recovery.revoked']}
          </Text>
          <Button variant="plain" icon="open_in_new" title={healthCopy['health.manage']} onPress={() => void openHcSettings()} />
        </View>
      ) : null}
      {denied ? (
        <View testID="health-recovery-denied" style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {healthCopy['health.recovery.denied']}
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
