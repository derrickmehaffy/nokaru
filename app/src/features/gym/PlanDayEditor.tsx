/**
 * A plan day in the plan editor (training-plans.md §7a, #1002): its name, warm-up and finisher
 * minutes, and its lifts in order. "Add a lift" opens the lift picker in planning mode: any plan lift,
 * nothing asked and nothing written to a gym (a plan lift the gym lacks stays in the plan, §7; the
 * phone offers swaps on the day). The default gym's equipment only sorts the list.
 *
 * A lift's own fields open in the lift sheet (PlanLiftSheet.tsx); its start weight on the big number pad. A lift with week-by-week values says
 * they're edited on the web; a superset's lifts can't be moved apart here.
 *
 * Day and lift names are the user's text or library names: plain Text, never inside a copy string.
 */
import { useMemo, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
import { MAX_DAY_LIFTS, MAX_SETS, PLAN_DAY_NAME_MAX, planGroupOf } from '@nokaru/shared';

import { useDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useUnitPrefs } from '@/units/display';
import { effectiveDefault, useGyms } from '@/features/gyms/data';
import { GymField } from '@/features/gyms/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption } from '@/theme/type';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { copy, fmt } from './copy';
import { LiftPickerSheet } from './LiftPickerSheet';
import { NumberPadSheet } from './NumberPadSheet';
import { formatWeight, MAX_WEIGHT, spokenUnit } from './plan';
import { PlanLiftSheet, startUnit } from './PlanLiftSheet';
import { addLift, canMoveLift, dayMostSets, hasWeekValues, moveLift, removeLift, setDayFields, setLiftFields } from './planEditor';
import { RowActions } from './planEditorUi';
import { usePlanEditor } from './planEditorStore';
import { liftName } from './library';
import { planLiftLine } from './planText';
import { GymButton, SectionLabel, Stepper } from './ui';

/** The day editor as its own screen (the cover): `key` is the day's key in the open draft. */
export function PlanDayEditorScreen({ dayKey }: { dayKey: string }) {
  const { t } = useTheme();
  return (
    <View testID="plan-day-editor" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={copy['planDay.title']} eyebrow="Gym" back />
      <DayEditorBody dayKey={dayKey} />
    </View>
  );
}

export function DayEditorBody({ dayKey }: { dayKey: string }) {
  const { t } = useTheme();
  const db = useDb();
  const draft = usePlanEditor((s) => s.draft);
  const update = usePlanEditor((s) => s.update);
  const weekReps = useAppConfig((c) => c.planWeekReps);
  const gym = effectiveDefault(useGyms(db));
  const [picking, setPicking] = useState(false);
  // The lift whose sheet is open, and whether its start weight's number pad is showing instead
  const [editing, setEditing] = useState<{ key: string; pad: boolean; text: string } | null>(null);
  const { units } = useUnitPrefs();
  const day = draft?.days.find((d) => d.key === dayKey) ?? null;
  const hide = useMemo(() => new Set(day?.lifts.map((l) => l.exerciseId) ?? []), [day]);

  if (!draft || !day) {
    return (
      <Text testID="plan-day-gone" style={[body, styles.pad, { color: t.muted }]}>
        {draft ? copy['planDay.gone'] : copy['planEdit.none']}
      </Text>
    );
  }
  const grouped = planGroupOf(day);
  const most = dayMostSets(draft, day);
  const minutes = (n: number) => fmt('planDay.minutes', { n });

  return (
    // Sheets sit beside the ScrollView, never inside it: a sheet takes its place from where it is
    // rendered, and inside the scrolled content it was placed against that, not the screen (QA 2 on #1177)
    <View style={{ flex: 1 }}>
      <ScrollView testID="plan-day-body" contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <GymField
          testID="plan-day-name"
          label={copy['planDay.name']}
          value={day.name}
          maxLength={PLAN_DAY_NAME_MAX}
          onChangeText={(v) => update((d) => setDayFields(d, dayKey, { name: v }))}
        />

        <SectionLabel>{copy['planDay.warmup']}</SectionLabel>
        <Stepper
          minusLabel={copy['planDay.warmup.less']}
          plusLabel={copy['planDay.warmup.more']}
          onMinus={() => update((d) => setDayFields(d, dayKey, { warmupMin: day.warmupMin - 1 }))}
          onPlus={() => update((d) => setDayFields(d, dayKey, { warmupMin: day.warmupMin + 1 }))}
        >
          <Text testID="plan-day-warmup" accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
            {minutes(day.warmupMin)}
          </Text>
        </Stepper>
        <SectionLabel>{copy['planDay.finisher']}</SectionLabel>
        <Stepper
          minusLabel={copy['planDay.finisher.less']}
          plusLabel={copy['planDay.finisher.more']}
          onMinus={() => update((d) => setDayFields(d, dayKey, { finisherMin: day.finisherMin - 1 }))}
          onPlus={() => update((d) => setDayFields(d, dayKey, { finisherMin: day.finisherMin + 1 }))}
        >
          <Text testID="plan-day-finisher" accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
            {minutes(day.finisherMin)}
          </Text>
        </Stepper>

        <SectionLabel>{copy['planDay.lifts']}</SectionLabel>
        {day.lifts.map((lift) => {
          // Week 1's line: the lift's base as the day starts (its later weeks are the plan view's)
          const line = planLiftLine(draft, lift, 1, weekReps);
          const inGroup = grouped.has(lift.key);
          const up = canMoveLift(draft, dayKey, lift.key, -1);
          const down = canMoveLift(draft, dayKey, lift.key, 1);
          return (
            <View key={lift.key} testID={`plan-day-lift-${lift.key}`} style={[styles.card, { backgroundColor: t.surface }]}>
              <Text style={[body, { color: t.text }]}>{line.name}</Text>
              <Text style={[caption, { color: t.muted }]}>{line.detail}</Text>
              {inGroup ? <Text testID={`plan-day-lift-${lift.key}-super`} style={[caption, { color: t.muted }]}>{copy['planDay.super']}</Text> : null}
              {hasWeekValues(lift) ? <Text testID={`plan-day-lift-${lift.key}-weekly`} style={[caption, { color: t.muted }]}>{copy['planDay.weekly']}</Text> : null}
              <RowActions
                name={line.name}
                testID={`plan-day-lift-${lift.key}`}
                moveHint={inGroup ? copy['planDay.superHint'] : undefined}
                onEdit={() => setEditing({ key: lift.key, pad: false, text: lift.startWeight ? formatWeight(lift.startWeight.weight) : '' })}
                onUp={up ? () => update((d) => moveLift(d, dayKey, lift.key, -1)) : undefined}
                onDown={down ? () => update((d) => moveLift(d, dayKey, lift.key, 1)) : undefined}
                onRemove={() => update((d) => removeLift(d, dayKey, lift.key))}
              />
            </View>
          );
        })}
        <Text testID="plan-day-cap" style={[caption, { color: most.sets > MAX_SETS ? t.text : t.muted }]}>
          {fmt('planDay.cap', { sets: most.sets })}
        </Text>
        {day.lifts.length < MAX_DAY_LIFTS ? (
          <GymButton testID="plan-day-add" icon="add" label={copy['planDay.add']} onPress={() => setPicking(true)} />
        ) : (
          <Text testID="plan-day-full" style={[caption, { color: t.muted }]}>{copy['planDay.full']}</Text>
        )}

      </ScrollView>
      {(() => {
        const lift = editing ? day.lifts.find((l) => l.key === editing.key) : undefined;
        if (!editing || !lift) return null;
        const name = liftName(lift.exerciseId);
        if (editing.pad) {
          const unit = startUnit(lift, units);
          return (
            <NumberPadSheet
              kind="weight"
              title={fmt('pad.title.weight', { machine: name, what: copy['planLift.start.title'] })}
              value={editing.text}
              unitWords={spokenUnit(unit)}
              onChange={(text) => {
                setEditing({ ...editing, text });
                const w = Number(text);
                // 0 or empty is no start weight (QA 2 on #1176): this row is only for loaded lifts, where 0 means nothing set
                update((d) => setLiftFields(d, dayKey, lift.key, { startWeight: text === '' || !Number.isFinite(w) || w <= 0 ? null : { weight: Math.min(w, MAX_WEIGHT), unit } }));
              }}
              onClose={() => setEditing({ ...editing, pad: false })}
            />
          );
        }
        return (
          <PlanLiftSheet
            lift={lift}
            onChange={(patch) => update((d) => setLiftFields(d, dayKey, lift.key, patch))}
            onOpenWeight={() => setEditing({ ...editing, pad: true })}
            onClose={() => setEditing(null)}
          />
        );
      })()}
      {picking ? (
        <LiftPickerSheet
          planning
          equipment={gym?.equipment ?? {}}
          hide={hide}
          gymName={gym?.name ?? null}
          onClose={() => {
            Keyboard.dismiss();
            setPicking(false);
          }}
          onPick={(id) => {
            // The picker's search keyboard goes with it (QA 2 on #1177)
            Keyboard.dismiss();
            update((d) => addLift(d, dayKey, id));
            setPicking(false);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { padding: 22 },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { borderRadius: radii.lg, padding: 16, gap: 4 },
});
