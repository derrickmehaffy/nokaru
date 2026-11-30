import { useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { AuthError, resetPassword, type AuthErrorKind } from '@/auth/client';
import { allMet, passwordRules } from '@/auth/password';
import { ErrorBanner } from '@/auth/ui/ErrorBanner';
import { AuthScreen, Banner, BrandMark, Button, Checklist, Field, Note, TextLink, Title } from '@/auth/ui/kit';
import { AUTH_MESSAGES } from '@/auth/ui/messages';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts } from '@/theme/type';
import { KeepAboveKeyboard } from '@/ui/keyboard';

/**
 * Choose a new password. The reset token arrives as `?token=` (the App Link
 * `/api/auth/reset-password/<token>` and `nokaru://reset-password/<token>`
 * re-export this screen, so the token arrives as a route param); `email` is optional.
 */
export default function Reset() {
  const { t } = useTheme();
  const router = useRouter();
  const { token, email } = useLocalSearchParams<{ token?: string; email?: string }>();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthErrorKind | null>(null);

  const rules = [...passwordRules(password, { email }), { key: 'match' as const, label: 'Both fields match', met: password.length > 0 && password === confirm }];
  // Without a known email the "not your email" rule can only check what it has.
  const ready = !!token && allMet(rules);

  const submit = async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await resetPassword(token, password);
      // Every session was signed out, this one too: sign in again.
      router.replace('/login');
    } catch (e) {
      setError(e instanceof AuthError ? e.kind : 'server');
    } finally {
      setBusy(false);
    }
  };

  const toForgot = () => router.replace({ pathname: '/forgot', params: email ? { email } : {} });

  return (
    <AuthScreen footer={<TextLink title="Back to sign in" onPress={() => router.replace('/login')} align="center" />}>
      <View style={{ gap: 18 }}>
        <BrandMark size={48} />
        <Title
          sub={
            email ? (
              <>
                For <Text style={{ color: t.text, fontFamily: fonts.body600 }}>{email}</Text>. {"Pick something you don't use anywhere else."}
              </>
            ) : (
              "Pick something you don't use anywhere else."
            )
          }
        >
          New password
        </Title>
      </View>
      {!token ? (
        <Banner icon="link_off" action={<TextLink title="Ask for a new link" onPress={toForgot} align="flex-start" />}>
          This link is incomplete. Open the link from your email again.
        </Banner>
      ) : error === 'invalidToken' ? (
        <Banner icon="link_off" action={<TextLink title="Ask for a new link" onPress={toForgot} align="flex-start" />}>
          {AUTH_MESSAGES.invalidToken}
        </Banner>
      ) : error && error !== 'weakPassword' && error !== 'passwordTooLong' ? (
        <ErrorBanner kind={error} onRetry={() => void submit()} />
      ) : null}
      <Field
        label="New password"
        password
        value={password}
        onChangeText={setPassword}
        autoComplete="new-password"
        textContentType="newPassword"
        error={error === 'weakPassword' || error === 'passwordTooLong' ? AUTH_MESSAGES[error] : null}
      />
      <Field
        label="Confirm password"
        password
        value={confirm}
        onChangeText={setConfirm}
        autoComplete="new-password"
        textContentType="newPassword"
        active={confirm.length > 0}
      />
      <Checklist items={rules} />
      <Note icon="devices">This signs you out everywhere, this device too.</Note>
      <KeepAboveKeyboard testID="reset-submit-wrap">
        <Button title="Set new password" disabled={!ready} busy={busy} onPress={() => void submit()} />
      </KeepAboveKeyboard>
    </AuthScreen>
  );
}
