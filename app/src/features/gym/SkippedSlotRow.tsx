/**
 * A slot this gym can't do (brief §3.2, §3.4): one collapsed row, "{machine} · not possible
 * here", with "Change equipment" when the session is at a gym that still exists. Said in
 * words, in the muted text colour, with no icon and no red: it isn't a missed set and it
 * never counts against the user.
 */
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, label } from '@/theme/type';
import { copy, fmt } from './copy';
import { GYM_TARGET } from './ui';

export function SkippedSlotRow({
  slot,
  machine,
  onChangeEquipment,
}: {
  slot: string;
  machine: string;
  onChangeEquipment?: () => void;
}) {
  const { t } = useTheme();
  return (
    <View
      testID={`skipped-${slot}`}
      style={{ backgroundColor: t.surface, borderRadius: radii.lg, paddingHorizontal: 16, paddingVertical: 8, gap: 0 }}
    >
      <Text style={[body, { color: t.muted, paddingVertical: 8 }]}>{fmt('lift.skip.row', { machine })}</Text>
      {onChangeEquipment ? (
        <Pressable
          testID={`skip-change-${slot}`}
          accessibilityRole="button"
          onPress={onChangeEquipment}
          style={{ minHeight: GYM_TARGET, justifyContent: 'center', alignSelf: 'flex-start' }}
        >
          <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{copy['lift.skip.change']}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
