/**
 * The Move tab's card for a start request by voice (mcp-voice-control.md §3): "Claude asked to start
 * your workout. Start?" One button, which runs the normal Start; "Not now" dismisses it. Either
 * deletes the request. Nothing starts without the tap.
 */
import { Pressable, Text } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { body, label } from '@/theme/type';
import { copy } from '../copy';
import { Card, GymButton, MIN_TARGET } from '../ui';
import type { StartRequest } from './startRequest';

export function StartRequestCard({ request, onStart, onDismiss }: { request: StartRequest; onStart: () => void; onDismiss: () => void }) {
  const { t } = useTheme();
  return (
    <Card testID="start-request">
      <Text style={[body, { color: t.text }]}>{copy[request.kind === 'repeat' ? 'live.start.askRepeat' : 'live.start.ask']}</Text>
      <GymButton testID="start-request-go" primary label={copy['live.start.go']} onPress={onStart} />
      <Pressable
        testID="start-request-dismiss"
        accessibilityRole="button"
        onPress={onDismiss}
        style={{ minHeight: MIN_TARGET, justifyContent: 'center', alignSelf: 'center', paddingHorizontal: 16 }}
      >
        <Text style={[label, { color: t.muted }]}>{copy['live.start.dismiss']}</Text>
      </Pressable>
    </Card>
  );
}
