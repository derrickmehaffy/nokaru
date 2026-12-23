/**
 * Weight per set (spec 2026-12-02-per-set-weight-and-edit-design.md §2): one working set's weight,
 * opened from the weight on its row. − / + in the lift's step, or a typed value, and "Use for the
 * sets after this" (PM ruling 1). Each is one tap; there is no long-press. It changes that set only
 * (and, with "Use for the sets after this", the sets after it that aren't done); the lift's weight
 * never moves. Mounted at screen level (COMMON §3), never inside the card: a bottom sheet on the
 * cover screen, a side sheet at 600 dp and up (AdaptiveSheet). The warm-up sheet uses the same
 * weight control (SetWeightControl).
 */
import { useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import type { WeightUnit } from '@nokaru/shared';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { headline, label } from '@/theme/type';
import { radii } from '@/theme/tokens';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { KEYBOARD_GAP, useKeyboardCover } from '@/ui/keyboard';
import { copy, fmt } from './copy';
import { parseWeight, sanitizeWeightText } from './draft';
import { formatWeight, spokenUnit, spokenWeight, weightStep, weightStepText } from './plan';
import { GymButton, GYM_TARGET, Muted, Stepper } from './ui';

/**
 * A set's weight: − / + by the lift's step around a typed field. What is typed applies as it is
 * typed ("92.5" shows as typed); a step from the buttons replaces it.
 */
export function SetWeightControl({
  testID,
  weight,
  unit,
  name,
  fieldLabel,
  onStep,
  onType,
  assisted = false,
}: {
  /** The field's testID; the buttons are found by their spoken labels. */
  testID: string;
  weight: number;
  unit: WeightUnit;
  /** The set's spoken name for the buttons: "Set 2", "Warm-up 1". */
  name: string;
  /** The field's spoken label: "Set 2 weight in pounds". */
  fieldLabel: string;
  onStep: (dir: 1 | -1) => void;
  onType: (weight: number) => void;
  /** An assisted lift (#1125): the buttons say "help down", "help up". */
  assisted?: boolean;
}) {
  const { t } = useTheme();
  const [text, setText] = useState(() => formatWeight(weight));
  // A step (or another change from outside) shows the new weight; typing that parses to the same
  // weight ("92." while typing 92.5) keeps what was typed. Adjusted while rendering, on a change.
  const [shown, setShown] = useState(weight);
  if (shown !== weight) {
    setShown(weight);
    if (parseWeight(text) !== weight) setText(formatWeight(weight));
  }
  const step = spokenWeight(weightStep(unit), unit);
  const what = assisted ? 'help' : 'weight';
  return (
    <Stepper
      minusLabel={`${name} ${what} down ${step}`}
      plusLabel={`${name} ${what} up ${step}`}
      minusText={`−${weightStepText(unit)}`}
      plusText={`+${weightStepText(unit)}`}
      onMinus={() => onStep(-1)}
      onPlus={() => onStep(1)}
    >
      <TextInput
        testID={testID}
        accessibilityLabel={fieldLabel}
        // Typing replaces what's there: "95" over "90" is 95, not 9095.
        selectTextOnFocus
        value={text}
        onChangeText={(raw) => {
          const clean = sanitizeWeightText(raw).text;
          setText(clean);
          onType(parseWeight(clean));
        }}
        keyboardType="decimal-pad"
        placeholder="0"
        placeholderTextColor={t.muted}
        maxFontSizeMultiplier={1.6}
        style={[
          headline,
          {
            color: t.text,
            minHeight: GYM_TARGET,
            minWidth: 72,
            textAlign: 'center',
            backgroundColor: t.surface2,
            borderRadius: radii.md,
            paddingHorizontal: 8,
          },
        ]}
      />
    </Stepper>
  );
}

/** What AdaptiveSheet keeps under a sheet's content: the panel's bottom padding and the scroll content's. */
export const SHEET_BOTTOM_PAD = 20 + 12;

/**
 * The room a weight sheet's content keeps at its end while the keyboard is up, so its last button
 * sits KEYBOARD_GAP above the keyboard (the app is edge to edge: the window never resizes). What the
 * keyboard covers (useKeyboardCover: its height and the navigation bar's inset), less what the sheet
 * already keeps below its content there (the inset and SHEET_BOTTOM_PAD), which the keyboard covers
 * anyway. 0 without a keyboard.
 */
export function useSheetKeyboardRoom(): number {
  const insets = useSafeAreaInsets();
  const cover = useKeyboardCover();
  return cover > 0 ? Math.max(0, cover - insets.bottom - SHEET_BOTTOM_PAD + KEYBOARD_GAP) : 0;
}

/** "Use for the sets after this": one tap, then the sheet closes. */
export function UseAfterButton({ testID, onPress }: { testID: string; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={copy['setWeight.useAfter']}
      accessibilityHint={copy['setWeight.useAfter.hint']}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 16,
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: t.accent,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Text style={[label, { color: t.accent, textAlign: 'center' }]}>{copy['setWeight.useAfter']}</Text>
    </Pressable>
  );
}

export interface SetWeightSheetProps {
  /** The exercise shown (a swap's name when swapped). */
  machine: string;
  /** The working set's number (its "Set n"). */
  n: number;
  weight: number;
  unit: WeightUnit;
  /** The lift's weight, unchanged by this sheet (said so). Absent: no lift weight to mention (a saved session's edit). */
  lift?: number;
  /** A warm-up's sheet (a saved session's edit): "Warm-up {n}" in place of "Set {n}". */
  warmup?: boolean;
  /** An assisted lift: the number is the help (#1125), so the label, field and note say "help". */
  assisted?: boolean;
  onStep: (dir: 1 | -1) => void;
  onType: (weight: number) => void;
  /** Absent when no set after this one is left to do. */
  onUseAfter?: () => void;
  onClose: () => void;
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
  /** The set's other actions, under the weight (a saved session's edit: its ⋯ actions). */
  children?: ReactNode;
}

export function SetWeightSheet({ machine, n, weight, unit, lift, warmup, assisted = false, onStep, onType, onUseAfter, onClose, returnFocusRef, children }: SetWeightSheetProps) {
  const { t } = useTheme();
  const keyboard = useSheetKeyboardRoom();
  const name = warmup ? fmt('warmups.tick', { n }) : fmt('lift.set', { n });
  return (
    <AdaptiveSheet
      open
      onClose={onClose}
      cover="bottom"
      inner="side"
      title={warmup ? `${fmt('warmups.more.title', { machine })} ${n}` : fmt('setWeight.sheet.title', { machine, n })}
      testID="set-weight-sheet"
      returnFocusRef={returnFocusRef}
    >
      <View testID="set-weight-sheet-body" style={{ gap: 12 }}>
        <Text testID="set-weight-sheet-label" style={[label, { color: t.muted }]} accessibilityLabel={fmt(assisted ? 'lift.weight.assist' : 'warmups.sheet.weight', { unit: spokenUnit(unit) })}>
          {fmt(assisted ? 'lift.weight.assist' : 'warmups.sheet.weight', { unit })}
        </Text>
        <SetWeightControl
          testID="set-weight-sheet-field"
          weight={weight}
          unit={unit}
          name={name}
          fieldLabel={fmt(warmup ? 'warmups.sheet.field.a11y' : assisted ? 'setWeight.sheet.field.assist.a11y' : 'setWeight.sheet.field.a11y', { n, unit: spokenUnit(unit) })}
          assisted={assisted}
          onStep={onStep}
          onType={onType}
        />
        {lift !== undefined ? (
          <Muted testID="set-weight-sheet-note" accessibilityLabel={fmt(assisted ? 'setWeight.sheet.note.assist' : 'setWeight.sheet.note', { weight: spokenWeight(lift, unit) })}>
            {fmt(assisted ? 'setWeight.sheet.note.assist' : 'setWeight.sheet.note', { weight: `${formatWeight(lift)} ${unit}` })}
          </Muted>
        ) : null}
        {onUseAfter ? <UseAfterButton testID="set-weight-sheet-use-after" onPress={onUseAfter} /> : null}
        {children}
        <GymButton testID="set-weight-sheet-done" primary label={copy['warmups.sheet.done']} onPress={onClose} />
        {/* While the keyboard is up (a typed weight), the sheet grows by what it covers, so the field
            and the buttons sit above it (the app is edge to edge: the window never resizes). */}
        {keyboard > 0 ? <View testID="set-weight-sheet-keyboard-room" style={{ height: keyboard }} /> : null}
      </View>
    </AdaptiveSheet>
  );
}
