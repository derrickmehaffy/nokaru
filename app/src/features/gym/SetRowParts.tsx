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
import { GYM_TARGET, MIN_TARGET } from './ui';
import { liftSpoken, liftText } from '@/units/lift';

/** A set row's label at normal text: "Warm-up" or "Set 2" whole, at Label size. */
export const SET_LABEL_MIN = 60;

/**
 * A set label's slop at large text (the gym day's warm-up row, the edit's set rows): half of what
 * its line is short of MIN_TARGET, plus 1 dp, above and below (at least 6 dp each; 10 before the
 * line is measured). On the device the 2.0 line is 30 dp: 10 dp above (the weight row is 12 dp up)
 * and 8 dp usable below (to the targets' buttons) make 48.
 */
export function labelSlop(height: number | null): { top: number; bottom: number } {
  // 1 dp more than half each side: below, the targets' own buttons start a little inside the slop.
  const half = height === null ? 10 : Math.max(6, Math.ceil((MIN_TARGET - height) / 2) + 1);
  return { top: half, bottom: half };
}

/**
 * One ⋯ menu row: icon and words, a 56 dp target. `showHint` also shows the hint under the words, for
 * a choice whose effect must be seen, not only heard ("Always" turns a Settings switch off: QA 1).
 */
export function MenuItem({
  testID,
  icon,
  text,
  hint,
  onPress,
  showHint = false,
}: {
  testID: string;
  icon: string;
  text: string;
  hint: string;
  onPress: () => void;
  showHint?: boolean;
}) {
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
      {showHint ? (
        <View style={{ flexShrink: 1, gap: 2 }}>
          <Text style={[title, { color: t.text }]}>{text}</Text>
          <Text testID={`${testID}-hint`} style={[label, { color: t.muted }]}>
            {hint}
          </Text>
        </View>
      ) : (
        <Text style={[title, { color: t.text, flexShrink: 1 }]}>{text}</Text>
      )}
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
  more = false,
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
  /** The edit's rows (#544 follow-up): the target also opens the set's other actions, a ⋯ after the weight. */
  more?: boolean;
}) {
  const { t } = useTheme();
  // An assisted lift's weight is help (QA 1 on #509): "40 lb of help", "No help", as its other lines
  const shownWeight = !assisted
    ? liftText(weight, unit, { storedFirst: true })
    : weight > 0
      ? fmt('lift.help', { weight: liftText(weight, unit, { storedFirst: true }) })
      : capitalize(copy['lift.help.none']);
  const weightWords = !assisted
    ? liftSpoken(weight, unit, { storedFirst: true })
    : weight > 0
      ? fmt('lift.help', { weight: liftSpoken(weight, unit, { storedFirst: true }) })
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
  const weightText = (
    <Text
      testID={`row-weight-value-${exId}-${rowIndex}`}
      maxFontSizeMultiplier={1.5}
      style={[label, { color: t.accent, fontFamily: fonts.body600, textDecorationLine: 'underline' }]}
    >
      {shownWeight}
    </Text>
  );
  // In the label's column, so the ⋯ adds no target of its own to the row (cover first). A long
  // weight ("102.5 lb") keeps its line and the ⋯ wraps under it, still inside the row's height.
  const value = more ? (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4 }}>
      {weightText}
      <Icon testID={`row-weight-more-${exId}-${rowIndex}`} name="more_horiz" size={18} color={t.muted} />
    </View>
  ) : (
    weightText
  );
  const button = (children: ReactNode, style: ViewStyle) => (
    <Pressable
      ref={pressRef}
      testID={`row-weight-${exId}-${rowIndex}`}
      accessibilityRole="button"
      accessibilityLabel={(spoken ?? fmt(assisted ? 'setWeight.a11y.assist' : 'setWeight.a11y', { n, weight: weightWords })) + (more ? copy['edit.weightMore.a11y'] : '')}
      accessibilityHint={copy[more ? 'edit.weightMore.hint' : assisted ? 'setWeight.a11y.hint.assist' : 'setWeight.a11y.hint']}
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
