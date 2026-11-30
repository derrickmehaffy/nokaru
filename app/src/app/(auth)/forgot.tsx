import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { AuthError, requestReset, type AuthErrorKind } from '@/auth/client';
import { looksLikeEmail } from '@/auth/password';
import { ErrorBanner } from '@/auth/ui/ErrorBanner';
import { AuthScreen, BackButton, Button, Field, IconTile, SectionLabel, TextLink, Title } from '@/auth/ui/kit';
import { AUTH_MESSAGES } from '@/auth/ui/messages';
import { formatSeconds, RESEND_COOLDOWN_S, useCountdown } from '@/auth/ui/useCountdown';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { KeepAboveKeyboard } from '@/ui/keyboard';

export default function Forgot() {
  const { t } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<AuthErrorKind | null>(null);
  const { remaining, start } = useCountdown();

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await requestReset(email);
      // The same confirmation for every address (no hint whether it has an account).
      setSent(true);
      start(RESEND_COOLDOWN_S);
    } catch (e) {
      setError(e instanceof AuthError ? e.kind : 'server');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreen
      footer={<TextLink title="Back to sign in" onPress={() => router.replace('/login')} align="center" />}
    >
      <BackButton />
      <IconTile name="lock_reset" />
      <Title sub="Enter the email you sign in with. We'll send a link to set a new password.">Forgot password</Title>
      {error && error !== 'invalidInput' ? <ErrorBanner kind={error} onRetry={() => void send()} /> : null}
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
      <KeepAboveKeyboard testID="forgot-submit-wrap">
        <Button
          title={sent ? 'Send again' : 'Send reset link'}
          accessibilityLabel={sent ? 'Send again' : 'Send reset link'}
          disabled={!looksLikeEmail(email) || remaining > 0}
          busy={busy}
          onPress={() => void send()}
        />
      </KeepAboveKeyboard>
      {sent ? (
        <View style={{ gap: 10 }}>
          <SectionLabel>After you send</SectionLabel>
          <View
            testID="forgot-confirmation"
            accessibilityLiveRegion="polite"
            style={[styles.card, { backgroundColor: t.surfaceHi, borderColor: t.accentSoft }]}
          >
            <Icon name="mark_email_read" color={t.accent} />
            <View style={{ flex: 1, gap: 6 }}>
              <Text testID="forgot-confirmation-title" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
                {"If that email has an account, we've sent a link."}
              </Text>
              <Text style={[label, { color: t.muted }]}>
                {"It works for 1 hour. Check spam if it doesn't arrive in a minute."}
              </Text>
              {remaining > 0 ? (
                <View style={styles.resend}>
                  <Icon name="schedule" size={16} color={t.muted} />
                  <Text style={[caption, { color: t.muted }]}>Resend in</Text>
                  <Text style={[caption, { color: t.text, fontFamily: fonts.numeral600, fontVariant: ['tabular-nums'] }]}>
                    {formatSeconds(remaining)}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>
      ) : null}
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', gap: 12, padding: 18, borderRadius: radii.lg, borderWidth: 1 },
  resend: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
});
