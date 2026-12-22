/**
 * "Save weigh-ins to Health Connect" and "Save water to Health Connect" (#957): a switch each on the
 * Health Connect screen, off by default, with the gym switch's pattern (GymWriteSwitch.tsx). Turning
 * one on asks Health Connect for its write permission only, there and then. Denied, it stays off with
 * a way to Health Connect's settings and no re-ask loop. Access revoked later turns it off and says
 * why. Turning it off stops writing and deletes nothing.
 */
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { healthCopy } from './copy';
import { hasHydrationWritePermission, hasWeightWritePermission, openHcSettings, requestHydrationWritePermission, requestWeightWritePermission } from './hc';
import { waterWrite, weightWrite, type RecordWriteStore } from './recordWrite/store';

type Kind = 'weight' | 'water';

const KINDS: Record<Kind, { store: RecordWriteStore; icon: string; has: () => Promise<boolean>; ask: () => Promise<boolean>; copy: 'health.weightWrite' | 'health.waterWrite' }> = {
  weight: { store: weightWrite, icon: 'monitor_weight', has: hasWeightWritePermission, ask: requestWeightWritePermission, copy: 'health.weightWrite' },
  water: { store: waterWrite, icon: 'water_drop', has: hasHydrationWritePermission, ask: requestHydrationWritePermission, copy: 'health.waterWrite' },
};

export function RecordWriteSwitch({ kind }: { kind: Kind }) {
  const { t } = useTheme();
  const k = KINDS[kind];
  const on = k.store.use((s) => s.on);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const c = (part: 'title' | 'why' | 'off' | 'denied' | 'revoked') => healthCopy[`${k.copy}.${part}`];

  // Checked when shown and each time the app comes back, never prompting
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    const check = () =>
      void k.has().then((held) => {
        if (!live || held) return;
        setRevoked(true);
        k.store.setOn(false);
      });
    check();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') check();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, [on, k]);

  const toggle = async () => {
    if (busy) return;
    if (on) {
      k.store.setOn(false);
      return;
    }
    setBusy(true);
    setDenied(false);
    setRevoked(false);
    try {
      if (!(await k.ask())) {
        setDenied(true);
        return;
      }
      k.store.setOn(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID={`health-${kind}-write`} style={[styles.card, { backgroundColor: t.surface }]}>
      <Pressable
        testID={`health-${kind}-write-switch`}
        accessibilityRole="switch"
        accessibilityLabel={c('title')}
        accessibilityHint={c('why')}
        accessibilityState={{ checked: on, busy }}
        onPress={() => void toggle()}
        style={styles.row}
      >
        <Icon name={k.icon} size={24} color={t.accent} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{c('title')}</Text>
          <Text style={[caption, { color: t.muted }]}>{c('why')}</Text>
        </View>
        <Icon name={on ? 'toggle_on' : 'toggle_off'} size={40} color={on ? t.accent : t.muted} />
      </Pressable>
      {on ? <Text testID={`health-${kind}-write-off-note`} style={[caption, { color: t.muted }]}>{c('off')}</Text> : null}
      {!on && revoked ? (
        <View testID={`health-${kind}-write-revoked`} style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {c('revoked')}
          </Text>
          <Button variant="plain" icon="open_in_new" title={healthCopy['health.manage']} onPress={() => void openHcSettings()} />
        </View>
      ) : null}
      {denied ? (
        <View testID={`health-${kind}-write-denied`} style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {c('denied')}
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
