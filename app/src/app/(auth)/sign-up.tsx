import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';

import { AuthError, signUp, type AuthErrorKind } from '@/auth/client';
import { allMet, looksLikeEmail, passwordRules } from '@/auth/password';
import { SignUpAside } from '@/auth/ui/aside';
import { ErrorBanner } from '@/auth/ui/ErrorBanner';
import { AuthScreen, BrandMark, Button, Checklist, Field, FooterPrompt, Note, Title, useWide } from '@/auth/ui/kit';
import { AUTH_MESSAGES } from '@/auth/ui/messages';

export default function SignUp() {
  const router = useRouter();
  const wide = useWide();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthErrorKind | null>(null);

  const rules = passwordRules(password, { email, name });
  const ready = name.trim().length > 0 && looksLikeEmail(email) && allMet(rules);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signUp({ name, email, password });
      // Same answer for new and existing addresses: always "Check your email".
      router.push({ pathname: '/check-email', params: { email: email.trim() } });
    } catch (e) {
      setError(e instanceof AuthError ? e.kind : 'server');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreen
      aside={<SignUpAside />}
      footer={<FooterPrompt prompt="Have an account?" action="Sign in" onPress={() => router.replace('/login')} />}
    >
      <View style={{ gap: 18 }}>
        {wide ? null : <BrandMark size={40} />}
        <Title sub={wide ? "Name, email and a password. That's all." : 'Your log lives on this server, not with us.'}>
          Create account
        </Title>
      </View>
      {error && error !== 'invalidInput' && error !== 'weakPassword' && error !== 'passwordTooLong' ? (
        <ErrorBanner kind={error} onRetry={() => void submit()} />
      ) : null}
      <View style={{ gap: 18 }}>
        <Field label="Name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" autoCapitalize="words" />
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          inputMode="email"
          error={error === 'invalidInput' ? AUTH_MESSAGES.invalidInput : null}
        />
        <Field
          label="Password"
          password
          value={password}
          onChangeText={setPassword}
          autoComplete="new-password"
          textContentType="newPassword"
          active={password.length > 0}
          error={error === 'weakPassword' || error === 'passwordTooLong' ? AUTH_MESSAGES[error] : null}
        />
        <Checklist items={rules} />
        <Button title="Create account" disabled={!ready} busy={busy} onPress={() => void submit()} />
        <Note icon="how_to_reg">New accounts are approved by whoever runs this server.</Note>
      </View>
    </AuthScreen>
  );
}
