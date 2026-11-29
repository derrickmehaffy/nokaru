import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { localDateOf } from '@nokaru/shared';

import { profileSaved } from '@/auth/state';
import { Banner, Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { seedStartWeighIn } from '@/features/progress/logic';
import { buildProfileInput, deviceTimeZone, saveProfile } from '@/setup/profile';
import { milestoneCount, milestoneLine, revealTargets } from '@/setup/targets';
import {
  CardLabel,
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
import { setProfile } from '@/state/profile';
import { useSettings } from '@/state/settings';
import { aboutYouComplete, kgToWeightText, useSetupDraft, weightsComplete } from '@/state/setupDraft';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';

type SaveState = 'idle' | 'saving' | 'failed';

export default function SetupGoal() {
  const { t } = useTheme();
  const router = useRouter();
  const db = useDb();
  const { wide, stack } = useSetupLayout();
  const draft = useSetupDraft();
  const theme = useSettings((s) => s.themePreference);
  const [save, setSave] = useState<SaveState>('idle');
  const [saved, setSaved] = useState(false);

  const unitWord = draft.units === 'imperial' ? 'lb' : 'kg';
  const unitName = draft.units === 'imperial' ? 'pounds' : 'kilograms';
  const ready = aboutYouComplete(draft) && weightsComplete(draft);

  const targets = useMemo(() => {
    if (!ready) return null;
    return revealTargets({
      sex: draft.sex!,
      birthDate: draft.birthDate!,
      heightCm: draft.heightCm!,
      activityLevel: draft.activityLevel!,
      startWeightKg: draft.startWeightKg!,
      goalWeightKg: draft.goalWeightKg!,
      units: draft.units,
      asOf: localDateOf(new Date(now()), deviceTimeZone()),
    });
  }, [ready, draft.sex, draft.birthDate, draft.heightCm, draft.activityLevel, draft.startWeightKg, draft.goalWeightKg, draft.units]);

  // Saved: the gate is routing to the tabs and the draft is being cleared.
  if (saved) return <View style={{ flex: 1, backgroundColor: t.bg }} />;
  // Step 1 isn't done (e.g. the app restarted and the in-memory draft is gone).
  if (!aboutYouComplete(draft)) return <Redirect href="/setup/1" />;

  const milestones =
    draft.startWeightKg != null && draft.goalWeightKg != null
      ? milestoneLine(draft.startWeightKg, draft.goalWeightKg, draft.units)
      : null;

  const finish = async () => {
    setSave('saving');
    const input = buildProfileInput(useSetupDraft.getState(), { theme });
    const result = await saveProfile(input);
    if (result.ok) {
      setSaved(true);
      // The start weight is the first weigh-in (once per account; a setup re-run adds none).
      if (input.startWeightKg != null && input.timezone) {
        seedStartWeighIn(db, { startWeightKg: input.startWeightKg, timezone: input.timezone, at: now() }).catch(
          (e: unknown) => console.warn('setup: could not log the start weigh-in', e),
        );
      }
      // Today needs the profile at once (offline too); /api/me refreshes it later.
      if (result.profile) setProfile(result.profile);
      // Status becomes member at once; the /api/me refresh runs in the background.
      void profileSaved();
      router.replace('/');
      useSetupDraft.getState().reset();
      return;
    }
    if (result.kind === 'invalid') {
      useSetupDraft.getState().setFieldErrors(result.fieldErrors);
      setSave('idle');
      return;
    }
    // signedOut: the gate is already routing to sign-in.
    setSave(result.kind === 'retry' ? 'failed' : 'idle');
  };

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
  const otherErrors = (['heightCm', 'birthDate', 'sex', 'activityLevel', 'form'] as const)
    .map((f) => draft.fieldErrors[f])
    .filter(Boolean);

  const card = (
    <TargetsCard
      targets={targets}
      inner={wide}
      placeholder="Enter both weights to see your targets."
    />
  );

  return (
    <SetupScreen
      testID="setup-2"
      aside={<ScrollView contentContainerStyle={{ flexGrow: 1 }}>{card}</ScrollView>}
      actions={
        <View style={{ gap: 12 }}>
          {save === 'failed' ? (
            <Banner action={<Button variant="secondary" icon="refresh" title="Retry" onPress={() => void finish()} />}>
              Couldn’t save. Try again.
            </Banner>
          ) : null}
          {otherErrors.length > 0 ? (
            <Banner title="Some details need another look">{otherErrors.join(' ')}</Banner>
          ) : null}
          <View style={styles.actions}>
            <SquareBack onPress={() => (router.canGoBack() ? router.back() : router.replace('/setup/1'))} />
            <View style={{ flex: 1 }}>
              <Button
                title="Finish"
                busy={save === 'saving'}
                disabled={!ready}
                onPress={() => void finish()}
              />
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
      <UnitsToggle value={draft.units} onChange={draft.setUnits} />
      <View style={{ gap: 8 }}>
        <View style={[styles.weights, stack && { flexDirection: 'column' }]}>
          {weightTile('start', 'Today', 'Starting weight', draft.startWeightText, draft.setStartWeight)}
          {weightTile('goal', 'Goal', 'Goal weight', draft.goalWeightText, draft.setGoalWeight)}
        </View>
        <FieldError message={startErr} />
        <FieldError message={goalErr} />
        {draft.startWeightKg != null && draft.goalWeightKg != null && draft.goalWeightKg >= draft.startWeightKg ? (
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
