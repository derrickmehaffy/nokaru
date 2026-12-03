import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { ApiError } from '@/api/client';
import { signOut } from '@/auth/client';
import { pfmt, photoCopy } from '@/features/progress/body/photos/copy';
import { forgetPhotoRows } from '@/features/progress/body/photos/data';
import { bodyPhotoCount } from '@/features/progress/body/photos/files';
import { Button } from '@/auth/ui/kit';
import { relativeWhen } from '@/features/claudeAccess/copy';
import { unsyncedCounts, unsyncedPhrase } from '@/features/settings/serverSwitch';
import { Section, SettingsScreen, Sheet, Toast } from '@/features/settings/ui';
import { useOptionalDb } from '@/data/DbProvider';
import { now } from '@/data/clock';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { displayDevice, fetchSessions, securityErrorMessage, signOutOtherSessions, signOutSession, type DeviceSession } from './api';
import { securityCopy, sfmt } from './copy';

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; sessions: DeviceSession[] };
type Confirm = { kind: 'one'; session: DeviceSession } | { kind: 'self'; unsynced: number } | { kind: 'others' };

const deviceName = (s: DeviceSession) => displayDevice(s.device.trim()) || securityCopy['sessions.item.unknownDevice'];

/**
 * Settings › Security › Where you're signed in (contract, Phase 4 › Sessions): every live session,
 * this phone first, then the others most recently active first, with Sign out on each and
 * "Sign out everywhere else". Each sign-out asks first and says what it does. This phone's own
 * Sign out is the normal sign-out (outbox kept).
 * A 404 (already gone) just reads the list again; a 429 says to try again later.
 */
export function SessionsScreen() {
  const { t } = useTheme();
  const db = useOptionalDb();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let alive = true;
    fetchSessions()
      .then((sessions) => alive && setLoad({ state: 'ready', sessions }))
      .catch(() => alive && setLoad({ state: 'error' }));
    return () => {
      alive = false;
    };
  }, [tick]);

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    try {
      const done = await action();
      setConfirm(null);
      if (done) setToast(done);
      reload();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // Already signed out (or gone): the list is stale, so read it again
        setConfirm(null);
        reload();
      } else {
        setError(securityErrorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const signOutSelf = async () => {
    setBusy(true);
    try {
      forgetPhotoRows(db);
      await signOut();
      // The gate routes to sign-in.
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const onConfirm = () => {
    if (!confirm) return;
    if (confirm.kind === 'self') return void signOutSelf();
    if (confirm.kind === 'one') {
      const { session } = confirm;
      return void run(async () => {
        await signOutSession(session.id);
        return sfmt('sessions.signedOut', { device: deviceName(session) });
      });
    }
    return void run(async () => {
      const n = await signOutOtherSessions();
      return n === 1 ? securityCopy['sessions.signOutOthers.doneOne'] : sfmt('sessions.signOutOthers.done', { n });
    });
  };

  const sessions = load.state === 'ready' ? load.sessions : null;
  const others = sessions?.filter((s) => !s.current) ?? [];

  const photoCount = confirm?.kind === 'self' ? bodyPhotoCount() : 0;
  const sheet = confirm ? (
    <Sheet onDismiss={() => (busy ? undefined : setConfirm(null))}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {confirm.kind === 'others'
          ? securityCopy['sessions.signOutOthers.confirm.title']
          : confirm.kind === 'one'
            ? sfmt('sessions.signOut.confirm.title', { device: deviceName(confirm.session) })
            : 'Sign out?'}
      </Text>
      {confirm.kind === 'others' ? (
        <Text style={[body, { color: t.muted }]}>{securityCopy['sessions.signOutOthers.confirm.body']}</Text>
      ) : confirm.kind === 'one' ? (
        <Text style={[body, { color: t.muted }]}>{securityCopy['sessions.signOut.confirm.body']}</Text>
      ) : confirm.unsynced > 0 ? (
        // The same note as Settings › Sign out: unsynced entries stay on this phone
        <View accessible accessibilityRole="alert" style={[styles.warn, { backgroundColor: t.surface2 }]}>
          <Icon name="cloud_off" size={20} color={t.gold} />
          <Text style={[body, { color: t.text, flex: 1 }]}>
            {`${unsyncedPhrase(confirm.unsynced)}. ${confirm.unsynced === 1 ? "It's" : "They're"} kept on this device until you sign in again.`}
          </Text>
        </View>
      ) : null}
      {confirm.kind === 'self' && photoCount > 0 ? (
        // Progress photos never outlive a sign-out (P10 S5), as in Settings › Sign out
        <View accessible accessibilityRole="alert" testID="signout-photos-warning" style={[styles.warn, { backgroundColor: t.surface2 }]}>
          <Icon name="photo_library" size={20} color={t.gold} />
          <Text style={[body, { color: t.text, flex: 1 }]}>{pfmt(photoCopy.signOutWarning, { count: photoCount })}</Text>
        </View>
      ) : null}
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[label, { color: t.text }]}>
          {error}
        </Text>
      ) : null}
      <View style={{ gap: 8 }}>
        <Button
          title={confirm.kind === 'others' ? securityCopy['sessions.signOutOthers.confirm.ok'] : securityCopy['sessions.signOut']}
          busy={busy}
          onPress={onConfirm}
        />
        <Button
          variant="plain"
          title={securityCopy['sessions.signOutOthers.confirm.cancel']}
          disabled={busy}
          onPress={() => setConfirm(null)}
        />
      </View>
    </Sheet>
  ) : null;

  const ask = (c: Confirm) => {
    setError(null);
    setConfirm(c);
  };

  return (
    <SettingsScreen
      title={securityCopy['sessions.title']}
      overlay={
        <>
          {sheet}
          <Toast message={toast} onHide={() => setToast(null)} />
        </>
      }
    >
      <Text style={[body, { color: t.muted, paddingHorizontal: 6 }]}>{securityCopy['sessions.help']}</Text>

      {load.state === 'loading' ? (
        <Text style={[label, { color: t.muted, paddingHorizontal: 6 }]}>Loading…</Text>
      ) : load.state === 'error' ? (
        <View testID="sessions-error" style={{ gap: 8 }}>
          <Text style={[body, { color: t.text, paddingHorizontal: 6 }]}>{securityCopy['sessions.err.load']}</Text>
          <Button variant="secondary" icon="refresh" title={securityCopy['sessions.retry']} onPress={reload} />
        </View>
      ) : null}

      {sessions ? (
        <>
          <Section>
            {sessions.map((s, i) => (
              <SessionRow
                key={s.id}
                session={s}
                last={i === sessions.length - 1}
                disabled={busy}
                onSignOut={() =>
                  ask(s.current ? { kind: 'self', unsynced: db ? unsyncedCounts(db).total : 0 } : { kind: 'one', session: s })
                }
              />
            ))}
          </Section>
          {error && !confirm ? (
            <Text accessibilityLiveRegion="polite" style={[label, { color: t.text, paddingHorizontal: 6 }]}>
              {error}
            </Text>
          ) : null}
          {others.length === 0 ? (
            <Text testID="sessions-none" style={[label, { color: t.muted, paddingHorizontal: 6 }]}>
              {securityCopy['sessions.none']}
            </Text>
          ) : (
            <Button
              variant="secondary"
              icon="logout"
              title={securityCopy['sessions.signOutOthers']}
              disabled={busy}
              onPress={() => ask({ kind: 'others' })}
            />
          )}
        </>
      ) : null}
    </SettingsScreen>
  );
}

