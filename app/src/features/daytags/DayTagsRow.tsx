/**
 * Today's day tags row (P15): "Tagged: Travel" when the day has tags, and the "Tag today" text
 * button (a 48 dp target) that opens the sheet. A long-press alone wouldn't be found. Muted and
 * small, like the day-off line: a note on the day, never a judgement.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { dayTagsCopy, fillTags, tagLabel } from './copy';
import type { DayTag } from './tags';

export const taggedLine = (tags: readonly DayTag[]): string | null => (tags.length ? fillTags(dayTagsCopy['line.tagged'], { tags: tags.map((x) => tagLabel[x]).join(', ') }) : null);

export function DayTagsRow({ tags, onOpen }: { tags: readonly DayTag[]; onOpen: () => void }) {
  const { t } = useTheme();
  const line = taggedLine(tags);
  return (
    <View testID="day-tags-row" style={styles.row}>
      <Text testID="day-tags-line" style={[label, styles.text, { color: t.muted }]} maxFontSizeMultiplier={1.6}>
        {line ?? ''}
      </Text>
      <Pressable
        testID="day-tags-open"
        accessibilityRole="button"
        accessibilityLabel={dayTagsCopy.button}
        accessibilityHint={dayTagsCopy['button.hint']}
        onPress={onOpen}
        style={styles.button}
      >
        <Icon name="sell" size={18} color={t.text} />
        <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]} maxFontSizeMultiplier={1.6}>
          {dayTagsCopy.button}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingHorizontal: 4 },
  text: { flex: 1, minWidth: 120 },
  button: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 48, minHeight: 48, paddingHorizontal: 8 },
});
