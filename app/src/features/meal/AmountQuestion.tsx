/**
 * "About how much?" under a guessed item (docs/contracts/portion-questions.md): Small, Medium and
 * Large answer on the phone with the shared rule; "I'll type it" hands over to the amount field.
 * Shown inline on the row, never as a pop-up, so it's easy to answer or leave.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AmountSize } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, label } from '@/theme/type';

import { AMOUNT_COPY } from './copy';

const SIZES: AmountSize[] = ['small', 'medium', 'large'];

export function AmountQuestion({ item, onAnswer, onType, testID }: { item: string; onAnswer: (size: AmountSize) => void; onType?: () => void; testID?: string }) {
  const { t } = useTheme();
  return (
    <View testID={testID} style={styles.wrap}>
      <Text style={[caption, { color: t.muted, fontFamily: fonts.body600 }]}>{AMOUNT_COPY.question}</Text>
      <View style={styles.row}>
        {SIZES.map((s) => (
          <Pressable
            key={s}
            accessibilityRole="button"
            accessibilityLabel={AMOUNT_COPY.a11y(item, AMOUNT_COPY[s])}
            onPress={() => onAnswer(s)}
            style={[styles.chip, { backgroundColor: t.surface2 }]}
          >
            <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{AMOUNT_COPY[s]}</Text>
          </Pressable>
        ))}
        {onType ? (
          <Pressable accessibilityRole="button" accessibilityLabel={AMOUNT_COPY.typeA11y(item)} onPress={onType} style={styles.chip}>
            <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{AMOUNT_COPY.type}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4, paddingBottom: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 48, minWidth: 48, paddingHorizontal: 14, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
});
