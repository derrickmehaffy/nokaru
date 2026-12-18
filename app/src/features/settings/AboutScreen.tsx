import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { BrandMark } from '@/auth/ui/kit';
import { TAPS_TO_UNLOCK, tapToast, useDevOptions } from '@/state/devOptions';
import { hostOf, isNoServer, NO_SERVER_LABEL, resolveServerUrl, useServerUrl } from '@/state/serverUrl';
import { useTheme } from '@/theme/ThemeProvider';
import { caption, label } from '@/theme/type';
import { UpdatePrompt } from '@/features/appConfig/UpdatePrompt';
import { NoticesList } from '@/features/notices/NoticeBanner';
import { settingsCopy } from './copy';
import { noticesCopy } from '@/features/notices/copy';
import { DataSources } from '@/features/foods/barcode/DataSources';
import { appVersionLabel, buildCommit } from './appInfo';
import { Row, Section, SettingsScreen, Toast } from './ui';

/** Taps further apart than this start the count again. */
export const TAP_WINDOW_MS = 3000;

export function AboutScreen({ clock = Date.now }: { clock?: () => number }) {
  const { t } = useTheme();
  const router = useRouter();
  const stored = useServerUrl((s) => s.serverUrl);
  const unlocked = useDevOptions((s) => s.unlocked);
  const setUnlocked = useDevOptions((s) => s.setUnlocked);
  const [toast, setToast] = useState<string | null>(null);
  const taps = useRef({ n: 0, at: 0 });

  const onVersionTap = () => {
    const now = clock();
    const n = now - taps.current.at > TAP_WINDOW_MS ? 1 : taps.current.n + 1;
    taps.current = { n, at: now };
    const message = tapToast(n, unlocked);
    if (!unlocked && n >= TAPS_TO_UNLOCK) {
      setUnlocked(true);
      taps.current = { n: 0, at: 0 };
    }
    if (message) setToast(message);
  };

  const version = appVersionLabel();
  return (
    <SettingsScreen title="About" overlay={<Toast message={toast} onHide={() => setToast(null)} />}>
      <View style={{ alignItems: 'center', gap: 8, paddingVertical: 8 }}>
        <BrandMark size={72} />
        <Text style={[label, { color: t.muted, textAlign: 'center' }]}>Food, movement and weight, in one place</Text>
      </View>
      <UpdatePrompt snoozable={false} />
      <Section>
        <Row
          testID="version-row"
          icon="info"
          title={`Version ${version}`}
          sub={`Build ${buildCommit()}`}
          onPress={onVersionTap}
          chevron={false}
          accessibilityLabel={`Version ${version}, build ${buildCommit()}`}
        />
        <Row
          icon="dns"
          title="Server"
          sub={isNoServer(resolveServerUrl(stored)) ? NO_SERVER_LABEL : `Connected to ${hostOf(resolveServerUrl(stored))}`}
        />
        <Row
          icon="description"
          title="Open-source licences"
          onPress={() => router.push('/settings/licences')}
          last={!unlocked}
        />
        {unlocked ? (
          <Row icon="code" title="Developer options" onPress={() => router.push('/settings/developer')} last />
        ) : null}
      </Section>
      {/* Barcode lookups use Open Food Facts (ODbL attribution, barcode-lookup.md §1; Build: App 3) */}
      <DataSources />
      <View style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={[label, { color: t.muted, paddingHorizontal: 6 }]}>
          {noticesCopy['section.title']}
        </Text>
        {/* The alerts' switch moved to Settings › Notifications (settings audit 2026-12-17, H) */}
        <Text testID="notices-alerts-where" style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>
          {settingsCopy['notices.where']}
        </Text>
        <NoticesList />
      </View>
      <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>
        Nokaru is open source under the AGPL-3.0.
      </Text>
    </SettingsScreen>
  );
}
