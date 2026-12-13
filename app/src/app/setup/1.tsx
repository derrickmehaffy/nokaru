import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { useRouter } from 'expo-router';
import type { ActivityLevel } from '@nokaru/shared';

import { Button, TextLink } from '@/auth/ui/kit';
import { BirthDateSheet, formatBirthDate } from '@/setup/BirthDateSheet';
import { FORMULA_BASES, FORMULA_BASIS_COPY } from '@/setup/formulaBasis';
import {
  Card,
  CardLabel,
  FieldError,
  NumberInput,
  OptionRow,
  SetupScreen,
  StepProgress,
  StepTitle,
  UnitsToggle,
  useSetupLayout,
} from '@/setup/ui';
import { aboutYouComplete, aboutYouMissing, HEIGHT_CM, missingScrollY, useSetupDraft, type AboutYouField } from '@/state/setupDraft';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';

/**
 * "Your usual day" (owner decision): stored as activityLevel for context only. The
 * starting target is ×1.2 whatever the answer (spec §10); week 4 adapts it. "Active"
 * keeps the earlier conservative mapping to 'moderate'.
 */
const ACTIVITY: { value: ActivityLevel; icon: string; title: string; sub: string }[] = [
  { value: 'sedentary', icon: 'chair', title: 'Mostly sitting', sub: 'At a desk, at home or driving' },
  { value: 'light', icon: 'directions_walk', title: 'On your feet some of the day', sub: 'Retail, teaching, walking meetings' },
  { value: 'moderate', icon: 'construction', title: 'Active', sub: 'Lifting or moving most of the day' },
];

