import { useState } from 'react';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';

import { apiFetch } from '@/api/client';
import { handleForbidden } from '@/auth/state';
import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { syncAll } from '@/data/sync';
import { useDevOptions } from '@/state/devOptions';
import { hostOf, isNoServer, NO_SERVER_LABEL, resolveServerUrl, useServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title as titleStyle } from '@/theme/type';
import { DevRestTester } from '@/features/gym/DevRestTester';
import { Icon } from '@/ui/Icon';
import {
  checkServerUrl,
  countsFromRows,
  devHttpAllowed,
  formatVersion,
  isHttp,
  outboxStatusQuery,
  unsyncedCounts,
  SERVER_PRESETS,
  switchServer,
  testConnection,
  type HealthResult,
  type OutboxCounts,
} from './serverSwitch';
import { Row, Section, SettingsScreen, Sheet } from './ui';

// 'none': no server is set (state/serverUrl NO_SERVER_URL), so nothing is selected until one is picked
type Choice = { kind: 'preset'; id: string } | { kind: 'custom' } | { kind: 'none' };

const entriesWaiting = (n: number) => (n === 1 ? '1 entry waiting to sync' : `${n} entries waiting to sync`);

function Radio({
  title,
  sub,
  selected,
  disabled,
  note,
  onPress,
}: {
  title: string;
  sub: string;
  selected: boolean;
  disabled?: boolean;
  note?: string;
  onPress: () => void;
}) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={[title, sub, note].filter(Boolean).join(', ')}
      accessibilityState={{ checked: selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.radio,
        selected && { backgroundColor: t.surfaceHi, borderColor: t.accent, borderWidth: 1 },
      ]}
    >
      <Icon
        name={selected ? 'radio_button_checked' : 'radio_button_unchecked'}
        color={disabled ? t.muted : selected ? t.accent : t.text}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[body, { color: disabled ? t.muted : t.text, fontFamily: selected ? fonts.body600 : fonts.body500 }]}>
          {title}
        </Text>
        <Text style={[caption, { color: t.muted, fontFamily: 'monospace' }]}>{sub}</Text>
        {note ? <Text style={[caption, { color: t.muted }]}>{note}</Text> : null}
      </View>
    </Pressable>
  );
}

/**
 * Check-in sample weeks (K5): __DEV__ only, required lazily so a release bundle never contains
 * the seed (its functions also refuse outside __DEV__).
 */
const DevSeedRows: (() => React.ReactElement | null) | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/features/checkin/DevSeedRows') as typeof import('@/features/checkin/DevSeedRows')).DevSeedRows
  : null;

/** Health Connect sample steps (L2): __DEV__ only and required lazily, like the check-in seed. */
const DevStepsRows: (() => React.ReactElement | null) | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/features/health/DevStepsRows') as typeof import('@/features/health/DevStepsRows')).DevStepsRows
  : null;

/** Health Connect sample weigh-ins (P3): __DEV__ only and required lazily, like the steps. */
const DevWeightRows: (() => React.ReactElement | null) | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/features/health/DevWeightRows') as typeof import('@/features/health/DevWeightRows')).DevWeightRows
  : null;

/** The app-update prompt switch (min version): __DEV__ only and required lazily, like the check-in seed. */
const DevUpdateRows: (() => React.ReactElement | null) | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/features/appConfig/DevUpdateRows') as typeof import('@/features/appConfig/DevUpdateRows')).DevUpdateRows
  : null;

/** A sample server notice (notices PR 1): __DEV__ only and required lazily, like the check-in seed. */
const DevNoticeRows: (() => React.ReactElement | null) | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/features/notices/DevNoticeRows') as typeof import('@/features/notices/DevNoticeRows')).DevNoticeRows
  : null;

/** The Claude access demo (connected apps): __DEV__ only and required lazily, like the check-in seed. */
const DevClaudeRows: (() => React.ReactElement | null) | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/features/claudeAccess/DevClaudeRows') as typeof import('@/features/claudeAccess/DevClaudeRows')).DevClaudeRows
  : null;

