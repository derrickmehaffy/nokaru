/** Settings › Connections › Health Connect: the connection in one line; opens its screen. */
import { useRouter, type Href } from 'expo-router';

import { Row } from '@/features/settings/ui';
import { connectionLine, useHealthConnection } from './connect';
import { healthCopy } from './copy';

export function HealthConnectRow({ last }: { last?: boolean }) {
  const router = useRouter();
  // Health Connect is only asked once the phone was connected: an unconnected row needs no answer
  const conn = useHealthConnection({ probe: 'whenConnected' });
  return (
    <Row
      testID="health-connect-row"
      icon="favorite"
      title={healthCopy['health.title']}
      sub={connectionLine(conn.kind, conn.lastSyncAt)}
      onPress={() => router.push('/settings/health' as Href)}
      last={last}
    />
  );
}
