import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { ActivityLevel, Sex } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { BirthDateSheet, formatBirthDate } from '@/setup/BirthDateSheet';
import {
  Card,
  CardLabel,
  FieldError,
  NumberInput,
  OptionRow,
  Segmented,
  SetupScreen,
  StepProgress,
  StepTitle,
  UnitsToggle,
  useSetupLayout,
  type Choice,
} from '@/setup/ui';
import { aboutYouComplete, HEIGHT_CM, useSetupDraft } from '@/state/setupDraft';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { fonts, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';

const SEX_CHOICES: readonly Choice<Sex>[] = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
];

/**
 * Activity at work (spec §8.1). Workouts are counted separately, so these
 * map conservatively: a physical job is "moderate" (×1.55), not "active".
 */
const ACTIVITY: { value: ActivityLevel; icon: string; title: string; sub: string }[] = [
  { value: 'sedentary', icon: 'desk', title: 'Desk job', sub: 'Mostly sitting, at an office or at home' },
  { value: 'light', icon: 'directions_walk', title: 'On my feet some', sub: 'Retail, teaching, walking meetings' },
  { value: 'moderate', icon: 'construction', title: 'Physical job', sub: 'Lifting or moving most of the day' },
];

const imperialRange = () => {
  const toFtIn = (cm: number) => {
    const total = Math.ceil(cm / 2.54);
    return `${Math.floor(total / 12)}′ ${total % 12}″`;
  };
  return `${toFtIn(HEIGHT_CM.min)} and ${toFtIn(HEIGHT_CM.max - 1)}`;
};

export default function SetupAboutYou() {
  const { t } = useTheme();
  const router = useRouter();
  const { stack } = useSetupLayout();
  const draft = useSetupDraft();
  const [sheetOpen, setSheetOpen] = useState(false);

  const imperial = draft.units === 'imperial';
  const heightTyped = imperial ? draft.heightFt.trim() !== '' : draft.heightCmText.trim() !== '';
  const heightError =
    draft.fieldErrors.heightCm ??
    (heightTyped && draft.heightCm == null
      ? imperial
        ? `Enter a height between ${imperialRange()}.`
        : `Enter a height between ${HEIGHT_CM.min} and ${HEIGHT_CM.max} cm.`
      : null);
  const birth = draft.birthDate ? formatBirthDate(draft.birthDate) : null;
  const complete = aboutYouComplete(draft);

  return (
    <SetupScreen
      testID="setup-1"
      actions={
        <Button title="Continue" disabled={!complete} onPress={() => router.push('/setup/2')} />
      }
    >
      <StepProgress step={1} />
      <StepTitle title="About you" sub="This sets your starting calorie target. Only you can see it." />
      <UnitsToggle value={draft.units} onChange={draft.setUnits} />

      <View style={{ gap: 12 }}>
        <View style={[styles.tiles, stack && { flexDirection: 'column' }]}>
          <View style={[styles.tile, { backgroundColor: t.surface }]}>
            <CardLabel>Height</CardLabel>
            {imperial ? (
              <View style={styles.heightRow}>
                <NumberInput
                  accessibilityLabel="Height, feet"
                  keyboardType="number-pad"
                  inputMode="numeric"
                  maxLength={1}
                  placeholder="–"
                  value={draft.heightFt}
                  onChangeText={(v) => draft.setHeightImperial(v, draft.heightIn)}
                  style={styles.ftInput}
                />
                <Text style={[styles.unitMark, { color: t.muted }]}>′</Text>
                <NumberInput
                  accessibilityLabel="Height, inches"
                  maxLength={4}
                  placeholder="–"
                  value={draft.heightIn}
                  onChangeText={(v) => draft.setHeightImperial(draft.heightFt, v)}
                  style={styles.inInput}
                />
                <Text style={[styles.unitMark, { color: t.muted }]}>″</Text>
              </View>
            ) : (
              <View style={styles.heightRow}>
                <NumberInput
                  accessibilityLabel="Height in centimetres"
                  maxLength={5}
                  placeholder="–"
                  value={draft.heightCmText}
                  onChangeText={draft.setHeightMetric}
                  style={styles.cmInput}
                />
                <Text style={[styles.unitWord, { color: t.muted }]}>cm</Text>
              </View>
            )}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={birth ? `Birth date, ${birth.full}` : 'Birth date, not set'}
            accessibilityHint="Opens the date picker"
            onPress={() => setSheetOpen(true)}
            style={[styles.tile, styles.dateTile, { backgroundColor: t.surface }]}
          >
            <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
              <CardLabel>Birth date</CardLabel>
              <Text
                maxFontSizeMultiplier={1.6}
                style={[styles.tileValue, { color: birth ? t.text : t.muted }]}
              >
                {birth ? birth.short : 'Choose'}
              </Text>
            </View>
            <Icon name="calendar_month" size={20} color={t.muted} />
          </Pressable>
        </View>
        <FieldError message={heightError} />
        <FieldError message={draft.fieldErrors.birthDate} />

        <Card>
          <CardLabel>Sex (for the calorie formula)</CardLabel>
          <Segmented label="Sex" choices={SEX_CHOICES} value={draft.sex} onChange={draft.setSex} />
          <FieldError message={draft.fieldErrors.sex} />
        </Card>

        <Card>
          <CardLabel>Activity at work</CardLabel>
          <View accessibilityRole="radiogroup" accessibilityLabel="Activity at work" style={{ gap: 8 }}>
            {ACTIVITY.map((a) => (
              <OptionRow
                key={a.value}
                icon={a.icon}
                title={a.title}
                sub={a.sub}
                selected={draft.activityLevel === a.value}
                onPress={() => draft.setActivityLevel(a.value)}
              />
            ))}
          </View>
          <FieldError message={draft.fieldErrors.activityLevel} />
          <Text style={[styles.note, { color: t.muted }]}>
            Workouts don’t change this. They’re counted separately and never added to what you can eat.
          </Text>
        </Card>
      </View>

      {sheetOpen ? (
        <BirthDateSheet
          visible
          initial={draft.birthDate}
          onCancel={() => setSheetOpen(false)}
          onDone={(date) => {
            draft.setBirthDate(date);
            setSheetOpen(false);
          }}
        />
      ) : null}
    </SetupScreen>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', gap: 12 },
  tile: {
    flex: 1,
    minWidth: 0,
    minHeight: 64,
    borderRadius: radii.md,
    paddingLeft: 16,
    paddingRight: 12,
    paddingTop: 10,
    paddingBottom: 6,
    justifyContent: 'center',
  },
  dateTile: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingBottom: 10 },
  tileValue: { fontFamily: fonts.numeral600, fontSize: 20, lineHeight: 26, fontVariant: ['tabular-nums'] },
  heightRow: { flexDirection: 'row', alignItems: 'center' },
  ftInput: { minWidth: 24, textAlign: 'right' },
  inInput: { minWidth: 34, marginLeft: 8, textAlign: 'right' },
  cmInput: { minWidth: 48 },
  unitMark: { fontFamily: fonts.numeral600, fontSize: 20, marginLeft: 2 },
  unitWord: { ...sectionLabel, textTransform: 'none', marginLeft: 6 },
  note: { fontFamily: fonts.body400, fontSize: 12, lineHeight: 17 },
});
