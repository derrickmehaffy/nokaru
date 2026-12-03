/**
 * Set-row pieces shared by the gym day (GymDayScreen) and the saved session's edit (SessionEdit):
 * a working set's name and weight target, and one row of a ⋯ menu.
 */
import type { ComponentRef, ReactNode, RefObject } from 'react';
import { Pressable, Text, View, type ViewStyle } from 'react-native';
import type { WeightUnit } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { fonts, label, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, fmt } from './copy';
import { formatWeight, spokenWeight } from './plan';
import { GYM_TARGET, MIN_TARGET } from './ui';

/** A set row's label at normal text: "Warm-up" or "Set 2" whole, at Label size. */
export const SET_LABEL_MIN = 60;

/** One ⋯ menu row: icon and words, a 56 dp target. */
export function MenuItem({ testID, icon, text, hint, onPress }: { testID: string; icon: string; text: string; hint: string; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        minWidth: GYM_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: radii.md,
        backgroundColor: t.surface2,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={icon} size={22} color={t.text} />
      <Text style={[title, { color: t.text, flexShrink: 1 }]}>{text}</Text>
    </Pressable>
  );
}

/**
 * A working set's name and weight, the weight's target (per-set weights): "Set 2" over "90 lb" in
 * the label's column at 1× (the row keeps its height: two label lines are shorter than its 56 dp
 * controls), so the reps stepper and the tick keep their places and no line is added; at large text
 * the name keeps its own line and the weight leads the controls' line (it may wrap there, as the
 * spec allows at 2.0×). One tap opens the set's weight sheet. Spoken: "Set 2, 90 pounds, change weight".
 */
export function SetName({
  exId,
  rowIndex,
  n,
  setName,
  shownName,
  optionalLabel,
  weight,
  unit,
  stacked,
  onPress,
  pressRef,
  spoken,
  assisted = false,
  byVoice = false,
}: {
  exId: string;
  rowIndex: number | string;
  n: number;
  setName: string;
  shownName: string;
  /** "3rd set (optional)" for an optional set, else null. */
  optionalLabel: string | null;
  weight: number;
  unit: WeightUnit;
  stacked: boolean;
  onPress?: () => void;
  pressRef?: RefObject<ComponentRef<typeof View> | null>;
  /** The weight target's spoken label, when not "Set {n}, {weight}, change weight" (a warm-up's, in the edit). */
  spoken?: string;
  /** An assisted lift: the weight is help, said so ("40 lb of help", "No help"), as the lift's own lines say it. */
  assisted?: boolean;
  /** Ticked by voice (mcp-live-gym.md §4): a mic after the name, no line added. */
  byVoice?: boolean;
}) {
  const { t } = useTheme();
  // An assisted lift's weight is help (QA 1 on #509): "40 lb of help", "No help", as its other lines
  const shownWeight = !assisted
    ? fmt('setWeight.value', { weight: formatWeight(weight), unit })
    : weight > 0
      ? fmt('lift.help', { weight: fmt('setWeight.value', { weight: formatWeight(weight), unit }) })
      : capitalize(copy['lift.help.none']);
  const weightWords = !assisted
    ? spokenWeight(weight, unit)
    : weight > 0
      ? fmt('lift.help', { weight: spokenWeight(weight, unit) })
      : copy['lift.help.none'];
  const nameText = (
    <Text
      testID={`set-label-${exId}-${rowIndex}`}
      accessibilityLabel={optionalLabel ? `${setName}, ${optionalLabel}` : setName}
      style={[label, { color: t.muted }, stacked ? { width: '100%' } : null]}
    >
      {shownName}
      {byVoice ? <VoiceGlyph testID={`voice-${exId}-${rowIndex}`} /> : null}
      {optionalLabel ? `\n${optionalLabel}` : ''}
    </Text>
  );
  const value = (
    <Text
      testID={`row-weight-value-${exId}-${rowIndex}`}
      maxFontSizeMultiplier={1.5}
      style={[label, { color: t.accent, fontFamily: fonts.body600, textDecorationLine: 'underline' }]}
    >
      {shownWeight}
    </Text>
  );
  const button = (children: ReactNode, style: ViewStyle) => (
    <Pressable
      ref={pressRef}
      testID={`row-weight-${exId}-${rowIndex}`}
      accessibilityRole="button"
      accessibilityLabel={spoken ?? fmt('setWeight.a11y', { n, weight: weightWords })}
      accessibilityHint={copy['setWeight.a11y.hint']}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [style, { opacity: pressed ? 0.7 : 1 }]}
    >
      {children}
    </Pressable>
  );
  if (stacked) {
    return (
      <>
        {nameText}
        {button(value, { minHeight: MIN_TARGET, minWidth: MIN_TARGET, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4 })}
      </>
    );
  }
  // At least as wide as "Warm-up" (as the label was), the row's full height.
  return button(
    <>
      {nameText}
      {value}
    </>,
    { flex: 1, minWidth: SET_LABEL_MIN, minHeight: MIN_TARGET, alignSelf: 'stretch', justifyContent: 'center' },
  );
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The mic after a voice-logged set's name: inline in its label, so it never adds a line (cover first). */
export function VoiceGlyph({ testID }: { testID: string }) {
  const { t } = useTheme();
  return (
    <Text testID={testID} accessible={false} importantForAccessibility="no-hide-descendants">
      {' '}
      <Icon name="mic" size={14} color={t.muted} />
    </Text>
  );
}
