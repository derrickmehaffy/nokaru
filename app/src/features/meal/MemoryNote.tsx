/**
 * Under an item whose numbers came from the user's own earlier ones (docs/contracts/food-memory.md
 * §4): where they came from, and "Use estimate" to take the model's numbers instead. Inline on the
 * row, never a pop-up.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { ItemMemory } from '@/data/schema';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, label } from '@/theme/type';

import { MEMORY_COPY } from './copy';

/** "Mar 4" for a YYYY-MM-DD (a calendar day, no time zone shift); anything else as is. */
function dayText(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
}

/** The line's words for a note: "Using your numbers from Dec 12", or "from My foods". */
export const memoryText = (m: ItemMemory) => MEMORY_COPY.line(m.from, dayText(m.date));

export function MemoryNote({ item, memory, onUseEstimate, testID }: { item: string; memory: ItemMemory; onUseEstimate?: () => void; testID?: string }) {
  const { t } = useTheme();
  return (
    <View testID={testID} style={styles.wrap}>
      <Text style={[caption, { color: t.muted, flexShrink: 1 }]}>{memoryText(memory)}</Text>
      {onUseEstimate ? (
        <Pressable
          testID={testID ? `${testID}-use` : undefined}
          accessibilityRole="button"
          accessibilityLabel={MEMORY_COPY.takeA11y(item, memory.estimate.calories)}
          onPress={onUseEstimate}
          style={styles.chip}
        >
          <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{MEMORY_COPY.use}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Wraps at large font: the button drops under the line instead of squeezing it
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, paddingBottom: 4 },
  chip: { minHeight: 48, minWidth: 48, paddingHorizontal: 8, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
});
