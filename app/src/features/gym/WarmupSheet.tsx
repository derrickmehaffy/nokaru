/**
 * The warm-up sheet (warm-up ramp): one warm-up's weight and reps, opened from its numbers on the
 * gym day's warm-up row. It changes that set only; the lift's working weight never moves. The weight
 * is the same control as a working set's (SetWeightControl: − / +, or typed), with "Use for the
 * sets after this" (per-set weights).
 * A bottom sheet on the cover screen, a side sheet at 600 dp and up (AdaptiveSheet).
 */
import type { ComponentRef, RefObject } from 'react';
import { Text, View } from 'react-native';
import type { WeightUnit } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { headline, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { useKeyboardCover } from '@/ui/keyboard';
import { copy, fmt } from './copy';
import { formatWeight, spokenUnit, spokenWeight } from './plan';
import { SetWeightControl, UseAfterButton } from './SetWeightSheet';
import { GymButton, Muted, Stepper } from './ui';
import { warmupSpoken, warmupValueText } from './warmup';

export interface WarmupSheetProps {
  /** The exercise shown (a swap's name when swapped). */
  machine: string;
  /** Warm-up 1 or 2. */
  n: number;
  weight: number;
  reps: number;
  unit: WeightUnit;
  /** The lift's working weight, unchanged by this sheet (said so). */
  working: number;
  onStepWeight: (dir: 1 | -1) => void;
  /** A typed weight. */
  onTypeWeight: (weight: number) => void;
  /** "Use for the sets after this"; absent when no set after this one is left to do. */
  onUseAfter?: () => void;
  onStepReps: (dir: 1 | -1) => void;
  onClose: () => void;
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
}

export function WarmupSheet({
  machine,
  n,
  weight,
  reps,
  unit,
  working,
  onStepWeight,
  onTypeWeight,
  onUseAfter,
  onStepReps,
  onClose,
  returnFocusRef,
}: WarmupSheetProps) {
  const { t } = useTheme();
  const keyboard = useKeyboardCover();
  return (
    <AdaptiveSheet
      open
      onClose={onClose}
      cover="bottom"
      inner="side"
      title={fmt('warmups.sheet.title', { machine, n })}
      testID="warmup-sheet"
      returnFocusRef={returnFocusRef}
    >
      <View testID="warmup-sheet-body" style={{ gap: 12 }}>
        <Text testID="warmup-sheet-now" accessibilityLabel={warmupSpoken(n, weight, reps, unit)} style={[headline, { color: t.text }]}>
          {warmupValueText(weight, reps)}
        </Text>
        <Text style={[label, { color: t.muted }]} accessibilityLabel={fmt('warmups.sheet.weight', { unit: spokenUnit(unit) })}>
          {fmt('warmups.sheet.weight', { unit })}
        </Text>
        <SetWeightControl
          testID="warmup-sheet-weight"
          weight={weight}
          unit={unit}
          name={fmt('warmups.tick', { n })}
          fieldLabel={fmt('warmups.sheet.field.a11y', { n, unit: spokenUnit(unit) })}
          onStep={onStepWeight}
          onType={onTypeWeight}
        />
        <Text style={[label, { color: t.muted }]}>{copy['warmups.sheet.reps']}</Text>
        <Stepper
          minusLabel={`${fmt('warmups.tick', { n })} reps down`}
          plusLabel={`${fmt('warmups.tick', { n })} reps up`}
          onMinus={() => onStepReps(-1)}
          onPlus={() => onStepReps(1)}
        >
          <Text testID="warmup-sheet-reps" maxFontSizeMultiplier={1.6} style={[headline, { color: t.text }]} accessibilityLabel={`${reps} ${copy['lift.reps']}`}>
            {reps}
          </Text>
        </Stepper>
        <Muted
          testID="warmup-sheet-note"
          accessibilityLabel={fmt('warmups.sheet.note', { weight: spokenWeight(working, unit) })}
        >
          {fmt('warmups.sheet.note', { weight: `${formatWeight(working)} ${unit}` })}
        </Muted>
        {onUseAfter ? <UseAfterButton testID="warmup-sheet-use-after" onPress={onUseAfter} /> : null}
        <GymButton testID="warmup-sheet-done" primary label={copy['warmups.sheet.done']} onPress={onClose} />
        {/* While the keyboard is up (a typed weight), the sheet grows by what it covers, so the field
            and the buttons sit above it (the app is edge to edge: the window never resizes). */}
        {keyboard > 0 ? <View testID="warmup-sheet-keyboard-room" style={{ height: keyboard }} /> : null}
      </View>
    </AdaptiveSheet>
  );
}
