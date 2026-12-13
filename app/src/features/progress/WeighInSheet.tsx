/**
 * A small sheet to type a weigh-in: History's day (stamped 07:00 that day) and Today's weight chip
 * (owner request 2026-12-07, UX deep dive #4: two taps from Today, as Progress's field logs it). The
 * host saves; the sheet checks the number with Progress's rules (parseWeight) and keeps it typeable
 * (weightInput).
 */
import { useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { hfmt, historyCopy } from '@/features/history/copy';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { parseWeight, unitWord, weightInput } from './logic';

export function WeighInSheet({
  visible,
  title,
  units,
  onClose,
  onSave,
}: {
  visible: boolean;
  /** "Weigh-in for Tue, Dec 1", or "Weigh-in for today". */
  title: string;
  units: 'imperial' | 'metric';
  onClose: () => void;
  /** Saves the weight; a promise keeps Save from saving again until it settles. */
  onSave: (kg: number) => Promise<unknown> | void;
}) {
  const { t } = useTheme();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  // One save at a time (QA 2 on #739: a quick double tap on Save logged two weigh-ins 24 ms apart).
  // Freed when the save settles, so a failed save can be tried again.
  const saving = useRef(false);
  const save = () => {
    if (saving.current) return;
    const kg = parseWeight(text, units);
    if (kg == null) {
      setError(hfmt('weighIn.invalid', { example: units === 'imperial' ? '150.2' : '68.1' }));
      return;
    }
    saving.current = true;
    // Freed however the save ends: a promise that settles, a host that throws at once, or a
    // rejection the host didn't catch (which would otherwise go unhandled)
    let done: Promise<unknown>;
    try {
      done = Promise.resolve(onSave(kg));
    } catch {
      done = Promise.resolve();
    }
    void done
      .catch(() => undefined)
      .finally(() => {
        saving.current = false;
      });
  };
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]}
        onPress={onClose}
      />
      <View testID="weigh-in-sheet" style={[styles.sheet, { backgroundColor: t.surfaceHi }]}>
        <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
          {title}
        </Text>
        <View style={styles.inputRow}>
          <TextInput
            accessibilityLabel={`Weight in ${units === 'imperial' ? 'pounds' : 'kilograms'}`}
            value={text}
            onChangeText={(v) => {
              setError(null);
              setText(weightInput(v));
            }}
            onSubmitEditing={save}
            keyboardType="decimal-pad"
            autoFocus
            style={[body, styles.input, { color: t.text, backgroundColor: t.surface2, borderColor: t.inputBorder }]}
          />
          <Text style={[body, { color: t.muted }]}>{unitWord(units)}</Text>
        </View>
        {error ? (
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
            {error}
          </Text>
        ) : null}
        <Button title={historyCopy['weighIn.save']} onPress={save} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // A visible edge (3:1): the fill alone barely differs from the card
  input: { flex: 1, minHeight: 48, borderRadius: radii.md, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10 },
  sheet: { position: 'absolute', left: 16, right: 16, top: '30%', borderRadius: radii.lg, padding: 20, gap: 14 },
});
