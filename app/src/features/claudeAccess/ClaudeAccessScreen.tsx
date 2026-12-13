import { useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Switch, Text, useWindowDimensions, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { Row, Section, SettingsScreen, Sheet } from '@/features/settings/ui';
import { resolveServerUrl, useServerUrl } from '@/state/serverUrl';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { refreshAppConfig, useAppConfig } from '@/features/appConfig/appConfig';

import { changesCopy } from './ChangesScreen';
import { AccessControls } from './AccessControls';
import { AccessHistory } from './AccessHistory';
import { levelOf, type AreaRow, type Level, type Levels } from './areas';
import { disconnectAll, disconnectApp, fetchConnectedApps, setSharing, type ConnectedApp, type ConnectedApps } from './api';
import { connectorAddress } from './connector';
import { breakableHost, cfmt, claudeCopy, CONNECT_GUIDE_URL, relativeWhen, shortDay } from './copy';

/** From this text size on a narrow screen, an app row puts Disconnect under its text (QA: 200% broke words). */
export const APP_STACK_FONT_SCALE = 1.5;

type Confirm = { kind: 'one'; app: ConnectedApp } | { kind: 'all' } | { kind: 'off' };
type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: ConnectedApps };

/**
 * Settings › Claude access (docs/contracts/connected-apps.md): the "share my data" switch, the
 * connected apps (name, when connected, when last used) with Disconnect, and how to connect.
 * Every disconnect asks first; turning sharing off does too, since it disconnects every app.
 * No token, code or hash is ever shown (the API returns none, and only known fields are parsed).
 */
