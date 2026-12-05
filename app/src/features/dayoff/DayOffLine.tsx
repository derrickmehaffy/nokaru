import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { dayOffCopy } from './copy';

/**
 * The muted "Day off · not counted" line under the header, with Undo. Neutral on purpose
 * (spec §8.6): muted text, no red, nothing else on the screen changes.
 */
export function DayOffLine({ onUndo }: { onUndo: () => void }) {
  const { t } = useTheme();
  return (
    <View testID="day-off-line" style={styles.row}>
      <Icon name="beach_access" size={18} color={t.muted} />
      <Text style={[label, styles.text, { color: t.muted }]} maxFontSizeMultiplier={1.6}>
        {dayOffCopy['line.text']}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={dayOffCopy['line.undo.spoken']}
        onPress={onUndo}
        style={styles.undo}
      >
        <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]} maxFontSizeMultiplier={1.6}>
          {dayOffCopy['line.undo']}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 },
  text: { flex: 1 },
  undo: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
});
