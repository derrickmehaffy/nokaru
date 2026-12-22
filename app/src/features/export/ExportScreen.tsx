/**
 * Settings › Account › Export my data (export.md §4; #953). Says what's in the file and what isn't
 * (phone-only data), offers meal photos (off each time, never remembered), and on Export makes the
 * zip and opens the system share sheet. Disabled offline; one plain line for each answer.
 */
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { SwitchRow } from '@/features/gyms/ui';
import { SettingsScreen } from '@/features/settings/ui';
import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption } from '@/theme/type';
import { exportCopy } from './copy';
import { exportMyData, type ExportResult } from './exportData';
import { hasProgressPhotos } from './phoneOnly/sources';

/** The line for an answer (null when it worked: the share sheet said it all). */
export function exportLine(r: ExportResult, photos: boolean): string | null {
  switch (r.kind) {
    case 'shared':
      // #1028: say how the phone-only part went only when it isn't simply in the file
      return r.phoneOnly === 'sibling' ? exportCopy.phoneOnlySibling : r.phoneOnly === 'skipped' ? exportCopy.phoneOnlySkipped : null;
    case 'rateLimited':
      if (r.hours === null) return exportCopy.rateLimitedLater;
      return r.hours <= 1 ? exportCopy.rateLimitedOne : exportCopy.rateLimited.replace('{n}', String(r.hours));
    case 'inProgress':
      return exportCopy.inProgress;
    case 'tooLarge':
      return photos ? exportCopy.tooLargePhotos : exportCopy.tooLarge;
    default:
      return exportCopy.failed;
  }
}

export function ExportScreen() {
  const { t } = useTheme();
  const online = useNetwork((s) => s.online);
  // Off each time the screen opens: never remembered
  const [photos, setPhotos] = useState(false);
  // #1028: progress photos, off each time too, offered only when this phone has some
  const db = useDb();
  const [progressPhotos, setProgressPhotos] = useState(false);
  const hasPhotos = useLive(() => hasProgressPhotos(db), [db], ['body_photos']);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);

  const go = async () => {
    if (busy) return;
    setBusy(true);
    setLine(null);
    const r = await exportMyData({
      photos,
      dialogTitle: exportCopy.dialogTitle,
      phoneOnlyTitle: exportCopy.phoneOnlyTitle,
      phoneOnly: { db, photos: hasPhotos && progressPhotos },
    });
    setBusy(false);
    setLine(exportLine(r, photos));
  };

  return (
    <SettingsScreen title={exportCopy.title}>
      <View testID="export" style={[styles.card, { backgroundColor: t.surface }]}>
        <Text style={[body, { color: t.text }]}>{exportCopy.included}</Text>
        <Text testID="export-not-included" style={[body, { color: t.muted }]}>
          {exportCopy.notIncluded}
        </Text>
      </View>
      <SwitchRow testID="export-photos" title={exportCopy.photos} sub={exportCopy.photosSub} on={photos} onChange={setPhotos} />
      {hasPhotos ? (
        <SwitchRow testID="export-progress-photos" title={exportCopy.progressPhotos} sub={exportCopy.progressPhotosSub} on={progressPhotos} onChange={setProgressPhotos} />
      ) : null}
      <Text style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>{exportCopy.caution}</Text>
      <Button title={exportCopy.go} icon="download" busy={busy} disabled={!online} onPress={() => void go()} />
      {busy ? (
        <View testID="export-working" style={styles.working} accessibilityLiveRegion="polite">
          <ActivityIndicator color={t.accent} />
          <Text style={[body, { color: t.text, flex: 1 }]}>{exportCopy.working}</Text>
        </View>
      ) : null}
      {!online && !busy ? (
        <Text testID="export-offline" style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>
          {exportCopy.offline}
        </Text>
      ) : null}
      {line ? (
        <Text testID="export-line" accessibilityLiveRegion="polite" style={[body, { color: t.text, paddingHorizontal: 4 }]}>
          {line}
        </Text>
      ) : null}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  working: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 4 },
});
