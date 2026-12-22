import { useState, type ReactNode } from 'react';
import { useRouter, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { copy, fmt } from './copy';
import { isLighterWeek, planLiftLine } from './planText';
import { editableDraft } from './planEditor';
import { usePlanEditor } from './planEditorStore';
import { useActivePlan, useTrainingPlans, type RunnablePlan } from './trainingPlans';
import { GymButton } from './ui';

/**
 * Settings › Gym › Your plan › a plan, read-only (training-plans.md §2, §2a, §5): its name, the week
 * shown with a stepper to look ahead, and each day in order with its lifts' library names, sets in
 * that week (lighter weeks marked), reps and rest. For the plan in use it starts on the week of the
 * next workout and names that day. Plan and day names are the user's text: plain Text, wrapping in
 * full. Edit opens the plan editor (training-plans.md §7a) for a plan this build can edit whole.
 */
export function TrainingPlanScreen({ clientId }: { clientId: string }) {
  const { t } = useTheme();
  const on = useAppConfig((c) => c.trainingPlans);
  return (
    <View testID="training-plan" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={copy['plans.title']} eyebrow="Gym" back />
      {on ? <PlanBody clientId={clientId} /> : <Text style={[body, styles.pad, { color: t.muted }]}>{copy['plans.off']}</Text>}
    </View>
  );
}

function PlanBody({ clientId }: { clientId: string }) {
  const { t } = useTheme();
  const db = useDb();
  const plan = useTrainingPlans(db).find((p) => p.row.clientId === clientId)?.plan ?? null;
  const active = useActivePlan(db);
  if (!plan) {
    return (
      <Text testID="plan-gone" style={[body, styles.pad, { color: t.muted }]}>
        {copy['plans.gone']}
      </Text>
    );
  }
  const position = active?.plan.clientId === clientId ? active.position : null;
  return <PlanView key={`${plan.clientId}:${plan.revision}`} plan={plan} position={position} header={<EditButton clientId={clientId} />} />;
}

/**
 * "Edit plan" (training-plans.md §7a): opens the editor on this plan. A plan not yet on the server,
 * or one holding something this build can't keep whole, says why instead.
 */
function EditButton({ clientId }: { clientId: string }) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const row = useTrainingPlans(db).find((p) => p.row.clientId === clientId)?.row ?? null;
  if (!row) return null;
  const draft = editableDraft(row);
  if (!draft) {
    return (
      <Text testID="plan-edit-why" style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>
        {row.documentId ? copy['planEdit.cantEdit'] : copy['planEdit.wait']}
      </Text>
    );
  }
  return (
    <GymButton
      testID="plan-edit-open"
      icon="edit"
      label={copy['planEdit.open']}
      onPress={() => {
        usePlanEditor.getState().open(draft);
        router.push('/settings/plan-edit' as Href);
      }}
    />
  );
}

/** A plan's weeks and days, read-only. `header` goes under the name (the plan library's template details). */
export function PlanView({
  plan,
  position,
  header,
}: {
  plan: RunnablePlan;
  position: { dayIndex: number; week: number; beyondPlan: boolean } | null;
  header?: ReactNode;
}) {
  const { t } = useTheme();
  const [week, setWeek] = useState(() => Math.min(Math.max(1, position?.week ?? 1), plan.weeks));
  const lighter = isLighterWeek(plan, week);
  const nextDay = position && position.week === week ? position.dayIndex : null;

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text testID="plan-name" accessibilityRole="header" style={[title, { color: t.text, paddingHorizontal: 6 }]}>
        {plan.name}
      </Text>
      {position ? (
        <View style={styles.pad6}>
          <Text testID="plan-in-use" style={[caption, { color: t.muted }]}>
            {copy['plans.inUse']}
          </Text>
          {position.beyondPlan ? (
            <Text testID="plan-beyond" style={[caption, { color: t.muted }]}>
              {fmt('plans.beyond', { week: plan.weeks })}
            </Text>
          ) : null}
        </View>
      ) : null}
      {header}

      {/* The lighter-week line sits under the row, never in it: the ‹ › buttons stay where the thumb
          left them from week to week (QA 2 on #854: the line pushed them ~90 px down) */}
      <View testID="plan-stepper" style={[styles.stepper, { backgroundColor: t.surface }]}>
        <StepButton icon="chevron_left" label={copy['plans.week.prev']} testID="plan-week-prev" disabled={week <= 1} onPress={() => setWeek((w) => Math.max(1, w - 1))} />
        <View style={styles.weekText} accessible accessibilityLiveRegion="polite" testID="plan-week">
          <Text style={[body, { color: t.text, fontFamily: fonts.body600, textAlign: 'center' }]}>{fmt('plans.week', { week, weeks: plan.weeks })}</Text>
        </View>
        <StepButton icon="chevron_right" label={copy['plans.week.next']} testID="plan-week-next" disabled={week >= plan.weeks} onPress={() => setWeek((w) => Math.min(plan.weeks, w + 1))} />
      </View>
      {lighter ? (
        <Text testID="plan-lighter" accessibilityLiveRegion="polite" style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>
          {copy['plans.lighter']}
        </Text>
      ) : null}

      {plan.days.map((day, i) => (
        <View key={day.key} testID={`plan-day-${i}`} style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[caption, { color: t.muted }]}>{fmt('plans.day', { n: i + 1 })}</Text>
          <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
            {day.name}
          </Text>
          {nextDay === i ? (
            <Text testID="plan-next-day" style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>
              {fmt('plans.next', { week })}
            </Text>
          ) : null}
          {day.lifts.map((lift) => {
            const line = planLiftLine(plan, lift, week);
            return (
              <View key={lift.key} testID={`plan-lift-${lift.key}`} accessible style={[styles.lift, { borderTopColor: t.border }]}>
                <Text style={[body, { color: t.text }]}>{line.name}</Text>
                <Text style={[caption, { color: t.muted }]}>{line.detail}</Text>
              </View>
            );
          })}
        </View>
      ))}

      <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{copy['plans.web']}</Text>
    </ScrollView>
  );
}

function StepButton({ icon, label: a11y, testID, disabled, onPress }: { icon: string; label: string; testID: string; disabled: boolean; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.step, { backgroundColor: t.surface2, opacity: disabled ? 0.4 : 1 }]}
    >
      <Icon name={icon} size={24} color={t.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  pad: { padding: 22 },
  pad6: { paddingHorizontal: 6, gap: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radii.lg, padding: 8 },
  weekText: { flex: 1, gap: 2 },
  step: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: radii.lg, padding: 16, gap: 4 },
  lift: { paddingTop: 8, marginTop: 4, gap: 2, borderTopWidth: StyleSheet.hairlineWidth },
});
