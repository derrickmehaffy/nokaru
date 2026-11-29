import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { AuthError, resendVerification, verifyEmail, type AuthErrorKind } from '../client';
import { looksLikeEmail } from '../password';
import { useAuth } from '../state';
import { ErrorBanner } from './ErrorBanner';
import { AuthScreen, Banner, BrandMark, Button, Field, TextLink, Title } from './kit';

/**
 * The verification link target. Works signed out (the gate lets these routes
 * through). 200 → remember "email verified" and let the gate route (sign-in
 * when signed out); verifying never signs anyone in, and the app holds no
 * password to sign in with. 401 INVALID_TOKEN → expired copy with a resend.
 */
export default function VerifyEmail() {
  const router = useRouter();
  const { token } = useLocalSearchParams<{ token?: string }>();
  const [error, setError] = useState<AuthErrorKind | null>(token ? null : 'invalidToken');
  const [attempt, setAttempt] = useState(0);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendError, setResendError] = useState<AuthErrorKind | null>(null);

  useEffect(() => {
    if (!token) return;
    let live = true;
    verifyEmail(token).then(
      () => {
        if (!live) return;
        useAuth.setState({ notice: 'emailVerified' });
        router.replace('/');
      },
      (e: unknown) => {
        if (live) setError(e instanceof AuthError ? e.kind : 'server');
      },
    );
    return () => {
      live = false;
    };
  }, [token, attempt, router]);

  const resend = useCallback(async () => {
    setBusy(true);
    setResendError(null);
    try {
      await resendVerification(email);
      router.replace({ pathname: '/check-email', params: { email: email.trim() } });
    } catch (e) {
      setResendError(e instanceof AuthError ? e.kind : 'server');
    } finally {
      setBusy(false);
    }
  }, [email, router]);

  return (
    <AuthScreen footer={<TextLink title="Back to sign in" onPress={() => router.replace('/login')} align="center" />}>
      <View style={{ gap: 18 }}>
        <BrandMark size={48} />
        <Title sub={error === 'invalidToken' ? undefined : 'One moment.'}>
          {error === 'invalidToken' ? 'Link expired' : 'Verifying your email'}
        </Title>
      </View>
      {error === 'invalidToken' ? (
        <>
          <Banner icon="link_off">This link has expired or was already used. Send a new one.</Banner>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
            inputMode="email"
          />
          {resendError ? <ErrorBanner kind={resendError} onRetry={() => void resend()} /> : null}
          <Button title="Send a new link" disabled={!looksLikeEmail(email)} busy={busy} onPress={() => void resend()} />
        </>
      ) : error ? (
        <ErrorBanner kind={error} onRetry={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }} />
      ) : null}
    </AuthScreen>
  );
}
