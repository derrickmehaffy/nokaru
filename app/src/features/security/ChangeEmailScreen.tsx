import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ApiError } from '@/api/client';
import { getMe } from '@/auth/client';
import { looksLikeEmail } from '@/auth/password';
import { Banner, Button, Field, TextLink } from '@/auth/ui/kit';
import { SettingsScreen } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { KeepAboveKeyboard } from '@/ui/keyboard';
import { requestEmailChange, securityErrorMessage } from './api';
import { securityCopy, sfmt } from './copy';

/** The server refuses addresses over 254 characters (contract, Phase 4 › Limits). */
export const EMAIL_MAX = 254;

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Settings › Security › Change email, step 1 (contract, Phase 4 › Change email):
 * `POST /api/auth/change-email { newEmail }` always answers `{status:true}`, so the screen never
 * says whether the address is free. It then asks the user to approve from their current inbox
 * (steps 2 and 3 are App Links: see EmailChangeLink).
 */
export function ChangeEmailScreen() {
  const { t } = useTheme();
  const [current, setCurrent] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let live = true;
    getMe()
      .then((m) => live && setCurrent(m.user.email))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const send = async () => {
    const next = value.trim();
    setError(null);
    if (!looksLikeEmail(next) || next.length > EMAIL_MAX) return setFieldError(securityCopy['email.err.invalid']);
    if (current && norm(next) === norm(current)) return setFieldError(securityCopy['email.err.same']);
    setFieldError(null);
    setBusy(true);
    try {
      await requestEmailChange(next);
      setSent(true);
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) setFieldError(securityCopy['email.err.invalid']);
      else setError(securityErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <SettingsScreen title={securityCopy['email.title']}>
        <View testID="email-step1" style={[styles.card, { backgroundColor: t.surface }]}>
          <Icon name="mark_email_unread" size={28} color={t.accent} />
          <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
            {securityCopy['email.step1.title']}
          </Text>
          <Text style={[body, { color: t.text }]}>{sfmt('email.step1.body', { current: current ?? '' })}</Text>
        </View>
        {error ? <Banner>{error}</Banner> : null}
        <TextLink title={busy ? `${securityCopy['email.resend']}…` : securityCopy['email.resend']} onPress={() => void (busy ? undefined : send())} />
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title={securityCopy['email.title']} keyboard>
      {current ? (
        <Text style={[body, { color: t.muted, paddingHorizontal: 6 }]}>{sfmt('email.current', { email: current })}</Text>
      ) : null}
      {error ? <Banner>{error}</Banner> : null}
      <Field
        label={securityCopy['email.new.label']}
        value={value}
        onChangeText={(v) => {
          setValue(v);
          if (fieldError) setFieldError(null);
        }}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
        inputMode="email"
        returnKeyType="send"
        onSubmitEditing={() => void send()}
        error={fieldError}
      />
      <KeepAboveKeyboard testID="email-submit-wrap">
        <Button title={securityCopy['email.submit']} icon="send" disabled={!value.trim()} busy={busy} onPress={() => void send()} />
      </KeepAboveKeyboard>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10, padding: 18, borderRadius: radii.lg },
});
