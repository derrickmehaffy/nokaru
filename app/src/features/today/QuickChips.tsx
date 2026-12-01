import { Pressable, StyleSheet, Text } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { fonts, label } from '@/theme/type';

export interface QuickChip {
  key: string;
  title: string;
  /** What TalkBack says, when the title alone reads badly (a "★" prefix); else the title. */
  a11y?: string;
  onPress: () => void;
}

/** "↻ Yesterday's dinner" and saved meals: one tap logs exact numbers. */
export function QuickChips({ chips }: { chips: QuickChip[] }) {
  const { t } = useTheme();
  return (
    <>
      {chips.map((c) => (
        <Pressable
          key={c.key}
          accessibilityRole="button"
          accessibilityLabel={c.a11y ?? c.title}
          onPress={c.onPress}
          style={({ pressed }) => [styles.chip, { backgroundColor: t.surface2, opacity: pressed ? 0.85 : 1 }]}
        >
          {/* Two lines, so a saved meal's name isn't cut short at large text */}
          <Text numberOfLines={2} style={[label, { color: t.text, fontFamily: fonts.body600 }]}>
            {c.title}
          </Text>
        </Pressable>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 48,
    maxWidth: 220,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    justifyContent: 'center',
  },
});
