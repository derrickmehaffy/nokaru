/**
 * The one line before a system permission sheet (UX audit, owner-approved): why we ask, then
 * Continue (the system sheet comes next) or Not now (nothing asked). It sits in the screen's own flow,
 * never over it, and is only shown where the user is doing the thing it's for, never on a screen
 * that only shows past data.
 */
import { Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body } from '@/theme/type';

export const permissionReasonCopy = {
  continue: 'Continue',
  notNow: 'Not now',
};

export function PermissionReason({
  testID,
  line,
  busy,
  onContinue,
  onNotNow,
}: {
  testID: string;
  line: string;
  busy?: boolean;
  onContinue: () => void;
  onNotNow: () => void;
}) {
  const { t } = useTheme();
  return (
    <View testID={testID} style={{ backgroundColor: t.surface, borderRadius: radii.md, padding: 16, gap: 12 }}>
      <Text testID={`${testID}-why`} style={[body, { color: t.text }]}>
        {line}
      </Text>
      <Button title={permissionReasonCopy.continue} busy={busy} onPress={onContinue} />
      <Button title={permissionReasonCopy.notNow} variant="plain" disabled={busy} onPress={onNotNow} />
    </View>
  );
}
