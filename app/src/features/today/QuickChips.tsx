import { Pressable, StyleSheet, Text, useWindowDimensions } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';

export interface QuickChip {
  key: string;
  title: string;
  /** What TalkBack says, when the title alone isn't enough; else the title. */
  a11y?: string;
  /**
   * A filled icon before the title (a favorite's star). It sits beside the title, not in it, so a
   * long title still breaks only between words.
   */
  icon?: string;
  onPress: () => void;
}

/** "↻ Yesterday's dinner" and saved meals: one tap logs exact numbers. */
export function QuickChips({ chips }: { chips: QuickChip[] }) {
  const { t } = useTheme();
  // Large text: no width cap, or a long first word ("Cheeseburger" at 2.0) breaks mid-word
  const { fontScale } = useWindowDimensions();
  const maxWidth = fontScale > LARGE_TEXT ? '100%' : CHIP_MAX_WIDTH;
  return (
    <>
      {chips.map((c) => (
        <Pressable
          key={c.key}
          accessibilityRole="button"
          accessibilityLabel={c.a11y ?? c.title}
          onPress={c.onPress}
          style={({ pressed }) => [styles.chip, { maxWidth, backgroundColor: t.surface2, opacity: pressed ? 0.85 : 1 }]}
        >
          {c.icon ? <Icon name={c.icon} filled size={16} color={t.accent} /> : null}
          {/* Two lines, so a saved meal's name isn't cut short at large text */}
          <Text numberOfLines={2} style={[label, styles.title, { color: t.text, fontFamily: fonts.body600 }]}>
            {c.title}
          </Text>
        </Pressable>
      ))}
    </>
  );
}

/** A chip's width at normal text sizes. */
export const CHIP_MAX_WIDTH = 220;
/** Above this font scale the chip may use the row's full width. */
const LARGE_TEXT = 1.3;

const styles = StyleSheet.create({
  chip: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  title: { flexShrink: 1 },
});
