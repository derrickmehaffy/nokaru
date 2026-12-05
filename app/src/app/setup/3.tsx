import { StyleSheet, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';

import { Banner, Button } from '@/auth/ui/kit';
import { RemindersRows } from '@/features/reminders/RemindersRows';
import { reminderCopy } from '@/features/reminders/copy';
import { useFinishSetup } from '@/setup/finish';
import { SetupScreen, SquareBack, StepProgress, StepTitle, useSetupLayout } from '@/setup/ui';
import { aboutYouComplete, useSetupDraft, weightsComplete } from '@/state/setupDraft';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Setup's last step, optional (Setup5 mockup): the two reminders, both off unless turned on
 * here. Finish saves the profile (useFinishSetup); a refused field goes back to step 2.
 */
export default function SetupReminders() {
  const { t } = useTheme();
  const router = useRouter();
  const { wide } = useSetupLayout();
  const draft = useSetupDraft();
  const { save, saved, finish } = useFinishSetup();

  // Saved: the gate is routing to the tabs and the draft is being cleared.
  if (saved) return <View style={{ flex: 1, backgroundColor: t.bg }} />;
  // An earlier step isn't done (e.g. the app restarted and the in-memory draft is gone).
  if (!aboutYouComplete(draft)) return <Redirect href="/setup/1" />;
  if (!weightsComplete(draft)) return <Redirect href="/setup/2" />;

  return (
    <SetupScreen
      testID="setup-3"
      actions={
        <View style={{ gap: 12 }}>
          {save === 'failed' ? (
            <Banner action={<Button variant="secondary" icon="refresh" title="Retry" onPress={() => void finish()} />}>
              Couldn’t save. Try again.
            </Banner>
          ) : null}
          <View style={styles.actions}>
            <SquareBack onPress={() => (router.canGoBack() ? router.back() : router.replace('/setup/2'))} />
            <View style={{ flex: 1 }}>
              <Button title="Finish" busy={save === 'saving'} onPress={() => void finish()} />
            </View>
          </View>
        </View>
      }
    >
      <StepProgress step={3} optional />
      <StepTitle big={wide} title={reminderCopy['setup.title']} sub={reminderCopy['setup.sub']} />
      <RemindersRows setup />
    </SetupScreen>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: 10, alignItems: 'center' },
});
