import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { AuthError, resendVerification, type AuthErrorKind } from '@/auth/client';
import { ErrorBanner } from '@/auth/ui/ErrorBanner';
import { AuthScreen, BackButton, Button, FooterPrompt, IconTile, TextLink, Title } from '@/auth/ui/kit';
import { formatSeconds, RESEND_COOLDOWN_S, useCountdown } from '@/auth/ui/useCountdown';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';

const FACTS = [
  { icon: 'timer', text: 'The link works for 1 hour.' },
  { icon: 'devices', text: 'You can open it on any device.' },
  { icon: 'error', text: 'Not there after a minute? Check spam.' },
];

export default function CheckEmail() {
  const { t } = useTheme();
  const router = useRouter();
  const { email = '' } = useLocalSearchParams<{ email?: string }>();
  // A link was just sent (or not, for an existing address; the screen is the same).
  const { remaining, start } = useCountdown(RESEND_COOLDOWN_S);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthErrorKind | null>(null);
  const [resent, setResent] = useState(false);

  const resend = async () => {
    setBusy(true);
    setError(null);
    try {
      await resendVerification(email);
      setResent(true);
      start(RESEND_COOLDOWN_S);
    } catch (e) {
      setError(e instanceof AuthError ? e.kind : 'server');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreen
      footer={
        <View>
          <FooterPrompt prompt="Wrong address?" action="Change it" onPress={() => router.back()} />
          <FooterPrompt prompt="Verified it?" action="Sign in" onPress={() => router.replace({ pathname: '/login', params: { email } })} />
        </View>
      }
    >
      <BackButton />
      <IconTile name="mark_email_unread" />
      <Title
        sub={
          <>
            We sent a link to <Text style={{ color: t.text, fontFamily: fonts.body600 }}>{email || 'your address'}</Text>
            . Open it to verify your address, then come back here.
          </>
        }
      >
        Check your email
      </Title>
      <View style={[styles.card, { backgroundColor: t.surface }]}>
        {FACTS.map((f, i) => (
          <View key={f.icon} style={[styles.row, i > 0 && { borderTopColor: t.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
            <Icon name={f.icon} size={20} color={t.muted} />
            <Text style={[body, { color: t.text, flex: 1 }]}>{f.text}</Text>
          </View>
        ))}
      </View>
      {error ? <ErrorBanner kind={error} onRetry={() => void resend()} /> : null}
      {resent && !error ? (
        <Text accessibilityLiveRegion="polite" style={[body, { color: t.muted }]}>
          Sent again. It can take a minute to arrive.
        </Text>
      ) : null}
      <View style={{ gap: 10 }}>
        <Button title="Open email app" icon="open_in_new" onPress={() => void Linking.openURL('mailto:').catch(() => undefined)} />
        <Button
          variant="secondary"
          icon="schedule"
          title={remaining > 0 ? 'Resend in' : 'Resend link'}
          detail={remaining > 0 ? formatSeconds(remaining) : undefined}
          disabled={remaining > 0 || !email}
          busy={busy}
          onPress={() => void resend()}
        />
      </View>
      {email ? null : <TextLink title="Back to sign in" onPress={() => router.replace('/login')} align="center" />}
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, paddingHorizontal: 18, paddingVertical: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, minHeight: 48 },
});
