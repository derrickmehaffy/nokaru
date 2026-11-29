import { Text } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { body } from '@/theme/type';
import type { AuthErrorKind } from '../client';
import { Banner, Button } from './kit';
import { AUTH_MESSAGES, OFFLINE_DETAIL } from './messages';

/** The generic error banner. Offline gets its own title, a hint and a Retry button. */
export function ErrorBanner({ kind, onRetry }: { kind: AuthErrorKind; onRetry?: () => void }) {
  const { t } = useTheme();
  if (kind === 'offline') {
    return (
      <Banner
        icon="cloud_off"
        title={AUTH_MESSAGES.offline}
        action={onRetry ? <Button variant="secondary" icon="refresh" title="Retry" onPress={onRetry} /> : null}
      >
        <Text style={[body, { color: t.muted }]}>{OFFLINE_DETAIL}</Text>
      </Banner>
    );
  }
  return <Banner>{AUTH_MESSAGES[kind]}</Banner>;
}
