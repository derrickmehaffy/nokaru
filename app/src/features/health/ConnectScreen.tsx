/**
 * Connect Health Connect (mockup Setup3-cover, steps only in this phase): one sentence on what's
 * read, the privacy line, then the system permission sheet. Skip is always there. When Health
 * Connect is missing or needs an update, a calm Play Store hint replaces the Connect button; the
 * rest of the app keeps working without it.
 */
import { Linking, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, headline } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { healthCopy } from './copy';
import type { ConnectionKind } from './connect';

/** Health Connect's Play Store page (the app on Android 13 and older; updates on all). */
export const HC_PLAY_STORE_URL = 'market://details?id=com.google.android.apps.healthdata';

export function ConnectScreen({
  kind,
  busy,
  denied,
  onConnect,
  onSkip,
}: {
  kind: ConnectionKind;
  busy: boolean;
  /** The last request was refused. */
  denied: boolean;
  onConnect: () => void;
  onSkip: () => void;
}) {
  const { t } = useTheme();
  const missing = kind === 'unavailable' || kind === 'needsUpdate';
  return (
    <View style={{ gap: 16 }} testID="health-connect">
      <View style={styles.flow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon name="watch" size={28} color={t.muted} />
        <Icon name="arrow_forward" size={20} color={t.muted} />
        <Icon name="favorite" size={28} filled color={t.accent} />
        <Icon name="arrow_forward" size={20} color={t.muted} />
        <Icon name="speed" size={28} color={t.text} />
      </View>
      <Text accessibilityRole="header" style={[headline, { color: t.text }]}>
        {healthCopy['health.connect.title']}
      </Text>
      <Text style={[body, { color: t.muted }]}>{healthCopy['health.connect.body']}</Text>

      <View style={[styles.card, { backgroundColor: t.surface }]}>
        <View style={styles.read} accessible>
          <Icon name="directions_walk" size={24} color={t.steps} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{healthCopy['health.connect.read.steps']}</Text>
            <Text style={[caption, { color: t.muted }]}>{healthCopy['health.connect.read.steps.why']}</Text>
          </View>
        </View>
        <Text testID="health-connect-counting" style={[caption, { color: t.muted, paddingBottom: 12 }]}>
          {healthCopy['health.connect.read.steps.counting']}
        </Text>
      </View>

      <View style={[styles.note, { backgroundColor: t.surface2 }]}>
        <Icon name="lock" size={20} color={t.muted} />
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={[caption, { color: t.text }]}>{healthCopy['health.connect.privacy']}</Text>
          <Text testID="health-connect-write" style={[caption, { color: t.text }]}>
            {healthCopy['health.connect.write']}
          </Text>
        </View>
      </View>

      {missing ? (
        <View style={[styles.note, { backgroundColor: t.surface2 }]} accessible accessibilityRole="text">
          <Icon name="info" size={20} color={t.text} />
          <Text style={[body, { color: t.text, flex: 1 }]}>
            {kind === 'unavailable' ? healthCopy['health.unavailable'] : healthCopy['health.needsUpdate']}
          </Text>
        </View>
      ) : null}
      {denied && !missing ? (
        <Text accessibilityRole="alert" style={[body, { color: t.text }]}>
          {healthCopy['health.connect.denied']}
        </Text>
      ) : null}

      {missing ? (
        <Button
          variant="secondary"
          icon="open_in_new"
          title={kind === 'unavailable' ? healthCopy['health.unavailable.cta'] : healthCopy['health.needsUpdate.cta']}
          onPress={() => void Linking.openURL(HC_PLAY_STORE_URL).catch(() => undefined)}
        />
      ) : (
        <Button
          icon="favorite"
          title={healthCopy['health.connect.cta']}
          busy={busy}
          disabled={kind === 'checking'}
          onPress={onConnect}
        />
      )}
      <Button variant="plain" title={healthCopy['health.connect.skip']} disabled={busy} onPress={onSkip} />
    </View>
  );
}

const styles = StyleSheet.create({
  flow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 8 },
  card: { borderRadius: radii.lg, paddingHorizontal: 16 },
  read: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64, paddingVertical: 10 },
  note: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: radii.md, alignItems: 'flex-start' },
});
