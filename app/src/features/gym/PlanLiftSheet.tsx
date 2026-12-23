/**
 * A plan lift's own fields in the plan editor (training-plans.md §2, §7a, #1002): sets, optional
 * sets, the rep range, rest, the warm-up flag, how it progresses, a start weight and a note. Edits
 * go straight into the open draft (planEditor.ts `setLiftFields`, clamped to the schema's ranges);
 * nothing is written until the plan's Save.
 *
 * - Week-by-week values (`byWeek`, `repsByWeek`, the lift's lighter load) aren't edited here
 *   (v1, PM 2026-12-22): a lift with them says its base may not apply every week.
 * - The start weight is in the lift's weight basis (gym.md: one dumbbell, the bar included, the
 *   pin…), entered on the big number pad, in the user's unit; a stored one keeps its own unit.
 * - A bottom sheet on the cover screen, a side sheet on the inner one; every target 56 dp.
 * - The note is the user's text: a plain field, never logged, never inside a copy string.
 */
import { Text, View } from 'react-native';
import { PLAN_NOTE_MAX, exerciseLoad, type PlanLift, type WeightUnit } from '@nokaru/shared';

import { GymField, SwitchRow } from '@/features/gyms/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption, fonts } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { useUnitPrefs } from '@/units/display';

import { copy, fmt, plural, type CopyKey } from './copy';
import { liftName } from './library';
import { formatWeight, spokenWeight } from './plan';
import { hasWeekValues, type LiftFields } from './planEditor';
import { repsText, restText } from './planText';
import { GymButton, SectionLabel, Stepper } from './ui';
import { weightBasisOf, weightBasisText } from './weightBasis';

const PROGRESSIONS: PlanLift['progression'][] = ['double', 'reps', 'none'];
const progressionKey = (p: PlanLift['progression']) => `planLift.progression.${p}` as CopyKey;

/** The unit a new start weight is entered in: the lift's own when it has one, else the user's. */
export function startUnit(lift: PlanLift, units: 'imperial' | 'metric'): WeightUnit {
  return lift.startWeight?.unit ?? (units === 'metric' ? 'kg' : 'lb');
}

