/**
 * A lift's setup at this gym (gym.md "Setup notes", Research 38 item 3; PM 2026-12-19): one muted line
 * under the lift's name on the swipe page and the one-page card ("Seat 4 · pin 7"), or a small
 * "Add setup note" link; a tap opens the one-field sheet. Mounted at screen level (COMMON §3), never
 * inside the card: a bottom sheet on the cover screen, a side sheet at 600 dp and up.
 */
import { useState, type ComponentRef, type RefObject } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { SETUP_NOTE_MAX } from '@/features/gyms/setupNotes';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { copy, fmt } from './copy';
import { useSheetKeyboardRoom } from './SetWeightSheet';
import { GymButton, GYM_TARGET, Muted } from './ui';

/** The line on the card: the note, or "Add setup note". A button either way (48 dp at least). */
export function SetupNoteLine({ testID, machine, note, onPress }: { testID: string; machine: string; note: string | null; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={note ? fmt('setupNote.line.a11y', { note }) : fmt('setupNote.add.a11y', { machine })}
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8 }}
      style={({ pressed }) => ({ minHeight: 32, justifyContent: 'center', alignSelf: 'flex-start', opacity: pressed ? 0.7 : 1 })}
    >
      {note ? (
        <Muted>{note}</Muted>
      ) : (
        <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{copy['setupNote.add']}</Text>
      )}
    </Pressable>
  );
}

export interface SetupNoteSheetProps {
  machine: string;
  note: string | null;
  /** Saves (or with null clears); false when it couldn't (the sheet stays open and says so). */
  onSave: (text: string | null) => boolean;
  onClose: () => void;
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
}

export function SetupNoteSheet({ machine, note, onSave, onClose, returnFocusRef }: SetupNoteSheetProps) {
  const { t } = useTheme();
  const keyboard = useSheetKeyboardRoom();
  const [text, setText] = useState(note ?? '');
  const [failed, setFailed] = useState(false);
  const save = (value: string | null) => {
    if (onSave(value)) onClose();
    else setFailed(true);
  };
  return (
    <AdaptiveSheet open onClose={onClose} cover="bottom" inner="side" title={fmt('setupNote.sheet.title', { machine })} testID="setup-note-sheet" returnFocusRef={returnFocusRef}>
      <View style={{ gap: 12 }}>
        <Muted>{copy['setupNote.sheet.intro']}</Muted>
        <TextInput
          testID="setup-note-field"
          accessibilityLabel={fmt('setupNote.sheet.field', { machine })}
          value={text}
          onChangeText={(v) => {
            setText(v);
            setFailed(false);
          }}
          maxLength={SETUP_NOTE_MAX}
          placeholder={copy['setupNote.sheet.placeholder']}
          placeholderTextColor={t.muted}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={() => save(text)}
          maxFontSizeMultiplier={1.6}
          style={[body, { color: t.text, minHeight: GYM_TARGET, backgroundColor: t.surface2, borderRadius: radii.md, paddingHorizontal: 12 }]}
        />
        {failed ? (
          <Text testID="setup-note-error" accessibilityLiveRegion="polite" style={[label, { color: t.text }]}>
            {copy['setupNote.error']}
          </Text>
        ) : null}
        <GymButton testID="setup-note-save" primary label={copy['setupNote.save']} onPress={() => save(text)} />
        {note ? <GymButton testID="setup-note-clear" label={copy['setupNote.clear']} onPress={() => save(null)} /> : null}
        {keyboard > 0 ? <View style={{ height: keyboard }} /> : null}
      </View>
    </AdaptiveSheet>
  );
}
