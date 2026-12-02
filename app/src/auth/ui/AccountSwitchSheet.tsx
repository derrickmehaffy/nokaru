import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { pfmt, photoCopy } from '@/features/progress/body/photos/copy';
import { bodyPhotoCount } from '@/features/progress/body/photos/files';
import { signOut } from '../client';
import { discardOtherAccountData, useAuth } from '../state';
import { Button } from './kit';

export function accountSwitchMessage(pending: number): string {
  if (pending === 0) return 'This device has data from another account. Discard it to continue?';
  return pending === 1
    ? "1 entry from another account hasn't synced. Discard it to continue?"
    : `${pending} entries from another account haven't synced. Discard them to continue?`;
}

/**
 * Signed in as a different account while the previous one still has unsynced
 * ops. Discard wipes local data, outbox and sync state; Cancel signs out (the
 * ops stay for their own account).
 */
export function AccountSwitchSheet() {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const pending = useAuth((s) => s.accountSwitch?.pending ?? 0);
  const [busy, setBusy] = useState<'discard' | 'cancel' | null>(null);
  // Progress photos go either way (P10 S5): Discard wipes them, Cancel signs out
  const [photos] = useState(bodyPhotoCount);

  const run = async (which: 'discard' | 'cancel') => {
    setBusy(which);
    try {
      if (which === 'discard') await discardOtherAccountData();
      else await signOut();
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={[styles.scrim, { backgroundColor: t.bg }]}>
      <View
        accessibilityViewIsModal
        style={[styles.sheet, { backgroundColor: t.surface, paddingBottom: insets.bottom + 20 }]}
      >
        <View accessible accessibilityRole="alert" style={styles.message}>
          <Icon name="sync_problem" color={t.gold} />
          <Text style={[body, { color: t.text, flex: 1, fontFamily: fonts.body600 }]}>
            {accountSwitchMessage(pending)}
          </Text>
        </View>
        <Text style={[body, { color: t.muted }]}>
          {"It can't be mixed with this account. Cancel signs you out and keeps it for the other account."}
        </Text>
        {photos > 0 ? (
          <Text testID="switch-photos-warning" style={[body, { color: t.text }]}>
            {pfmt(photoCopy.switchWarning, { count: photos })}
          </Text>
        ) : null}
        <Button title="Discard" icon="delete" busy={busy === 'discard'} disabled={busy != null} onPress={() => void run('discard')} />
        <Button
          variant="secondary"
          title="Cancel"
          accessibilityLabel="Cancel and sign out"
          busy={busy === 'cancel'}
          disabled={busy != null}
          onPress={() => void run('cancel')}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { gap: 14, padding: 24, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg },
  message: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
});
