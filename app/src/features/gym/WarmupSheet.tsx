/**
 * The warm-up sheet (warm-up ramp): one warm-up's weight and reps, opened from its numbers on the
 * gym day's warm-up row. It changes that set only; the lift's working weight never moves.
 * A bottom sheet on the cover screen, a side sheet at 600 dp and up (AdaptiveSheet).
 */
import type { ComponentRef, RefObject } from 'react';
import { Text, View } from 'react-native';
import type { WeightUnit } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { headline, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { copy, fmt } from './copy';
import { formatWeight, spokenUnit, spokenWeight, weightStep, weightStepText } from './plan';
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
  onStepReps: (dir: 1 | -1) => void;
  onClose: () => void;
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
}

export function WarmupSheet({ machine, n, weight, reps, unit, working, onStepWeight, onStepReps, onClose, returnFocusRef }: WarmupSheetProps) {
  const { t } = useTheme();
  const step = spokenWeight(weightStep(unit), unit);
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
        <Stepper
          minusLabel={`${fmt('warmups.tick', { n })} weight down ${step}`}
          plusLabel={`${fmt('warmups.tick', { n })} weight up ${step}`}
          minusText={`−${weightStepText(unit)}`}
          plusText={`+${weightStepText(unit)}`}
          onMinus={() => onStepWeight(-1)}
          onPlus={() => onStepWeight(1)}
        >
          <Text testID="warmup-sheet-weight" maxFontSizeMultiplier={1.6} style={[headline, { color: t.text }]} accessibilityLabel={spokenWeight(weight, unit)}>
            {formatWeight(weight)}
          </Text>
        </Stepper>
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
        <GymButton testID="warmup-sheet-done" primary label={copy['warmups.sheet.done']} onPress={onClose} />
      </View>
    </AdaptiveSheet>
  );
}