function SessionRow({
  session,
  last,
  disabled,
  onSignOut,
}: {
  session: DeviceSession;
  last: boolean;
  disabled: boolean;
  onSignOut: () => void;
}) {
  const { t } = useTheme();
  // Large text on a narrow screen: Sign out goes under the device, so the name keeps the width
  const { width, fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.5 && width < 600;
  const name = deviceName(session);
  const sub = session.current
    ? securityCopy['sessions.item.current']
    : sfmt('sessions.item.sub', { time: relativeWhen(session.lastActiveAt, now()) });
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${securityCopy['sessions.signOut']}, ${name}`}
      disabled={disabled}
      onPress={onSignOut}
      style={({ pressed }) => [styles.signOut, stacked && styles.signOutStacked, { opacity: pressed ? 0.85 : 1 }]}
    >
      <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{securityCopy['sessions.signOut']}</Text>
    </Pressable>
  );
  return (
    <View
      testID={`session-${session.id}`}
      style={[styles.item, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }]}
    >
      <View style={styles.row}>
        <Icon name={session.current ? 'smartphone' : 'devices'} size={22} color={t.text} />
        <View style={{ flex: 1, gap: 2 }} accessible accessibilityLabel={`${name}. ${sub}`}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{name}</Text>
          <Text style={[caption, { color: t.muted }]}>{sub}</Text>
        </View>
        {stacked ? null : button}
      </View>
      {stacked ? button : null}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { paddingLeft: 18, paddingRight: 8, paddingVertical: 12, minHeight: 64, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  signOut: { minHeight: 48, minWidth: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  // Under the device name (icon 22 + gap 14), the label lined up with the name
  signOutStacked: { alignSelf: 'flex-start', marginLeft: 36 - 12 },
  warn: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: radii.md, alignItems: 'flex-start' },
});
