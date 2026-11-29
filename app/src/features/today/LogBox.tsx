import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { defaultSlot } from '@nokaru/shared';

import { now } from '@/data/clock';
import type { Slot } from '@/data/schema';
import { useLogDraft } from '@/state/draft';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { nextSlot, SLOT_LABEL } from './logic';

/** Feature flags for the log box. The camera (phase 1b) stays off in this build. */
export const features = { camera: false };

/**
 * Type and send, inline on Today. The slot chip comes first and defaults from the
 * time of day (`defaultSlot`); a tap moves to the next slot. The draft lives in a
 * store (state/draft.ts) so it survives fold/unfold.
 */
export function LogBox({
  tz,
  onSend,
  chips,
}: {
  /** The profile's timezone: the default slot follows its local time. */
  tz: string;
  onSend: (text: string, slot: Slot) => void;
  /** Quick-log chips, after the slot chip. */
  chips?: ReactNode;
}) {
  const { t } = useTheme();
  const text = useLogDraft((s) => s.text);
  const picked = useLogDraft((s) => s.slot);
  const slot = picked ?? defaultSlot(new Date(now()), tz);
  const canSend = text.trim().length > 0;

  const send = () => {
    if (!canSend) return;
    onSend(text.trim(), slot);
  };

  return (
    <View style={[styles.box, { backgroundColor: t.surface }]}>
      <View style={styles.inputRow}>
        <TextInput
          accessibilityLabel="What did you eat?"
          placeholder={'What did you eat? e.g. "2 eggs, toast, coffee"'}
          placeholderTextColor={t.muted}
          value={text}
          onChangeText={(v) => useLogDraft.getState().setText(v)}
          onSubmitEditing={send}
          returnKeyType="send"
          submitBehavior="submit"
          maxLength={500}
          maxFontSizeMultiplier={1.6}
          multiline
          style={[styles.input, { backgroundColor: t.surface2, color: t.text }]}
        />
        {features.camera ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Snap food, a label or the scale"
            style={[styles.square, { backgroundColor: t.surface2 }]}
          >
            <Icon name="photo_camera" color={t.text} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Log meal"
          accessibilityState={{ disabled: !canSend }}
          onPress={send}
          style={({ pressed }) => [
            styles.square,
            { backgroundColor: canSend ? t.accent : t.surface2, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <Icon name="arrow_upward" color={canSend ? t.onAccent : t.muted} />
        </Pressable>
      </View>
      <View style={styles.chipRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${SLOT_LABEL[slot]} · tap to change`}
          onPress={() => useLogDraft.getState().setSlot(nextSlot(slot))}
          style={[styles.slotChip, { borderColor: t.accent }]}
        >
          <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{SLOT_LABEL[slot]}</Text>
          <Icon name="expand_more" size={18} color={t.accent} />
        </Pressable>
        {chips}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radii.lg, padding: 12, gap: 12 },
  inputRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-end' },
  input: {
    ...body,
    flex: 1,
    minHeight: 48,
    maxHeight: 160,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  square: { width: 48, height: 48, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  slotChip: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});
