/**
 * Settings › Delete account: explain and ask for the password, then a separate
 * confirm step. No request goes out before "Delete my account". The password is
 * cleared from state as soon as the request finishes, whatever the answer.
 */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button, Field } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, title as titleStyle } from '@/theme/type';
import { useGymWriteState } from '@/features/health/gymWrite/store';
import { waterWrite, weightWrite } from '@/features/health/recordWrite/store';
import { Icon } from '@/ui/Icon';
import { deleteAccount, DELETE_FIELD_ERROR, DELETE_MESSAGES, DELETE_PASSWORD_MAX, type DeleteOutcome } from './deleteAccount';
import { SettingsScreen } from './ui';

export const DELETE_EXPLAINER =
  "Deleting your account removes all your entries, weights, workouts and meal photos from this server right away. It signs you out on every device. Usage counts are kept without anything that identifies you. This can't be undone.";

/** Shown when this phone saved gym sessions to Health Connect (gym.md, privacy): those go, the rest stay. */
export const DELETE_HC_LINE =
  'Nokaru tries to remove the gym sessions, weigh-ins and drinks this phone added to Health Connect. Anything else there stays, and you can delete it in Health Connect.';

type Step = 'password' | 'confirm';

export function DeleteAccountScreen() {
  const { t } = useTheme();
  const wrote = (s: { on: boolean; mine: Record<string, { v: number }> }) => s.on || Object.values(s.mine).some((e) => e.v > 0);
  const gymToHc = useGymWriteState(wrote);
  // #957: weigh-ins and drinks this phone wrote count too
  const weightToHc = weightWrite.use(wrote);
  const waterToHc = waterWrite.use(wrote);
  const savedToHc = gymToHc || weightToHc || waterToHc;
  const router = useRouter();
  const db = useDb();
  const [step, setStep] = useState<Step>('password');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<DeleteOutcome | null>(null);

  const tooLong = password.length > DELETE_PASSWORD_MAX;
  const fieldError = tooLong || outcome === 'invalid' ? DELETE_FIELD_ERROR : null;

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/settings'));

  const toConfirm = () => {
    if (!password || tooLong) return;
    setOutcome(null);
    setStep('confirm');
  };

  const confirmDelete = async () => {
    setBusy(true);
    let result: DeleteOutcome = 'server';
    try {
      result = await deleteAccount(db, password);
    } finally {
      // Whatever happened, the password doesn't outlive the request.
      setPassword('');
      setBusy(false);
    }
    // 'deleted' and 'signedOut' signed out locally: the gate routes to sign-in.
    if (result === 'deleted' || result === 'signedOut') return;
    setOutcome(result);
    setStep('password');
  };

  const message = outcome && outcome !== 'invalid' && outcome !== 'deleted' && outcome !== 'signedOut' ? DELETE_MESSAGES[outcome] : null;

  if (step === 'confirm') {
    return (
      <SettingsScreen title="Delete account">
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
            Delete your account?
          </Text>
          <View style={styles.line}>
            <Icon name="info" size={20} color={t.muted} />
            <Text style={[body, { color: t.text, flex: 1 }]}>{"This can't be undone."}</Text>
          </View>
        </View>
        <View style={{ gap: 10 }}>
          <Button title="Delete my account" icon="delete" busy={busy} onPress={() => void confirmDelete()} />
          <Button variant="plain" title="Cancel" disabled={busy} onPress={leave} />
        </View>
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title="Delete account">
      <Text style={[body, { color: t.text }]}>{DELETE_EXPLAINER}</Text>
      {savedToHc ? (
        <Text testID="delete-hc-line" style={[body, { color: t.text }]}>
          {DELETE_HC_LINE}
        </Text>
      ) : null}
      {message ? <Banner icon={outcome === 'offline' ? 'cloud_off' : undefined}>{message}</Banner> : null}
      <Field
        label="Password"
        password
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          if (outcome === 'invalid') setOutcome(null);
        }}
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="next"
        onSubmitEditing={toConfirm}
        error={fieldError}
      />
      <Text style={[body, { color: t.muted, fontFamily: fonts.body400 }]}>
        Enter your password to confirm it&apos;s you.
      </Text>
      <Button title="Continue" disabled={!password || tooLong} onPress={toConfirm} />
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, padding: 18, borderRadius: radii.lg },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
