import { useState } from 'react';

import { signOut } from '../client';
import { refreshAuth } from '../state';
import { AuthScreen, Button, IconTile, Title } from './kit';

/** Launch with a token, no cached /api/me answer, and no server: nothing safe to show yet. */
export function Unreachable() {
  const [busy, setBusy] = useState(false);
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
      footer={<Button variant="plain" icon="logout" title="Sign out" onPress={() => void signOut()} />}
    >
      <IconTile name="cloud_off" />
      <Title sub="Nokaru checks your account with the server once before it opens. Check your connection, then try again.">
        {"Can't reach the server"}
      </Title>
      <Button title="Retry" icon="refresh" busy={busy} onPress={() => void retry()} />
    </AuthScreen>
  );
}