export function ClaudeAccessScreen() {
  const { t } = useTheme();
  const router = useRouter();
  const stored = useServerUrl((s) => s.serverUrl);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Bumped to read the list again (after a change, or Try again)
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  // The connector's address comes from the app config (read when due; a failure keeps the cache)
  useEffect(() => {
    void refreshAppConfig();
  }, []);
  useEffect(() => {
    let alive = true;
    fetchConnectedApps()
      .then((data) => {
        if (alive) setLoad({ state: 'ready', data });
      })
      .catch(() => {
        if (alive) setLoad({ state: 'error' });
      });
    return () => {
      alive = false;
    };
  }, [tick]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setConfirm(null);
      reload();
    } catch {
      setError(claudeCopy['error.save']);
    } finally {
      setBusy(false);
    }
  };

  const data = load.state === 'ready' ? load.data : null;
  const sentConnector = useAppConfig((st) => st.connectorUrl);
  // One connector: the server's area table names the areas, so the intro needs no flags
  const intro = !data ? '' : data.areaTable ? claudeCopy.oneConnector : data.apps.some((x) => x.areas) ? claudeCopy['levels.old'] : claudeCopy.readOnly;
  const connector = connectorAddress(resolveServerUrl(stored), sentConnector);

  const sheet = confirm ? (
    <Sheet onDismiss={() => (busy ? undefined : setConfirm(null))}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {confirm.kind === 'one'
          ? cfmt('confirm.one.title', { name: appName(confirm.app) })
          : claudeCopy[confirm.kind === 'all' ? 'confirm.all.title' : 'confirm.off.title']}
      </Text>
      <Text style={[body, { color: t.muted }]}>
        {claudeCopy[confirm.kind === 'one' ? 'confirm.one.body' : confirm.kind === 'all' ? 'confirm.all.body' : 'confirm.off.body']}
      </Text>
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[label, { color: t.text }]}>
          {error}
        </Text>
      ) : null}
      <View style={{ gap: 8 }}>
        <Button
          title={confirm.kind === 'off' ? claudeCopy['confirm.off'] : claudeCopy[confirm.kind === 'all' ? 'all.disconnect' : 'app.disconnect']}
          busy={busy}
          onPress={() =>
            void run(() =>
              confirm.kind === 'one' ? disconnectApp(confirm.app.id) : confirm.kind === 'all' ? disconnectAll() : setSharing(false),
            )
          }
        />
        <Button variant="plain" title={claudeCopy['confirm.cancel']} disabled={busy} onPress={() => setConfirm(null)} />
      </View>
    </Sheet>
  ) : null;

  return (
    <SettingsScreen title={claudeCopy.title} overlay={sheet}>
      {load.state === 'loading' ? (
        <Text style={[label, { color: t.muted, paddingHorizontal: 6 }]}>Loading…</Text>
      ) : load.state === 'error' ? (
        <View testID="claude-error" style={{ gap: 8 }}>
          <Text style={[body, { color: t.text, paddingHorizontal: 6 }]}>{claudeCopy['error.load']}</Text>
          <Button variant="secondary" icon="refresh" title={claudeCopy.retry} onPress={reload} />
        </View>
      ) : null}

      {data ? (
        <>
          <Section>
            <Pressable
              testID="claude-sharing"
              accessibilityRole="switch"
              accessibilityLabel={`${claudeCopy['sharing.title']}, ${claudeCopy['sharing.sub']}`}
              accessibilityState={{ checked: data.sharing, disabled: busy }}
              disabled={busy}
              onPress={() => (data.sharing ? setConfirm({ kind: 'off' }) : void run(() => setSharing(true)))}
              style={styles.switchRow}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{claudeCopy['sharing.title']}</Text>
                <Text style={[caption, { color: t.muted }]}>{claudeCopy['sharing.sub']}</Text>
              </View>
              <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants">
                <Switch value={data.sharing} trackColor={{ false: t.track, true: t.accentSoft }} thumbColor={data.sharing ? t.accent : t.muted} />
              </View>
            </Pressable>
          </Section>
          <Text testID="claude-intro" style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{intro}</Text>
          {error && !confirm ? (
            <Text accessibilityLiveRegion="polite" style={[label, { color: t.text, paddingHorizontal: 6 }]}>
              {error}
            </Text>
          ) : null}

          {data.apps.length === 0 ? (
            <View testID="claude-empty" style={[styles.card, { backgroundColor: t.surface }]}>
              <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
                {claudeCopy['empty.title']}
              </Text>
              <Text style={[label, { color: t.muted }]}>{claudeCopy[connector.kind === 'off' ? 'empty.body.off' : 'empty.body']}</Text>
              {connector.kind === 'url' ? (
                <>
                  <Text selectable testID="claude-connector-url" style={[label, styles.url, { color: t.text, backgroundColor: t.surface2 }]}>
                    {connector.url}
                  </Text>
                  {data.areaTable ? <Text style={[label, { color: t.muted }]}>{claudeCopy['empty.after']}</Text> : null}
                </>
              ) : (
                <Text testID="claude-connector-off" style={[label, { color: t.text }]}>
                  {claudeCopy['connector.off']}
                </Text>
              )}
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`${claudeCopy['empty.link']}, opens in your browser`}
                onPress={() => void Linking.openURL(CONNECT_GUIDE_URL).catch(() => undefined)}
                style={styles.link}
              >
                <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{claudeCopy['empty.link']}</Text>
                <Icon name="open_in_new" size={18} color={t.accent} />
              </Pressable>
            </View>
          ) : (
            <Section title={claudeCopy['apps.title']}>
              {data.apps.map((app, i) => (
                <AppRow
                  key={app.id}
                  app={app}
                  table={data.areaTable}
                  last={i === data.apps.length - 1}
                  disabled={busy}
                  onDisconnect={() => setConfirm({ kind: 'one', app })}
                  onAreas={(areas) =>
                    setLoad((l) => (l.state === 'ready' ? { ...l, data: { ...l.data, apps: l.data.apps.map((a) => (a.id === app.id ? { ...a, areas } : a)) } } : l))
                  }
                />
              ))}
            </Section>
          )}
          {/* M7: its own row, so the cover screen stays short (PM) */}
          {data.apps.some((x) => x.areas) ? (
            <Section>
              <Row
                icon="history"
                title={changesCopy.row}
                sub={changesCopy.rowSub}
                testID="claude-changes-row"
                onPress={() => router.push('/settings/claude-changes' as Href)}
                last
              />
            </Section>
          ) : null}
          {data.apps.length > 1 ? (
            <Button variant="secondary" title={claudeCopy['all.disconnect']} disabled={busy} onPress={() => setConfirm({ kind: 'all' })} />
          ) : null}
        </>
      ) : null}
    </SettingsScreen>
  );
}

