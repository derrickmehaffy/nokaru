/**
 * The session review's "Did anything hurt?" card (#994), on its own so the review itself stays
 * read-only (no inputs, no writes): its one write is setSomethingHurt (sessionHurt.ts). Health data,
 * never logged.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Db } from '@/data/db';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { reviewCopy } from './review';
import { cleanNote, HURT_AREAS, HURT_NOTE_MAX, setSomethingHurt, type HurtAnswer } from './sessionHurt';

/**
 * "Did anything hurt?" (#994): No or Yes; with Yes, where (knee, back, shoulder, other) and an
 * optional note. Each tap saves at once (sessionHurt.ts), and the selected answer again clears it.
 * The note saves when the field is left. Nothing here is logged: a refused save keeps what's shown.
 */
export function HurtCard({ db, clientId, hurt }: { db: Db; clientId: string; hurt: HurtAnswer | null }) {
  const { t } = useTheme();
  const [note, setNote] = useState(hurt?.note ?? '');
  const save = (h: HurtAnswer | null) => {
    setSomethingHurt(db, clientId, h).catch(() => undefined);
  };
  const yes = hurt?.answer === 'yes';
  const chip = (key: string, text: string, on: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      testID={`review-hurt-${key}`}
      accessibilityRole="radio"
      accessibilityLabel={text}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
    >
      {on ? <Icon name="check" size={18} color={t.text} /> : null}
      <Text style={[body, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{text}</Text>
    </Pressable>
  );
  return (
    <View testID="review-hurt" style={[styles.card, { backgroundColor: t.surface }]}>
      <Text style={[label, { color: t.muted }]}>{reviewCopy['hurt.question']}</Text>
      <View testID="review-hurt-answer" accessibilityRole="radiogroup" accessibilityLabel={reviewCopy['hurt.question']} accessibilityHint={reviewCopy['hurt.question.hint']} style={styles.chips}>
        {chip('no', reviewCopy['hurt.no'], hurt?.answer === 'none', () => save(hurt?.answer === 'none' ? null : { answer: 'none' }))}
        {chip('yes', reviewCopy['hurt.yes'], yes, () => {
          if (yes) {
            setNote('');
            save(null);
          } else save({ answer: 'yes', area: null, note: cleanNote(note) });
        })}
      </View>
      {yes ? (
        <>
          <Text style={[label, { color: t.muted }]}>{reviewCopy['hurt.where']}</Text>
          <View testID="review-hurt-area" accessibilityRole="radiogroup" accessibilityLabel={reviewCopy['hurt.where']} style={styles.chips}>
            {HURT_AREAS.map((a) =>
              chip(`area-${a}`, reviewCopy[`hurt.area.${a}`], hurt?.area === a, () => save({ ...hurt, answer: 'yes', area: hurt?.area === a ? null : a })),
            )}
          </View>
          <TextInput
            testID="review-hurt-note"
            accessibilityLabel={reviewCopy['hurt.note']}
            accessibilityHint={reviewCopy['hurt.note.hint']}
            placeholder={reviewCopy['hurt.note']}
            placeholderTextColor={t.muted}
            value={note}
            maxLength={HURT_NOTE_MAX}
            onChangeText={setNote}
            onEndEditing={() => {
              const n = cleanNote(note);
              if (n !== (hurt?.note ?? null)) save({ ...hurt, answer: 'yes', note: n });
            }}
            maxFontSizeMultiplier={1.6}
            style={[body, { color: t.text, backgroundColor: t.surface2, borderRadius: radii.md, minHeight: 48, paddingHorizontal: 12 }]}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 14, gap: 8 },
  // As the review's effort chips: 48 dp, wrapping to two rows at large text
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 48, flexGrow: 1, flexDirection: 'row', gap: 4, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
});
