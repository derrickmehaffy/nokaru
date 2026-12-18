/**
 * "Is this you?" (P3 PR 2): Health Connect weigh-ins far from the trend (more than 3 kg or 5%,
 * whichever is smaller) are held on this phone until the user answers. Yes saves it like any import;
 * No drops it for good (that record is never imported or asked about again). Nothing renders when
 * nothing is held. The held readings live in device kv only (healthState), never synced or logged.
 */
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { healthCopy, hfmt } from './copy';
import { useHealthState } from './healthState';
import { confirmHeldWeighIn, rejectHeldWeighIn } from './readWeights';
import { useUnitPrefs } from '@/units/display';
import { weightText } from '@/units/weight';

const timeOf = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function HeldWeighIns() {
  const { t } = useTheme();
  const db = useDb();
  const held = useHealthState((s) => s.weightPending);
  const units = useProfile((p) => p.profile?.units) ?? 'imperial';
  const showBoth = useUnitPrefs().showBoth;
  if (held.length === 0) return null;
  // Newest first
  const list = [...held].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  return (
    <View testID="held-weigh-ins" style={[styles.card, { backgroundColor: t.surfaceHi }]}>
      <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
        {healthCopy['health.weight.isYou']}
      </Text>
      <Text style={[caption, { color: t.muted }]}>{healthCopy['health.weight.isYouBody']}</Text>
      {list.map((p) => (
        <View key={p.id} testID="held-weigh-in" style={{ gap: 8 }}>
          <Text style={[body, { color: t.text }]}>{hfmt('health.weight.isYouRow', { weight: weightText(p.kg, { units, showBoth }), time: timeOf(p.time) })}</Text>
          <View style={styles.buttons}>
            <View style={{ flex: 1 }}>
              <Button variant="secondary" title={healthCopy['health.weight.no']} onPress={() => rejectHeldWeighIn(p.id)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button title={healthCopy['health.weight.yes']} onPress={() => void confirmHeldWeighIn(db, p.id, deviceTimeZone())} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 12 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
