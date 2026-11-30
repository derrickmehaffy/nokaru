import { useEffect } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { now } from '@/data/clock';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { installedVersionCode, LATEST_RELEASE_URL, refreshAppConfig, showUpdatePrompt, snoozeUpdatePrompt, useAppConfig } from './appConfig';

export const updateCopy = {
  title: 'Update available',
  body: 'This version is older than the server needs. Update to keep syncing. Everything you log stays on this phone in the meantime.',
  get: 'Get the update',
  getSpoken: 'Get the update: opens the latest release in your browser',
  later: 'Not now',
} as const;

/** Read the app config on mount and on resume (throttled to every 15 minutes). */
export function useAppConfigRefresh(): void {
  useEffect(() => {
    void refreshAppConfig();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshAppConfig();
    });
    return () => sub.remove();
  }, []);
}

/**
 * The calm "Update available" prompt (contract: never forced). On Today it can be put off for a
 * day ("Not now"); About shows it without that.
 */
export function UpdatePrompt({ snoozable = true }: { snoozable?: boolean }) {
  const { t } = useTheme();
  useAppConfigRefresh();
  const minVersionCode = useAppConfig((s) => s.minVersionCode);
  const snoozedAt = useAppConfig((s) => s.snoozedAt);
  const installed = installedVersionCode();
  const show = showUpdatePrompt(installed, { minVersionCode, snoozedAt: snoozable ? snoozedAt : null }, now());
  if (!show) return null;
  return (
    <View testID="update-prompt" style={[styles.card, { backgroundColor: t.surface }]}>
      <View style={styles.head}>
        <Icon name="system_update" color={t.accent} />
        <Text accessibilityRole="header" style={[body, styles.title, { color: t.text }]} maxFontSizeMultiplier={1.6}>
          {updateCopy.title}
        </Text>
      </View>
      <Text style={[label, { color: t.muted }]} maxFontSizeMultiplier={1.6}>
        {updateCopy.body}
      </Text>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={updateCopy.getSpoken}
          onPress={() => void Linking.openURL(LATEST_RELEASE_URL).catch(() => undefined)}
          style={[styles.primary, { backgroundColor: t.accent }]}
        >
          <Text style={[label, { color: t.onAccent, fontFamily: fonts.body600 }]}>{updateCopy.get}</Text>
          <Icon name="open_in_new" size={18} color={t.onAccent} />
        </Pressable>
        {snoozable ? (
          <Pressable accessibilityRole="button" accessibilityLabel={updateCopy.later} onPress={() => snoozeUpdatePrompt(now())} style={styles.secondary}>
            <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{updateCopy.later}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.md, padding: 14, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontFamily: fonts.body600 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  primary: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, paddingHorizontal: 16, borderRadius: radii.full },
  secondary: { minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' },
});
