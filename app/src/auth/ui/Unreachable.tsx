import { useState } from 'react';

import { Text } from 'react-native';

import { pfmt, photoCopy } from '@/features/progress/body/photos/copy';
import { bodyPhotoCount } from '@/features/progress/body/photos/files';
import { useTheme } from '@/theme/ThemeProvider';
import { body } from '@/theme/type';
import { signOut } from '../client';
import { refreshAuth } from '../state';
import { AuthScreen, Button, IconTile, Title } from './kit';

/** Launch with a token, no cached /api/me answer, and no server: nothing safe to show yet. */
export function Unreachable() {
  const { t } = useTheme();
  const [busy, setBusy] = useState(false);
  // Progress photos never outlive a sign-out (P10 S5): with photos on the phone, the first press
  // says so with the count, and a second signs out
  const [photos, setPhotos] = useState<number | null>(null);
  const askSignOut = () => {
    const n = bodyPhotoCount();
    if (n > 0 && photos === null) setPhotos(n);
    else void signOut();
  };
  const retry = async () => {
    setBusy(true);
    try {
      await refreshAuth();
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthScreen
      footer={
        <>
          {photos ? (
            <Text accessibilityRole="alert" testID="signout-photos-warning" style={[body, { color: t.text }]}>
              {pfmt(photoCopy.signOutWarning, { count: photos })}
            </Text>
          ) : null}
          <Button variant="plain" icon="logout" title={photos ? photoCopy.signOutAnyway : 'Sign out'} onPress={askSignOut} />
        </>
      }
    >
      <IconTile name="cloud_off" />
      <Title sub="Nokaru checks your account with the server once before it opens. Check your connection, then try again.">
        {"Can't reach the server"}
      </Title>
      <Button title="Retry" icon="refresh" busy={busy} onPress={() => void retry()} />
    </AuthScreen>
  );
}
