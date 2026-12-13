import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { EmailChangeLink } from '../../features/security/EmailChangeLink';
import { decodeEmailLinkPayload, emailLinkInfo } from '../../features/security/emailLink';
import { AuthError, resendVerification, verifyEmail, type AuthErrorKind } from '../client';
import { looksLikeEmail } from '../password';
import { useAuth } from '../state';
import { ErrorBanner } from './ErrorBanner';
import { AuthScreen, Banner, BrandMark, Button, Field, TextLink, Title } from './kit';

/**
 * The verification link target. Works signed out (the gate lets these routes
 * through). Nothing is called until "Verify email" is tapped (SEC-019).
 * 200 → remember "email verified" and let the gate route (sign-in when signed out); verifying never signs anyone in, and the app holds no
 * password to sign in with. Signed out, sign-in opens with the link's address already typed (UI/UX
 * deep dive): read from the token for display only, like the rest of this screen (SEC-019). 401 INVALID_TOKEN → expired copy with a resend.
 */
export default function VerifyEmail() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  // The same link path serves a change of email (phase 4): its token's payload says which
  // step. Read for display only; a sign-up link (or anything unreadable) keeps today's path.
  const info = emailLinkInfo(typeof token === 'string' ? token : null);
  // Keyed by the token: a second link opened while this screen is up (expo-router keeps the
  // same screen and only changes its params) starts fresh, never with the last link's result.
  if (token && info.kind !== 'signUp') return <EmailChangeLink key={token} token={token} info={info} />;
  return <SignUpVerifyEmail key={token ?? ''} token={token} />;
}

function SignUpVerifyEmail({ token }: { token?: string }) {
  const router = useRouter();
  // SEC-019: a link only navigates. Any app can open a nokaru:// link, and an explicit
  // intent with an https URL looks just like a verified App Link, so every entry waits
  // for a tap on "Verify email" before the call.
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<AuthErrorKind | null>(token ? null : 'invalidToken');
  const [attempt, setAttempt] = useState(0);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendError, setResendError] = useState<AuthErrorKind | null>(null);

  useEffect(() => {
    if (!token || !confirmed) return;
    let live = true;
    verifyEmail(token).then(
      () => {
        if (!live) return;
        useAuth.setState({ notice: 'emailVerified' });
        const email = verifiedEmailOf(token);
        if (email && useAuth.getState().status === 'signedOut') router.replace({ pathname: '/login', params: { email } });
        else router.replace('/');
      },
      (e: unknown) => {
        if (live) setError(e instanceof AuthError ? e.kind : 'server');
      },
    );
    return () => {
      live = false;
    };
  }, [token, confirmed, attempt, router]);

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
        {error === 'invalidToken' ? (
          <Title>Link expired</Title>
        ) : confirmed ? (
          <Title sub="One moment.">Verifying your email</Title>
        ) : (
          <Title sub="Tap the button to verify your address.">Verify your email</Title>
        )}
      </View>
      {!confirmed && error !== 'invalidToken' ? (
        <Button title="Verify email" icon="mark_email_read" onPress={() => setConfirmed(true)} />
      ) : error === 'invalidToken' ? (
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

/** The address a sign-up link was sent to, for prefilling sign-in only; null when it isn't one. */
export function verifiedEmailOf(token: string | null | undefined): string | null {
  const email = decodeEmailLinkPayload(token)?.email;
  return typeof email === 'string' && looksLikeEmail(email) ? email.trim() : null;
}
