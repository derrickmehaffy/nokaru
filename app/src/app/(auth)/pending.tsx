import { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { signOut } from '@/auth/client';
import { refreshAuth, useAuth } from '@/auth/state';
import { AuthScreen, BrandMark, Button, Note, SectionLabel, TextLink, Title, useWide } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';

const STEPS = [
  { icon: 'check_circle', filled: true, title: 'Email verified', sub: null, state: 'Done' },
  { icon: 'hourglass_top', filled: false, title: 'Account approved', sub: 'Usually by the person who told you about Nokaru.', state: 'Waiting' },
  { icon: 'radio_button_unchecked', filled: false, title: 'Set up your targets', sub: 'About two minutes: height, goal, steps.', state: 'Next' },
] as const;

export default function Pending() {
  const { t } = useTheme();
  const router = useRouter();
  const wide = useWide();
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const offline = useAuth((s) => s.offline);

  // Coming back to the app checks again (approval happens in the admin).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshAuth();
    });
    return () => sub.remove();
  }, []);

  const checkAgain = async () => {
    setBusy(true);
    try {
      await refreshAuth();
      setChecked(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreen
      footer={
        <View style={{ gap: 4 }}>
          <Button title="Check again" icon="refresh" busy={busy} onPress={() => void checkAgain()} />
          <Button variant="plain" icon="logout" title="Sign out" onPress={() => void signOut()} />
        </View>
      }
    >
      <View style={{ gap: 18 }}>
        <BrandMark size={wide ? 48 : 40} />
        <Title sub="Your email is verified. Whoever runs this server approves new accounts before they can log anything. Nothing to do on your side.">
          Waiting for approval
        </Title>
      </View>
      <View style={{ gap: 10 }}>
        <SectionLabel>What happens next</SectionLabel>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          {STEPS.map((s, i) => (
            <View
              key={s.title}
              accessible
              accessibilityLabel={`${s.title}: ${s.state}.${s.sub ? ` ${s.sub}` : ''}`}
              style={[styles.row, i > 0 && { borderTopColor: t.border, borderTopWidth: StyleSheet.hairlineWidth }]}
            >
              <Icon name={s.icon} filled={s.filled} color={s.state === 'Done' ? t.accent : s.state === 'Waiting' ? t.text : t.muted} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{s.title}</Text>
                {s.sub ? <Text style={[label, { color: t.muted }]}>{s.sub}</Text> : null}
              </View>
              <Text style={[caption, { fontFamily: fonts.body600, color: s.state === 'Done' ? t.accent : s.state === 'Waiting' ? t.text : t.muted }]}>
                {s.state}
              </Text>
            </View>
          ))}
        </View>
      </View>
      <Note icon="sync">This screen checks again each time you come back to the app.</Note>
      {checked ? (
        <Text accessibilityLiveRegion="polite" style={[body, { color: t.muted, textAlign: 'center' }]}>
          {offline ? "Can't reach the server. Try again in a moment." : 'Still waiting. Check again later.'}
        </Text>
      ) : null}
      <TextLink title="Delete account" onPress={() => router.push('/settings/delete-account')} align="center" />
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, paddingHorizontal: 18, paddingVertical: 4 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 14, paddingVertical: 16 },
});
