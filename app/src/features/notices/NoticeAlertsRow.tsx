import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { Section } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { caption, fonts, label, body } from '@/theme/type';
import { noticeAlertsAvailable, setNoticeAlerts, useNoticeAlerts } from './alerts';
import { noticesCopy } from './copy';

/**
 * Settings › About › Notices: the opt-in for important-notice notifications (off by default).
 * Turning it on asks for notification permission; when that's denied it stays off and says how
 * to allow it in Android settings.
 */
export function NoticeAlertsRow() {
  const { t } = useTheme();
  const on = useNoticeAlerts((s) => s.on);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  // A build without the background-task modules (e.g. an older dev client): off, and says why
  const available = noticeAlertsAvailable();
  const off = busy || !available;

  const toggle = async () => {
    setBusy(true);
    try {
      const result = await setNoticeAlerts(!on);
      setDenied(result === 'denied');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <Section>
        <Pressable
          testID="notice-alerts"
          accessibilityRole="switch"
          accessibilityLabel={`${noticesCopy['alerts.title']}, ${available ? noticesCopy['alerts.sub'] : noticesCopy['alerts.unavailable']}`}
          accessibilityState={{ checked: on && available, disabled: off }}
          disabled={off}
          onPress={() => void toggle()}
          style={styles.row}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{noticesCopy['alerts.title']}</Text>
            <Text testID="notice-alerts-sub" style={[caption, { color: t.muted }]}>
              {available ? noticesCopy['alerts.sub'] : noticesCopy['alerts.unavailable']}
            </Text>
          </View>
          <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants">
            <Switch value={on && available} disabled={!available} trackColor={{ false: t.track, true: t.accentSoft }} thumbColor={on ? t.accent : t.muted} />
          </View>
        </Pressable>
      </Section>
      {denied ? (
        <View accessibilityLiveRegion="polite" style={{ gap: 4, paddingHorizontal: 6 }}>
          <Text testID="notice-alerts-denied" style={[label, { color: t.text }]}>
            {noticesCopy['alerts.denied']}
          </Text>
          <Pressable
            accessibilityRole="link"
            onPress={() => void Linking.openSettings().catch(() => undefined)}
            style={styles.link}
          >
            <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{noticesCopy['alerts.settings']}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 16, paddingVertical: 10 },
  link: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
});
