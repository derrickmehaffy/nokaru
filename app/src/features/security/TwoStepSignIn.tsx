import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'expo-router';

import { AuthError } from '@/auth/client';
import { useAuth } from '@/auth/state';
import { verifySignInCode, type SignInCodeKind } from '@/auth/twoStep';
import { challengeEmail, clearChallenge, getChallenge } from '@/auth/twoStepChallenge';
import { ErrorBanner } from '@/auth/ui/ErrorBanner';
import { AuthScreen, BackButton, Banner, Button, Field, IconTile, TextLink, Title } from '@/auth/ui/kit';
import { KeepAboveKeyboard } from '@/ui/keyboard';
import { securityErrorMessage } from './api';
import { securityCopy } from './copy';

const APP_CODE = /^\d{6}$/;

/**
 * The second step of a password sign-in (contract, Phase 4 › Two-factor › Sign-in): a 6-digit
 * code from the authenticator app, or a backup code. The challenge cookie is in memory only
 * (auth/twoStepChallenge.ts). A wrong code gets a calm retry line; the 15-minute lockout its own
 * line; a challenge that expired (10 minutes) or ran out of tries goes back to the password
 * sign-in with a note.
 */
export function TwoStepSignIn() {
  const router = useRouter();
  const [kind, setKind] = useState<SignInCodeKind>('app');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const restart = useCallback(() => {
    const email = challengeEmail();
    clearChallenge();
    useAuth.setState({ notice: 'twoStepRestart' });
    router.replace({ pathname: '/login', params: email ? { email } : {} });
  }, [router]);

  // Opened without a live challenge (an app restart forgets it): sign in with the password again
  useEffect(() => {
    if (!getChallenge()) restart();
  }, [restart]);

  const ready = kind === 'app' ? APP_CODE.test(code) : code.trim().length > 0;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    setOffline(false);
    try {
      await verifySignInCode(kind, code);
      // The gate routes by role once the status changes.
    } catch (e) {
      if (e instanceof AuthError && e.kind === 'challengeExpired') return restart();
      if (e instanceof AuthError && e.kind === 'offline') setOffline(true);
      else if (e instanceof AuthError && e.kind === 'wrongTwoStepCode') {
        setError(kind === 'app' ? securityCopy['signin.code.wrong'] : securityCopy['signin.backup.wrong']);
      } else setError(securityErrorMessage(e));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const switchTo = (next: SignInCodeKind) => {
    setKind(next);
    setCode('');
    setError(null);
    setOffline(false);
  };

  const app = kind === 'app';
  return (
    <AuthScreen
      footer={
        <TextLink
          title={app ? securityCopy['signin.code.useBackup'] : securityCopy['signin.backup.useApp']}
          onPress={() => switchTo(app ? 'backup' : 'app')}
          align="center"
        />
      }
    >
      <BackButton />
      <IconTile name={app ? 'phonelink_lock' : 'key'} />
      <Title sub={app ? securityCopy['signin.code.body'] : securityCopy['signin.backup.body']}>
        {app ? securityCopy['signin.code.title'] : securityCopy['signin.backup.title']}
      </Title>
      {offline ? <ErrorBanner kind="offline" onRetry={() => void submit()} /> : null}
      {error ? <Banner>{error}</Banner> : null}
      <Field
        key={kind}
        testID="two-step-code"
        label={app ? securityCopy['signin.code.label'] : securityCopy['signin.backup.label']}
        value={code}
        onChangeText={(v) => setCode(app ? v.replace(/\D/g, '').slice(0, 6) : v.slice(0, 64))}
        keyboardType={app ? 'number-pad' : 'default'}
        inputMode={app ? 'numeric' : 'text'}
        autoCapitalize="none"
        autoComplete={app ? 'one-time-code' : 'off'}
        textContentType={app ? 'oneTimeCode' : 'none'}
        autoFocus
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
      />
      <KeepAboveKeyboard testID="two-step-submit-wrap">
        <Button title={securityCopy['signin.code.submit']} disabled={!ready} busy={busy} onPress={() => void submit()} />
      </KeepAboveKeyboard>
    </AuthScreen>
  );
}
