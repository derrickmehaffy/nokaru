import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { AuthError } from '@/auth/client';
import { MAX_PASSWORD_LENGTH } from '@/auth/password';
import { changePassword, SERVER_MIN_PASSWORD_LENGTH } from '@/auth/twoStep';
import { Banner, Button, Field } from '@/auth/ui/kit';
import { SettingsScreen } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { KeepAboveKeyboard } from '@/ui/keyboard';
import { securityErrorMessage } from './api';
import { securityCopy, sfmt, SHOW_APPS_DISCONNECTED } from './copy';
import { SECURITY_PATH } from './SecurityScreen';

const n = SERVER_MIN_PASSWORD_LENGTH;

/**
 * Settings › Security › Password (contract, Phase 4 › Change password): `POST change-password
 * { currentPassword, newPassword }` with Bearer. The answer's new token is swapped in before any
 * other request goes out; every other device is signed out (said so after). Only the rule the
 * server enforces is stated: at least {n} characters.
 * The "connected apps were disconnected" line stays off until MCP is deployed (SHOW_APPS_DISCONNECTED).
 */
export function ChangePasswordScreen() {
  const { t } = useTheme();
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const nextRef = useRef<TextInputInstance>(null);
  const [currentError, setCurrentError] = useState<string | null>(null);
  const [nextError, setNextError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (busy || !current || !next) return;
    setError(null);
    setCurrentError(null);
    if (next.length < n) return setNextError(sfmt('password.err.short', { n }));
    if (next.length > MAX_PASSWORD_LENGTH) return setNextError(securityCopy['password.err.long']);
    setNextError(null);
    setBusy(true);
    try {
      await changePassword(current, next);
      setCurrent('');
      setNext('');
      setDone(true);
    } catch (e) {
      if (e instanceof AuthError && e.kind === 'wrongPassword') setCurrentError(securityCopy['password.err.current']);
      else if (e instanceof AuthError && (e.kind === 'weakPassword' || e.kind === 'passwordTooLong')) {
        setNextError(securityErrorMessage(e));
      } else setError(securityErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <SettingsScreen title={securityCopy['password.title']}>
        <View testID="password-done" style={[styles.card, { backgroundColor: t.surface }]}>
          <Icon name="check_circle" size={28} color={t.accent} />
          <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
            {securityCopy['password.done']}
          </Text>
          <Text style={[body, { color: t.text }]}>{securityCopy['password.done.othersSignedOut']}</Text>
          {SHOW_APPS_DISCONNECTED ? (
            <Text style={[body, { color: t.text }]}>{securityCopy['password.done.appsDisconnected']}</Text>
          ) : null}
        </View>
        <Button title={securityCopy['email.link.done']} onPress={() => router.replace(SECURITY_PATH as Href)} />
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title={securityCopy['password.title']} keyboard>
      {error ? <Banner>{error}</Banner> : null}
      <Field
        testID="password-current"
        label={securityCopy['password.current.label']}
        password
        value={current}
        onChangeText={(v) => {
          setCurrent(v);
          if (currentError) setCurrentError(null);
        }}
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="next"
        // Next moves to the new password with the keyboard still up
        submitBehavior="submit"
        onSubmitEditing={() => nextRef.current?.focus()}
        error={currentError}
      />
      <View style={{ gap: 6 }}>
        <Field
          ref={nextRef}
          testID="password-new"
          label={securityCopy['password.new.label']}
          password
          value={next}
          onChangeText={(v) => {
            setNext(v);
            if (nextError) setNextError(null);
          }}
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          error={nextError}
        />
        {nextError ? null : (
          <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{sfmt('password.new.help', { n })}</Text>
        )}
      </View>
      <KeepAboveKeyboard testID="password-submit-wrap">
        <Button
          title={securityCopy['password.submit']}
          disabled={!current || !next}
          busy={busy}
          onPress={() => void submit()}
        />
      </KeepAboveKeyboard>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10, padding: 18, borderRadius: radii.lg },
});
