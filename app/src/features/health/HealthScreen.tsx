/**
 * Settings › Connections › Health Connect (mockups Settings-cover / Settings-inner, steps only).
 * - Not connected (or Health Connect missing): the Connect screen (ConnectScreen.tsx).
 * - Just connected: the one-time "Samsung Health first" ask, with a button into Health Connect.
 * - Connected: "Connected · synced 2:14 PM", Sync now, today's steps, and the way to Health
 *   Connect's own permissions.
 * - Permission revoked in Health Connect: today's steps read "—", the stored days are kept, and
 *   Connect asks again.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button } from '@/auth/ui/kit';
import { ImportCard } from '@/features/activity/ImportCard';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { useDeviceToday } from '@/features/gym/MoveSummary';
import { SettingsScreen } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { connectionLine, connectSteps, markPriorityHintSeen, syncNow, useHealthConnection } from './connect';
import { ConnectScreen } from './ConnectScreen';
import { healthCopy } from './copy';
import { stepsForDay } from './data';
import { openHcSettings } from './hc';
import { GymWriteSwitch } from './GymWriteSwitch';
import { RecordWriteSwitch } from './RecordWriteSwitch';
import { MaxHrSetting } from './MaxHrSetting';
import { RecoveryHintSwitch } from './RecoveryHintSwitch';
import { SleepFromWatch } from './SleepFromWatch';
import { WeightFromScale } from './WeightFromScale';

export function HealthScreen() {
  const { t } = useTheme();
  const router = useRouter();
  const db = useDb();
  const conn = useHealthConnection();
  const today = useDeviceToday();
  const todayRow = useLive(() => stepsForDay(db, today), [db, today], ['daily_steps']);
  const [busy, setBusy] = useState<'connect' | 'sync' | null>(null);
  const [denied, setDenied] = useState(false);

  const connect = async () => {
    setBusy('connect');
    setDenied(false);
    try {
      const res = await connectSteps();
      if (res === 'denied') setDenied(true);
      await conn.refresh();
      if (res === 'granted') await syncNow(db);
    } finally {
      setBusy(null);
    }
  };

  const leave = () => {
    if (router.canGoBack()) router.back();
  };

  const showConnect =
    conn.kind === 'notConnected' || conn.kind === 'unavailable' || conn.kind === 'needsUpdate' || (!conn.connectedAt && conn.kind === 'checking');
  if (showConnect) {
    return (
      <SettingsScreen title={healthCopy['health.title']}>
        <ConnectScreen kind={conn.kind} busy={busy === 'connect'} denied={denied} onConnect={() => void connect()} onSkip={leave} />
        {conn.kind === 'notConnected' ? <ImportCard /> : null}
      </SettingsScreen>
    );
  }

  const connected = conn.kind === 'connected' || conn.kind === 'checking';
  const steps = connected && todayRow ? todayRow.steps.toLocaleString('en-US') : '—';
  const spokenSteps = !connected
    ? healthCopy['steps.spoken.notConnected']
    : todayRow
      ? steps
      : healthCopy['steps.spoken.none'];
  return (
    <SettingsScreen title={healthCopy['health.title']}>
      {conn.kind === 'connected' && !conn.priorityHintSeen ? (
        <View style={[styles.card, { backgroundColor: t.surface }]} testID="health-priority">
          <View style={styles.head}>
            <Icon name="low_priority" size={24} color={t.accent} />
            <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600, flex: 1 }]}>
              {healthCopy['health.priority.title']}
            </Text>
          </View>
          <Text style={[body, { color: t.muted }]}>{healthCopy['health.priority.body']}</Text>
          <Button
            variant="secondary"
            icon="open_in_new"
            title={healthCopy['health.priority.open']}
            onPress={() => {
              markPriorityHintSeen();
              void openHcSettings();
            }}
          />
          <Button variant="plain" title={healthCopy['health.priority.done']} onPress={markPriorityHintSeen} />
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: t.surface }]}>
        <View style={styles.head}>
          <View style={[styles.badge, { backgroundColor: t.surfaceHi }]}>
            <Icon name="favorite" filled size={24} color={t.accent} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{healthCopy['health.title']}</Text>
            {/* Live: "synced 2:14 PM" is announced after Sync now */}
            <View testID="health-status" accessibilityLiveRegion="polite" style={styles.line}>
              <Icon name={connected ? 'check_circle' : 'block'} size={14} color={connected ? t.accent : t.muted} />
              <Text style={[caption, { color: t.muted, flex: 1 }]}>
                {conn.kind === 'revoked' ? healthCopy['health.revoked'] : connectionLine(conn.kind, conn.lastSyncAt)}
              </Text>
            </View>
          </View>
          {connected ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={healthCopy['health.syncNow']}
              accessibilityState={{ disabled: busy !== null, busy: busy === 'sync' }}
              disabled={busy !== null}
              onPress={() => {
                setBusy('sync');
                void syncNow(db).finally(() => setBusy(null));
              }}
              style={[styles.sync, { backgroundColor: t.surface2 }]}
            >
              <Icon name="sync" size={18} color={busy ? t.muted : t.text} />
              <Text style={[label, { color: busy ? t.muted : t.text, fontFamily: fonts.body600 }]}>{healthCopy['health.sync']}</Text>
            </Pressable>
          ) : null}
        </View>

        <View accessible accessibilityLabel={`${healthCopy['health.stepsToday']}: ${spokenSteps}`} style={[styles.tile, { backgroundColor: t.surface2 }]}>
          <Icon name="directions_walk" size={20} color={t.steps} />
          <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{healthCopy['health.connect.read.steps']}</Text>
          <Text maxFontSizeMultiplier={1.6} style={[styles.num, { color: t.text }]}>
            {steps}
          </Text>
          {connected ? <Text style={[caption, { color: t.muted }]}>{healthCopy['health.reading']}</Text> : null}
        </View>

        {conn.kind === 'revoked' ? (
          <Button icon="favorite" title={healthCopy['health.connect.cta']} busy={busy === 'connect'} onPress={() => void connect()} />
        ) : null}
        <Button variant="plain" icon="open_in_new" title={healthCopy['health.manage']} onPress={() => void openHcSettings()} />
      </View>
      {connected ? <WeightFromScale /> : null}
      {connected ? <SleepFromWatch /> : null}
      {connected ? <RecoveryHintSwitch /> : null}
      {connected ? <GymWriteSwitch /> : null}
      {connected ? <RecordWriteSwitch kind="weight" /> : null}
      {connected ? <RecordWriteSwitch kind="water" /> : null}
      {connected ? <MaxHrSetting /> : null}
      <ImportCard />
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 14 },
  // Wraps at large text, so the Sync pill doesn't squeeze the status
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  badge: { width: 48, height: 48, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  sync: { minHeight: 48, borderRadius: radii.md, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 6 },
  tile: { borderRadius: radii.md, padding: 12, gap: 4, alignSelf: 'flex-start', minWidth: 140 },
  num: { fontFamily: fonts.numeral700, fontSize: 26, lineHeight: 32, fontVariant: ['tabular-nums'] },
});
