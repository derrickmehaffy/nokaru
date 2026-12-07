import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';

import { AuthError, resendVerification, signIn, type AuthErrorKind } from '@/auth/client';
import { looksLikeEmail } from '@/auth/password';
import { hasSignedInBefore, LOCKOUT_MS, useAuth } from '@/auth/state';
import { LoginAside } from '@/auth/ui/aside';
import { ErrorBanner } from '@/auth/ui/ErrorBanner';
import {
  AuthScreen,
  Banner,
  BrandMark,
  Button,
  Field,
  FooterPrompt,
  OrDivider,
  TextLink,
  Title,
  useWide,
} from '@/auth/ui/kit';
import { AUTH_MESSAGES } from '@/auth/ui/messages';
import { formatSeconds, useCountdown } from '@/auth/ui/useCountdown';
import { photoCopy } from '@/features/progress/body/photos/copy';
import { photosRemovedNotice } from '@/features/progress/body/photos/files';
import { useSession } from '@/state/session';
import { KeepAboveKeyboard, KeyboardGroup } from '@/ui/keyboard';

const norm = (s: string) => s.trim().toLowerCase();

export default function Login() {
  const router = useRouter();
  const wide = useWide();
  const params = useLocalSearchParams<{ email?: string }>();
  // First run (nobody has signed in on this install): plain "Sign in", never "Welcome back" or
  // "Session expired" (a 401 before any account, such as a wrong password, isn't an expired session).
  const [returning] = useState(hasSignedInBefore);
  const expired = useSession((s) => s.expired) && returning;
  const notice = useAuth((s) => s.notice);
  const lockout = useAuth((s) => s.lockout);
  const setLockout = useAuth((s) => s.setLockout);

  const [email, setEmail] = useState(params.email ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthErrorKind | null>(null);
  const { remaining, startUntil } = useCountdown();

  // Lockout applies to the address that got ACCOUNT_LOCKED, for 15 minutes.
  const lockedUntil = lockout && lockout.email === norm(email) ? lockout.until : 0;
  useEffect(() => {
    if (lockedUntil) startUntil(lockedUntil);
  }, [lockedUntil, startUntil]);
  const locked = lockedUntil > 0 && remaining > 0;
  useEffect(() => {
    if (lockedUntil && remaining === 0 && Date.now() >= lockedUntil) setLockout(null);
  }, [lockedUntil, remaining, setLockout]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await signIn(email, password);
      // Two-step sign-in is on: the code comes next. Otherwise the gate routes by role.
      if (result === 'twoStep') {
        setPassword('');
        router.push('/two-step' as Href);
      }
    } catch (e) {
      const kind = e instanceof AuthError ? e.kind : 'server';
      if (kind === 'locked') {
        setLockout({ email: norm(email), until: Date.now() + LOCKOUT_MS });
        setPassword('');
      }
      setError(kind);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    try {
      await resendVerification(email);
    } catch {
      // Same screen either way: the check-email screen offers another resend.
    }
    router.push({ pathname: '/check-email', params: { email: email.trim() } });
  };

  const toForgot = () =>
    router.push({ pathname: '/forgot', params: looksLikeEmail(email) ? { email: email.trim() } : {} });

  let banner = null;
  if (locked) {
    banner = (
      <Banner tone="warning" icon="lock_clock" action={<TextLink title="Reset password" onPress={toForgot} align="flex-start" />}>
        {AUTH_MESSAGES.locked}
      </Banner>
    );
  } else if (error === 'notVerified') {
    banner = (
      <Banner icon="mark_email_unread" action={<TextLink title="Send a new link" onPress={() => void resend()} align="flex-start" />}>
        {AUTH_MESSAGES.notVerified}
      </Banner>
    );
  } else if (error && error !== 'locked') {
    banner = <ErrorBanner kind={error} onRetry={() => void submit()} />;
  } else if (notice === 'guardError') {
    banner = <ErrorBanner kind="localCheck" onRetry={() => void submit()} />;
  } else if (notice === 'accountDeleted') {
    banner = <Banner tone="info" icon="check_circle">Your account has been deleted.</Banner>;
  } else if (notice === 'passwordChanged') {
    banner = <Banner tone="info" icon="check_circle">Password changed, sign in again</Banner>;
  } else if (notice === 'passwordSignInRequired') {
    banner = <Banner tone="info" icon="password">{AUTH_MESSAGES.passwordSignInRequired}</Banner>;
  } else if (notice === 'twoStepRestart') {
    banner = <Banner tone="info" icon="password">{AUTH_MESSAGES.challengeExpired}</Banner>;
  } else if (notice === 'twoFactorRequired') {
    banner = <Banner tone="info" icon="password">{AUTH_MESSAGES.twoFactorRequired}</Banner>;
  } else if (notice === 'emailVerified') {
    banner = <Banner tone="info" icon="check_circle">Email verified, sign in</Banner>;
  } else if (expired) {
    banner = <Banner tone="info" icon="schedule">Session expired, sign in again</Banner>;
  }

  // A 401 or a reset password removed this phone's progress photos (PM ruling on #475): said once
  const [photosRemoved] = useState(photosRemovedNotice);

  return (
    <AuthScreen
      aside={<LoginAside />}
      footer={
        <FooterPrompt prompt="New here?" action="Create an account" onPress={() => router.push('/sign-up')} />
      }
    >
      <View style={{ gap: 18 }}>
        {wide ? null : <BrandMark size={72} />}
        {returning ? <Title sub="Sign in to pick up where you left off.">Welcome back</Title> : <Title>Sign in</Title>}
      </View>
      {banner}
      {photosRemoved ? (
        <Banner tone="info" icon="photo_library">
          {photoCopy.removedNotice}
        </Banner>
      ) : null}
      <KeyboardGroup testID="login-form" style={{ gap: 18 }}>
        <Field
          // Stable handles for the release smoke flows (e2e/smoke)
          testID="login-email"
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          inputMode="email"
          returnKeyType="next"
        />
        <View>
          <Field
            testID="login-password"
            label="Password"
            password
            value={password}
            onChangeText={setPassword}
            autoComplete="current-password"
            textContentType="password"
            placeholder={locked ? 'Password' : undefined}
            returnKeyType="go"
            onSubmitEditing={() => {
              if (!locked && email && password) void submit();
            }}
          />
          <TextLink title="Forgot password?" onPress={toForgot} align="flex-end" />
        </View>
        <KeepAboveKeyboard testID="login-submit-wrap">
          <Button
            title="Sign in"
            icon={locked ? 'lock' : undefined}
            detail={locked ? `· ${formatSeconds(remaining)}` : undefined}
            accessibilityLabel={locked ? `Sign in, locked for ${formatSeconds(remaining)}` : 'Sign in'}
            disabled={locked || !email.trim() || !password}
            busy={busy}
            onPress={() => void submit()}
          />
        </KeepAboveKeyboard>
        <OrDivider />
        <Button
          variant="secondary"
          icon="mail"
          title="Email me a code instead"
          onPress={() =>
            router.push({ pathname: '/code', params: looksLikeEmail(email) ? { email: email.trim() } : {} })
          }
        />
        <TextLink title="About this app" onPress={() => router.push('/settings/about')} align="center" />
      </KeyboardGroup>
    </AuthScreen>
  );
}
