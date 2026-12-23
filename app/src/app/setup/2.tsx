import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, useRouter, type Href } from 'expo-router';
import { localDateOf } from '@nokaru/shared';

import { Banner, Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { deviceTimeZone, setupTargetsVersion } from '@/setup/profile';
import { milestoneCount, milestoneLine, revealTargets } from '@/setup/targets';
import {
  CardLabel,
  OptionRow,
  FieldError,
  HERO_MAX_SCALE,
  NumberInput,
  SetupScreen,
  SquareBack,
  Staircase,
  StepProgress,
  StepTitle,
  TargetsCard,
  UnitsToggle,
  useSetupLayout,
} from '@/setup/ui';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { aboutYouComplete, kgToWeightText, setupGoalWeightKg, useSetupDraft, weightsComplete } from '@/state/setupDraft';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';

export default function SetupGoal() {
  const { t } = useTheme();
  const router = useRouter();
  const { wide, stack } = useSetupLayout();
  const draft = useSetupDraft();
  // "Keep my weight steady" (maintenance.md §5) is offered only while the server announces it
  const goalChoice = useAppConfig((c) => c.maintenanceGoal);
  const steady = goalChoice && draft.goal === 'maintain';
  const goalKg = steady ? setupGoalWeightKg(draft) : draft.goalWeightKg;

  const unitWord = draft.units === 'imperial' ? 'lb' : 'kg';
  const unitName = draft.units === 'imperial' ? 'pounds' : 'kilograms';
  const ready = aboutYouComplete(draft) && weightsComplete({ ...draft, goal: steady ? 'maintain' : 'lose' });

  const targets = useMemo(() => {
    if (!ready) return null;
    return revealTargets({
      formulaBasis: draft.formulaBasis!,
      birthDate: draft.birthDate!,
      heightCm: draft.heightCm!,
      startWeightKg: draft.startWeightKg!,
      goalWeightKg: goalKg!,
      units: draft.units,
      asOf: localDateOf(new Date(now()), deviceTimeZone()),
      targetsVersion: setupTargetsVersion(),
      goal: steady ? 'maintain' : 'lose',
    });
  }, [ready, draft.formulaBasis, draft.birthDate, draft.heightCm, draft.startWeightKg, goalKg, draft.units, steady]);

  // Step 1 isn't done (e.g. the app restarted and the in-memory draft is gone).
  if (!aboutYouComplete(draft)) return <Redirect href="/setup/1" />;

  const milestones =
    !steady && draft.startWeightKg != null && draft.goalWeightKg != null
      ? milestoneLine(draft.startWeightKg, draft.goalWeightKg, draft.units)
      : null;

  const weightError = (msg: string | undefined, text: string, kg: number | null) =>
    msg ?? (text.trim() !== '' && kg == null ? `Enter a weight in ${unitName}.` : null);

  const weightTile = (
    key: 'start' | 'goal',
    title: string,
    a11y: string,
    text: string,
    onChange: (v: string) => void,
  ) => (
    <View style={[styles.weightTile, wide && styles.weightTileWide, { backgroundColor: t.surface }]}>
      <CardLabel>{title}</CardLabel>
      <View style={styles.weightRow}>
        <NumberInput
          testID={`weight-${key}`}
          accessibilityLabel={`${a11y} in ${unitName}`}
          maxLength={6}
          size={40}
          placeholder="–"
          value={text}
          onChangeText={onChange}
          style={styles.weightInput}
        />
        <Text maxFontSizeMultiplier={HERO_MAX_SCALE} style={[styles.weightUnit, { color: t.muted }]}>
          {unitWord}
        </Text>
      </View>
    </View>
  );

  const startErr = weightError(draft.fieldErrors.startWeightKg, draft.startWeightText, draft.startWeightKg);
  const goalErr = weightError(draft.fieldErrors.goalWeightKg, draft.goalWeightText, draft.goalWeightKg);
  const otherErrors = (['heightCm', 'birthDate', 'formulaBasis', 'activityLevel', 'form'] as const)
    .map((f) => draft.fieldErrors[f])
    .filter(Boolean);

  const card = (
    <TargetsCard
      targets={targets}
      inner={wide}
      placeholder={steady ? 'Enter your weight to see your targets.' : 'Enter both weights to see your targets.'}
    />
  );

  return (
    <SetupScreen
      testID="setup-2"
      aside={<ScrollView contentContainerStyle={{ flexGrow: 1 }}>{card}</ScrollView>}
      actions={
        <View style={{ gap: 12 }}>
          {otherErrors.length > 0 ? (
            <Banner title="Some details need another look">{otherErrors.join(' ')}</Banner>
          ) : null}
          <View style={styles.actions}>
            <SquareBack onPress={() => (router.canGoBack() ? router.back() : router.replace('/setup/1'))} />
            <View style={{ flex: 1 }}>
              <Button title="Continue" disabled={!ready} onPress={() => router.push('/setup/3' as Href)} />
            </View>
          </View>
        </View>
      }
    >
      <StepProgress step={2} />
      <StepTitle
        big={wide}
        title="Where you’re starting"
        sub={
          wide
            ? 'Weigh in first thing in the morning if you can. The targets on the left update as you type.'
            : 'Weigh in first thing in the morning if you can.'
        }
      />
      {goalChoice ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Your goal" style={{ gap: 8 }}>
          <OptionRow
            icon="trending_down"
            title="Lose weight"
            sub="A moderate deficit, tuned to your trend."
            selected={!steady}
            onPress={() => draft.setGoal('lose')}
          />
          <OptionRow
            icon="trending_flat"
            title="Keep my weight steady"
            sub="No deficit. Nokaru helps you hold your weight where it is."
            selected={steady}
            onPress={() => draft.setGoal('maintain')}
          />
        </View>
      ) : null}
      <UnitsToggle value={draft.units} onChange={draft.setUnits} />
      <View style={{ gap: 8 }}>
        <View style={[styles.weights, stack && { flexDirection: 'column' }]}>
          {weightTile('start', 'Today', 'Starting weight', draft.startWeightText, draft.setStartWeight)}
          {steady ? null : weightTile('goal', 'Goal', 'Goal weight', draft.goalWeightText, draft.setGoalWeight)}
        </View>
        <FieldError message={startErr} />
        {steady ? null : <FieldError message={goalErr} />}
        {!steady && draft.startWeightKg != null && draft.goalWeightKg != null && draft.goalWeightKg >= draft.startWeightKg ? (
          <View style={styles.note} accessibilityLiveRegion="polite">
            <Icon name="info" size={16} color={t.muted} />
            <Text style={[styles.caption, { color: t.muted, flex: 1 }]}>
              Your goal is at or above your start weight. Targets here are for losing weight.
            </Text>
          </View>
        ) : null}
        {milestones && !wide ? <Text style={[styles.caption, { color: t.muted }]}>{milestones}</Text> : null}
      </View>
      {wide && milestones && draft.startWeightKg != null && draft.goalWeightKg != null ? (
        <Staircase
          count={milestoneCount(draft.startWeightKg, draft.goalWeightKg)}
          startLabel={`${kgToWeightText(draft.startWeightKg, draft.units)} ${unitWord}`}
          goalLabel={`${kgToWeightText(draft.goalWeightKg, draft.units)} ${unitWord}`}
          line={milestones}
        />
      ) : null}
      {wide ? null : card}
    </SetupScreen>
  );
}

const styles = StyleSheet.create({
  weights: { flexDirection: 'row', gap: 12 },
  weightTile: { flex: 1, minWidth: 0, borderRadius: radii.md, paddingTop: 14, paddingHorizontal: 14, paddingBottom: 6, gap: 2 },
  weightTileWide: { borderRadius: radii.lg, paddingTop: 18, paddingHorizontal: 18 },
  weightRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  weightInput: { flexShrink: 1, minWidth: 40, letterSpacing: -0.8 },
  weightUnit: { fontFamily: fonts.body400, fontSize: 15 },
  actions: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  caption: { ...body, fontSize: 12, lineHeight: 16 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