export function DeveloperScreen() {
  const { t } = useTheme();
  const router = useRouter();
  const db = useDb();
  const stored = useServerUrl((s) => s.serverUrl);
  const role = useSession((s) => s.role);
  const setUnlocked = useDevOptions((s) => s.setUnlocked);
  const current = resolveServerUrl(stored);
  const httpOk = devHttpAllowed();

  const currentPreset = SERVER_PRESETS.find((p) => p.url.toLowerCase() === current.toLowerCase());
  const noServer = isNoServer(current);
  const [choice, setChoice] = useState<Choice>(
    currentPreset ? { kind: 'preset', id: currentPreset.id } : noServer ? { kind: 'none' } : { kind: 'custom' },
  );
  const [custom, setCustom] = useState(currentPreset || noServer ? '' : current);
  const [health, setHealth] = useState<HealthResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [sheet, setSheet] = useState<{ counts: OutboxCounts; note?: string } | null>(null);
  const [busy, setBusy] = useState<'sync' | 'switch' | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const preset = choice.kind === 'preset' ? SERVER_PRESETS.find((p) => p.id === choice.id) : undefined;
  const candidate = preset ? preset.url : custom;
  const label_ = preset ? preset.label : 'Custom';
  const verdict = checkServerUrl(candidate, httpOk);
  const customError = choice.kind === 'custom' && custom.trim() && !verdict.ok ? verdict.reason : null;
  const isCurrent = verdict.ok && verdict.url.toLowerCase() === current.toLowerCase();
  // Live: the footer follows enqueues and syncs while the screen is open.
  const { data: outboxRows } = useLiveQuery(outboxStatusQuery(db));
  const counts = countsFromRows(outboxRows);

  const pick = (c: Choice) => {
    setChoice(c);
    setHealth(null);
    setDone(null);
  };

  const runTest = async () => {
    setTesting(true);
    try {
      setHealth(await testConnection(candidate));
    } finally {
      setTesting(false);
    }
  };

  const doSwitch = async (discard: boolean) => {
    setBusy('switch');
    try {
      const res = await switchServer(db, candidate, { discard, allowHttp: httpOk });
      if (res.ok) {
        setSheet(null);
        setHealth(null);
        setDone(`Switched to ${hostOf(res.url)}. Sign in again on this server.`);
      } else if (res.reason === 'outbox') {
        setSheet({ counts: res.counts });
      } else if (res.reason === 'invalid') {
        setDone(res.message);
      }
    } finally {
      setBusy(null);
    }
  };

  const syncFirst = async () => {
    setBusy('sync');
    try {
      await syncAll(db, apiFetch, { onForbidden: handleForbidden });
    } catch (e) {
      console.warn('settings: sync before switching failed', e);
    } finally {
      setBusy(null);
    }
    // A profile patch still waiting counts too (the switch refuses it the same way)
    const after = unsyncedCounts(db);
    if (after.total === 0) {
      await doSwitch(false);
    } else {
      setSheet({
        counts: after,
        note:
          after.failed > 0
            ? `${after.failed} couldn't be sent. Fix or discard them, or discard and switch.`
            : "Some entries still haven't synced. Try again when you're online.",
      });
    }
  };

  const signedIn = role === 'Member';
  const switchSheet = sheet ? (
    <Sheet onDismiss={() => (busy ? undefined : setSheet(null))}>
      <Icon name="swap_horiz" size={28} color={t.accent} />
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {`Switch to ${label_}?`}
      </Text>
      <Text style={[caption, { color: t.muted, fontFamily: 'monospace' }]}>{candidate}</Text>
      <Text style={[body, { color: t.text }]}>
        {"You'll be signed out. Your session, cache and outbox belong to one server."}
      </Text>
      <View accessible accessibilityRole="alert" style={[styles.box, { backgroundColor: t.surface2 }]}>
        <Icon name="cloud_upload" size={20} color={t.gold} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{entriesWaiting(sheet.counts.total)}</Text>
          {sheet.counts.failed > 0 ? (
            <Text style={[caption, { color: t.muted }]}>{`${sheet.counts.failed} of them couldn't be sent`}</Text>
          ) : null}
          {sheet.note ? <Text style={[caption, { color: t.muted }]}>{sheet.note}</Text> : null}
        </View>
      </View>
      <Button
        variant="secondary"
        icon="sync"
        title="Sync first"
        busy={busy === 'sync'}
        disabled={busy != null || !signedIn}
        onPress={() => void syncFirst()}
      />
      {!signedIn ? (
        <Text style={[caption, { color: t.muted, textAlign: 'center' }]}>Sign in to sync first.</Text>
      ) : null}
      <Button
        variant="plain"
        icon="delete"
        title="Discard and switch"
        busy={busy === 'switch'}
        disabled={busy != null}
        onPress={() => void doSwitch(true)}
      />
      <Button variant="plain" title="Cancel" disabled={busy != null} onPress={() => setSheet(null)} />
    </Sheet>
  ) : null;

  return (
    <SettingsScreen title="Developer options" overlay={switchSheet}>
      <Section title="Server">
        <View accessibilityRole="radiogroup" style={{ padding: 6, gap: 4 }}>
          {noServer && choice.kind === 'none' ? (
            <Text testID="no-server-note" style={[caption, { color: t.muted, paddingHorizontal: 12, paddingTop: 6 }]}>
              {NO_SERVER_LABEL}. Choose one below.
            </Text>
          ) : null}
          {SERVER_PRESETS.map((p) => {
            const blocked = isHttp(p.url) && !httpOk;
            return (
              <Radio
                key={p.id}
                title={p.label}
                sub={p.url}
                selected={choice.kind === 'preset' && choice.id === p.id}
                disabled={blocked}
                note={blocked ? 'This build only connects over https.' : undefined}
                onPress={() => pick({ kind: 'preset', id: p.id })}
              />
            );
          })}
          <Radio
            title="Custom…"
            sub={choice.kind === 'custom' && custom ? custom : 'Enter a URL'}
            selected={choice.kind === 'custom'}
            onPress={() => pick({ kind: 'custom' })}
          />
          {choice.kind === 'custom' ? (
            <View style={{ paddingHorizontal: 12, paddingBottom: 8, gap: 6 }}>
              <TextInput
                accessibilityLabel="Custom server URL"
                value={custom}
                onChangeText={(v) => {
                  setCustom(v);
                  setHealth(null);
                  setDone(null);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                inputMode="url"
                placeholder="https://"
                placeholderTextColor={t.muted}
                style={[styles.input, body, { color: t.text, backgroundColor: t.surface2, borderColor: customError ? t.gold : t.border }]}
              />
              {customError ? (
                <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                  <Icon name="error" size={16} color={t.text} />
                  <Text accessibilityRole="alert" style={[caption, { color: t.text, flex: 1 }]}>
                    {customError}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </Section>

      <View style={{ gap: 10 }}>
        <Button
          variant="secondary"
          icon="network_check"
          title="Test connection"
          busy={testing}
          disabled={!verdict.ok || testing}
          onPress={() => void runTest()}
        />
        {health ? (
          <View accessible accessibilityRole="text" style={styles.line} testID="health-result">
            <Icon name={health.ok ? 'check_circle' : 'error'} size={18} filled color={health.ok ? t.accent : t.text} />
            <Text style={[label, { color: t.text, flex: 1 }]}>
              {health.ok
                ? `OK · ${formatVersion(health.version)} · ${health.latencyMs} ms`
                : `${health.error ?? 'Failed'}${health.status ? ` · HTTP ${health.status}` : ''} · ${health.latencyMs} ms`}
            </Text>
          </View>
        ) : null}
        <Button
          icon="swap_horiz"
          title={isCurrent ? 'Connected to this server' : 'Switch to this server'}
          busy={busy === 'switch' && !sheet}
          disabled={!verdict.ok || isCurrent || busy != null}
          onPress={() => void doSwitch(false)}
        />
        {done ? (
          <Text accessibilityRole="alert" style={[label, { color: t.text }]}>
            {done}
          </Text>
        ) : null}
        <View style={styles.line}>
          <Icon name="logout" size={18} color={t.muted} />
          <Text style={[caption, { color: t.muted, flex: 1 }]}>
            {`Switching servers signs you out. Outbox: ${counts.pending} pending${counts.failed ? `, ${counts.failed} failed` : ''}.`}
          </Text>
        </View>
      </View>

      {DevSeedRows ? (
        <Section title="Check-in">
          <DevSeedRows />
        </Section>
      ) : null}

      {DevStepsRows ? (
        <Section title="Health Connect">
          <DevStepsRows />
          {DevWeightRows ? <DevWeightRows /> : null}
        </Section>
      ) : null}

      {DevUpdateRows ? (
        <Section title="App update">
          <DevUpdateRows />
        </Section>
      ) : null}

      {DevNoticeRows ? (
        <Section title="Notices">
          <DevNoticeRows />
        </Section>
      ) : null}

      {DevClaudeRows ? (
        <Section title="Claude access">
          <DevClaudeRows />
        </Section>
      ) : null}

      {__DEV__ ? (
        <Section title="Gym">
          <View style={{ padding: 12 }}>
            <DevRestTester />
          </View>
        </Section>
      ) : null}

      <Section>
        <Row
          icon="toggle_off"
          title="Turn off developer options"
          onPress={() => {
            setUnlocked(false);
            if (router.canGoBack()) router.back();
          }}
          chevron={false}
          last
        />
      </Section>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  radio: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 56,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  input: { borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 14, minHeight: 48 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  box: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: radii.md, alignItems: 'flex-start' },
});