/** "Still to answer: …" beside a disabled Continue. */
const MISSING_COPY: Record<AboutYouField, string> & { lead: string; go: string; show: string } = {
  lead: 'Still to answer:',
  go: 'Shows it',
  show: 'Show',
  height: 'Height',
  birthDate: 'Birth date',
  formulaBasis: 'Body basis',
  activityLevel: 'Your usual day',
};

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
  // "Still to answer" beside a disabled Continue (UI/UX deep dive): it names what's missing and
  // scrolls to the first one. Positions are within the answers' block, which sits at `blockY`.
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const blockY = useRef(0);
  const fieldY = useRef<Record<AboutYouField, number>>({ height: 0, birthDate: 0, formulaBasis: 0, activityLevel: 0 });
  const missing = aboutYouMissing(draft);
  const goToMissing = () => {
    const y = missingScrollY(missing, blockY.current, fieldY.current);
    if (y !== null) scrollRef.current?.scrollTo({ y, animated: true });
  };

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
      scrollRef={scrollRef}
      actions={
        <View style={{ gap: 8 }}>
          {!complete ? (
            <Pressable
              testID="setup-1-missing"
              accessibilityRole="button"
              accessibilityLabel={`${MISSING_COPY.lead} ${missing.map((f) => MISSING_COPY[f]).join(', ')}. ${MISSING_COPY.go}`}
              onPress={goToMissing}
              style={styles.missing}
            >
              <Text style={[caption, { color: t.text, flex: 1 }]}>
                {`${MISSING_COPY.lead} ${missing.map((f) => MISSING_COPY[f]).join(', ')}`}
              </Text>
              {/* A word, not an arrow: the missing answer may be above or below */}
              <Text style={[caption, { color: t.accent, fontFamily: fonts.body600 }]}>{MISSING_COPY.show}</Text>
            </Pressable>
          ) : null}
          <Button title="Continue" disabled={!complete} onPress={() => router.push('/setup/2')} />
        </View>
      }
    >
      <StepProgress step={1} />
      <StepTitle title="About you" sub="This sets your starting calorie target. Only you can see it." />
      {/* Up here, not above Continue (UI/UX deep dive): still reachable before setup is done, the one
          place someone in setup can delete their account, but never where Continue is tapped */}
      <View style={styles.deleteRow}>
        <TextLink title="Delete account" onPress={() => router.push('/settings/delete-account')} />
      </View>
      <UnitsToggle value={draft.units} onChange={draft.setUnits} />

      <View testID="setup-1-answers" style={{ gap: 12 }} onLayout={(e) => (blockY.current = e.nativeEvent.layout.y)}>
        <View testID="setup-1-tiles" onLayout={(e: LayoutChangeEvent) => {
            fieldY.current.height = e.nativeEvent.layout.y;
            fieldY.current.birthDate = e.nativeEvent.layout.y;
          }} style={[styles.tiles, stack && { flexDirection: 'column' }]}>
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

        <View testID="setup-1-basis" onLayout={(e: LayoutChangeEvent) => (fieldY.current.formulaBasis = e.nativeEvent.layout.y)}>
        <Card>
          <CardLabel>{FORMULA_BASIS_COPY.label}</CardLabel>
          <View
            testID="formula-basis"
            accessibilityRole="radiogroup"
            accessibilityLabel={FORMULA_BASIS_COPY.label}
            style={{ gap: 8 }}
          >
            {FORMULA_BASES.map((b) => {
              const on = draft.formulaBasis === b;
              return (
                <Pressable
                  key={b}
                  testID={`formula-basis-${b}`}
                  accessibilityRole="radio"
                  accessibilityLabel={FORMULA_BASIS_COPY.choices[b]}
                  accessibilityState={{ checked: on }}
                  onPress={() => draft.setFormulaBasis(b)}
                  style={[
                    styles.basisRow,
                    { backgroundColor: on ? t.surfaceHi : t.surface2 },
                    on && { borderColor: t.accentSoft, borderWidth: 1 },
                  ]}
                >
                  <Icon name={on ? 'radio_button_checked' : 'radio_button_unchecked'} color={on ? t.accent : t.muted} />
                  <Text style={[styles.basisText, { color: t.text }]}>{FORMULA_BASIS_COPY.choices[b]}</Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            testID="formula-basis-not-sure"
            accessibilityRole="button"
            accessibilityLabel={`${FORMULA_BASIS_COPY.notSure} Choose ${FORMULA_BASIS_COPY.choices.average}`}
            onPress={() => draft.setFormulaBasis('average')}
            style={styles.notSure}
          >
            <Text style={[styles.notSureText, { color: t.accent }]}>{FORMULA_BASIS_COPY.notSure}</Text>
          </Pressable>
          <Text style={[styles.note, { color: t.muted }]}>{FORMULA_BASIS_COPY.help}</Text>
          <FieldError message={draft.fieldErrors.formulaBasis} />
        </Card>

        </View>

        <View testID="setup-1-day" onLayout={(e: LayoutChangeEvent) => (fieldY.current.activityLevel = e.nativeEvent.layout.y)}>
        <Card>
          <CardLabel>Your usual day</CardLabel>
          <View accessibilityRole="radiogroup" accessibilityLabel="Your usual day" style={{ gap: 8 }}>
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
            This doesn’t change your starting target. Workouts are counted separately and never added to what you can eat.
          </Text>
        </Card>
        </View>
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
  missing: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  deleteRow: { alignItems: 'flex-start', marginTop: -8 },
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
  // 48 dp wide touch targets (were 24 and 34)
  ftInput: { minWidth: 48, textAlign: 'right' },
  inInput: { minWidth: 48, marginLeft: 8, textAlign: 'right' },
  cmInput: { minWidth: 48 },
  unitMark: { fontFamily: fonts.numeral600, fontSize: 20, marginLeft: 2 },
  unitWord: { ...sectionLabel, textTransform: 'none', marginLeft: 6 },
  note: { fontFamily: fonts.body400, fontSize: 12, lineHeight: 17 },
  basisRow: {
    minHeight: 48,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  basisText: { fontFamily: fonts.body500, fontSize: 15, lineHeight: 20, flex: 1 },
  notSure: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  notSureText: { fontFamily: fonts.body600, fontSize: 15, textDecorationLine: 'underline' },
});
