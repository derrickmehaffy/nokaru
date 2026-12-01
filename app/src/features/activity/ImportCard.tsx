/**
 * Settings › Health Connect › Workouts from other apps (docs/contracts/activity.md §3 and §4).
 * Turning it on is where Health Connect is asked for Exercise (with the workout reads); "Include
 * older workouts" asks for history (Android 14+). Turning it off stops importing; workouts already
 * brought in stay. Shown only once the server has activities.
 */
import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { useDb } from '@/data/DbProvider';
import { now } from '@/data/clock';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { SwitchRow } from '@/features/gyms/ui';
import { grantedImportReads, requestImportReads } from '@/features/health/hc';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { caption } from '@/theme/type';
import { activityCopy } from './copy';
import { importHistoryOn, importOn, runImport, setImportHistory, setImportOn } from './import';

/** READ_HEALTH_DATA_HISTORY exists from Android 14 (API 34). */
const historySupported = Platform.OS === 'android' && Number(Platform.Version) >= 34;

export function ImportCard() {
  const { t } = useTheme();
  const db = useDb();
  const enabled = useAppConfig((s) => s.activities);
  const tz = useProfile((p) => p.profile?.timezone) ?? deviceTimeZone();
  const [on, setOn] = useState(importOn);
  const [history, setHistory] = useState(importHistoryOn);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Exercise taken away in Health Connect since: show the setting as off, so turning it on asks again
  useEffect(() => {
    if (!on) return;
    let live = true;
    void grantedImportReads().then((g) => {
      if (live && !g.exercise) setNote(activityCopy.importNeedsExercise);
    });
    return () => {
      live = false;
    };
  }, [on]);

  if (!enabled) return null;

  const report = (r: { created: number; merged: number }) =>
    setNote(r.created + r.merged === 0 ? activityCopy.importNothingNew : activityCopy.importDone(r.created, r.merged));

  const toggle = async (next: boolean) => {
    if (busy) return;
    setNote(null);
    if (!next) {
      setImportOn(false);
      setOn(false);
      return;
    }
    setBusy(true);
    try {
      const g = await requestImportReads(false);
      if (!g.exercise) {
        setNote(activityCopy.importNeedsExercise);
        return;
      }
      setImportOn(true);
      setOn(true);
      report(await runImport(db, now(), tz, { force: true }));
    } finally {
      setBusy(false);
    }
  };

  const toggleHistory = async (next: boolean) => {
    if (busy) return;
    setNote(null);
    if (!next) {
      setImportHistory(false);
      setHistory(false);
      return;
    }
    setBusy(true);
    try {
      const g = await requestImportReads(true);
      if (!g.history) {
        setNote(activityCopy.importNeedsHistory);
        return;
      }
      setImportHistory(true);
      setHistory(true);
      report(await runImport(db, now(), tz, { force: true }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID="activity-import" style={{ gap: 8 }}>
      <SwitchRow testID="activity-import-on" title={activityCopy.importTitle} sub={activityCopy.importSub} on={on} onChange={(v) => void toggle(v)} />
      {on && historySupported ? (
        <SwitchRow
          testID="activity-import-history"
          title={activityCopy.importHistoryTitle}
          sub={activityCopy.importHistorySub}
          on={history}
          onChange={(v) => void toggleHistory(v)}
        />
      ) : null}
      {note ? (
        <Text testID="activity-import-note" accessibilityLiveRegion="polite" style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}