function AppRow({
  app,
  table,
  last,
  disabled,
  onDisconnect,
  onAreas,
}: {
  app: ConnectedApp;
  table: AreaRow[] | null;
  last: boolean;
  disabled: boolean;
  onDisconnect: () => void;
  onAreas: (areas: Levels) => void;
}) {
  const { t } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const stacked = fontScale >= APP_STACK_FONT_SCALE && width < 600;
  const lines = [
    cfmt('app.connected', { date: shortDay(app.connectedAt) }),
    app.lastUsedAt ? cfmt('app.lastUsed', { when: relativeWhen(app.lastUsedAt, now()) }) : claudeCopy['app.notUsed'],
  ];
  const extras: string[] = [];
  if (app.verified) extras.push(claudeCopy['app.verified']);
  if (app.includeHealthConnect) extras.push(claudeCopy['app.health']);
  const { areas } = app;
  const gymGrant = app.connector === 'gym';
  // The old gym connection gets its own title, so two Claude cards can be told apart at a glance and by TalkBack
  const name = appName(app);
  return (
    <View style={[!last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }]}>
      {/* Large text on the narrow cover: Disconnect goes under the text, so the host and dates keep the whole width */}
      <View testID={`claude-app-${app.id}`} style={[styles.app, stacked && styles.appStacked]}>
        <View style={stacked ? { gap: 2 } : { flex: 1, gap: 2 }} accessible accessibilityLabel={[name, ...lines, ...extras].join('. ')}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{gymGrant ? cfmt('gym.title', { host: breakableHost(app.clientHost) }) : breakableHost(app.clientHost)}</Text>
          <Text style={[caption, { color: t.muted }]}>{lines.join(' · ')}</Text>
          {extras.length ? <Text style={[caption, { color: t.muted }]}>{extras.join(' · ')}</Text> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={cfmt('app.disconnect.spoken', { name })}
          disabled={disabled}
          onPress={onDisconnect}
          style={[styles.disconnect, stacked && { alignSelf: 'flex-start', paddingHorizontal: 0 }]}
        >
          <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{claudeCopy['app.disconnect']}</Text>
        </Pressable>
      </View>
      {gymGrant ? (
        // The old gym connector (§6): its date, and Disconnect only
        <Text testID={`claude-gym-grant-${app.id}`} style={[caption, { color: t.text, paddingHorizontal: 16, paddingBottom: 12 }]}>
          {app.stopsAt ? cfmt('gym.stops', { date: shortDay(app.stopsAt) }) : claudeCopy['gym.old']}
        </Text>
      ) : areas && table ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}>
          <AccessControls app={{ ...app, areas }} table={table} onChanged={onAreas} />
          <AccessHistory appId={app.id} table={table} />
        </View>
      ) : areas ? (
        // A server from before the one connector: the levels, with no controls
        <View testID={`claude-levels-${app.id}`} style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 2 }}>
          {Object.keys(areas).map((id) => (
            <Text key={id} style={[caption, { color: t.muted }]}>{`${id}: ${LEVEL_WORD[levelOf(areas, id)]}`}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** A connection's name on screen and to TalkBack: the old gym connector says so (QA 2 on #762). */
export const appName = (app: Pick<ConnectedApp, 'clientHost' | 'connector'>): string =>
  app.connector === 'gym' ? cfmt('gym.title', { host: app.clientHost }) : app.clientHost;

const LEVEL_WORD: Record<Level, string> = { none: claudeCopy['level.none'], read: claudeCopy['level.read'], write: claudeCopy['level.write'] };

const styles = StyleSheet.create({
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 16, paddingVertical: 10 },
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  url: { borderRadius: radii.sm, paddingHorizontal: 12, paddingVertical: 10, fontFamily: fonts.body500 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, alignSelf: 'flex-start' },
  app: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 64 },
  appStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  disconnect: { minHeight: 48, minWidth: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
});