export function PlanLiftSheet({
  lift,
  onChange,
  onOpenWeight,
  onClose,
}: {
  lift: PlanLift;
  onChange: (patch: LiftFields) => void;
  /** Opens the number pad for the start weight (the day editor swaps this sheet for the pad). */
  onOpenWeight: () => void;
  onClose: () => void;
}) {
  const { t } = useTheme();
  const { units } = useUnitPrefs();
  const name = liftName(lift.exerciseId);
  const basis = weightBasisText(weightBasisOf(lift.exerciseId, null));
  const loaded = exerciseLoad(lift.exerciseId) === 'external';
  const value = (testID: string, text: string) => (
    <Text testID={testID} accessibilityLiveRegion="polite" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
      {text}
    </Text>
  );

  return (
    <AdaptiveSheet
      open
      onClose={onClose}
      cover="bottom"
      inner="side"
      title={name}
      testID="plan-lift"
      footer={<GymButton testID="plan-lift-done" primary label={copy['planLift.done']} onPress={onClose} />}
    >
      <View style={{ gap: 12 }}>
        {hasWeekValues(lift) ? (
          <Text testID="plan-lift-weekly" style={[caption, { color: t.muted }]}>
            {copy['planLift.weekly']}
          </Text>
        ) : null}

        <SectionLabel>{copy['planLift.sets']}</SectionLabel>
        <Stepper minusLabel={copy['planLift.sets.less']} plusLabel={copy['planLift.sets.more']} onMinus={() => onChange({ sets: lift.sets - 1 })} onPlus={() => onChange({ sets: Math.min(lift.sets + 1, 10 - lift.optionalSets) })}>
          {value('plan-lift-sets', fmt('plans.sets', { n: lift.sets, setsWord: plural(lift.sets, 'set', 'sets') }))}
        </Stepper>
        <SectionLabel>{copy['planLift.optional']}</SectionLabel>
        <Stepper
          minusLabel={copy['planLift.optional.less']}
          plusLabel={copy['planLift.optional.more']}
          onMinus={() => onChange({ optionalSets: lift.optionalSets - 1 })}
          onPlus={() => onChange({ optionalSets: Math.min(lift.optionalSets + 1, 10 - lift.sets) })}
        >
          {value('plan-lift-optional', lift.optionalSets === 0 ? copy['planLift.optional.none'] : fmt('plans.optional', { n: lift.optionalSets }))}
        </Stepper>

        <SectionLabel>{copy['planLift.reps']}</SectionLabel>
        <Text style={[caption, { color: t.muted }]}>{copy['planLift.reps.low']}</Text>
        <Stepper
          minusLabel={copy['planLift.repMin.less']}
          plusLabel={copy['planLift.repMin.more']}
          onMinus={() => onChange({ repMin: lift.repMin - 1 })}
          onPlus={() => onChange(lift.repMin + 1 > lift.repMax ? { repMin: lift.repMin + 1, repMax: lift.repMin + 1 } : { repMin: lift.repMin + 1 })}
        >
          {value('plan-lift-repmin', String(lift.repMin))}
        </Stepper>
        <Text style={[caption, { color: t.muted }]}>{copy['planLift.reps.high']}</Text>
        <Stepper
          minusLabel={copy['planLift.repMax.less']}
          plusLabel={copy['planLift.repMax.more']}
          onMinus={() => onChange(lift.repMax - 1 < lift.repMin ? { repMin: lift.repMax - 1, repMax: lift.repMax - 1 } : { repMax: lift.repMax - 1 })}
          onPlus={() => onChange({ repMax: lift.repMax + 1 })}
        >
          {value('plan-lift-repmax', String(lift.repMax))}
        </Stepper>
        <Text testID="plan-lift-reps" style={[caption, { color: t.muted }]}>
          {repsText(lift.repMin, lift.repMax)}
        </Text>

        <SectionLabel>{copy['planLift.rest']}</SectionLabel>
        <Stepper
          minusLabel={copy['planLift.rest.less']}
          plusLabel={copy['planLift.rest.more']}
          onMinus={() => onChange({ restSec: lift.restSec - 15 })}
          onPlus={() => onChange({ restSec: lift.restSec + 15 })}
        >
          {value('plan-lift-rest', restText(lift.restSec))}
        </Stepper>

        <SwitchRow testID="plan-lift-warmup" title={copy['planLift.warmup']} sub={copy['planLift.warmup.sub']} on={lift.warmup} onChange={(on) => onChange({ warmup: on })} />

        <SectionLabel>{copy['planLift.progression']}</SectionLabel>
        <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
          {PROGRESSIONS.map((p) => {
            const on = lift.progression === p;
            return (
              <GymButton
                key={p}
                testID={`plan-lift-progression-${p}`}
                label={copy[progressionKey(p)]}
                icon={on ? 'check' : undefined}
                primary={on}
                accessibilityState={{ checked: on }}
                onPress={() => onChange({ progression: p })}
              />
            );
          })}
        </View>

        {loaded ? (
          <>
            <SectionLabel>{copy['planLift.start']}</SectionLabel>
            {basis ? <Text style={[caption, { color: t.muted }]}>{basis}</Text> : null}
            <GymButton
              testID="plan-lift-start"
              label={lift.startWeight ? `${formatWeight(lift.startWeight.weight)} ${lift.startWeight.unit}` : copy['planLift.start.none']}
              accessibilityLabel={
                lift.startWeight ? fmt('planLift.start.a11y', { weight: spokenWeight(lift.startWeight.weight, lift.startWeight.unit) }) : copy['planLift.start.set']
              }
              onPress={onOpenWeight}
            />
            {lift.startWeight ? (
              <GymButton testID="plan-lift-start-clear" label={copy['planLift.start.clear']} onPress={() => onChange({ startWeight: null })} />
            ) : (
              // So the unit a new weight is entered in is visible before the pad opens
              <Text testID="plan-lift-unit" style={[caption, { color: t.muted }]}>
                {fmt('planLift.unit', { unit: startUnit(lift, units) })}
              </Text>
            )}
          </>
        ) : null}

        <GymField
          testID="plan-lift-note"
          label={copy['planLift.note']}
          value={lift.note ?? ''}
          maxLength={PLAN_NOTE_MAX}
          counter
          multiline
          onChangeText={(v) => onChange({ note: v })}
        />
      </View>
    </AdaptiveSheet>
  );
}
