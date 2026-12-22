import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { emaTrend, goalOf, type FormulaBasis, type Profile } from '@nokaru/shared';

import { Button, Field } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { latestWeighIn, weighInWindow } from '@/data/queries';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useProfileToday } from '@/features/gym/profileDate';
import { ConfirmSheet } from '@/ui/ConfirmSheet';
import { saveProfileChange, type SaveResult } from '@/features/settings/targets';
import { groupThousands } from '@/features/today/logic';
import { Row, Section, SettingsScreen, Sheet, Toast } from '@/features/settings/ui';
import { ACTIVITY } from '@/setup/activity';
import { BirthDateSheet, formatBirthDate } from '@/setup/BirthDateSheet';
import { FORMULA_BASES, FORMULA_BASIS_COPY } from '@/setup/formulaBasis';
import { FieldError, OptionRow } from '@/setup/ui';
import type { ProfilePatch } from '@/state/profilePatch';
import { useProfile } from '@/state/profile';
import { cmToFtIn, HEIGHT_CM, kgToWeightText } from '@/state/setupDraft';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';

import { PROFILE_COPY as C } from './copy';
import { basisChange, goalSwitchPatch, heightSpoken, heightText, parseGoal, parseHeight, steadyCentreKg, weightText, joinNote } from './logic';
import { useUnitPrefs } from '@/units/display';
import { weightSpoken } from '@/units/weight';

type Units = Profile['units'];
type Open = null | 'height' | 'birth' | 'goal' | 'toSteady' | 'toLose';

const RESULT_NOTE: Record<SaveResult, string> = { sent: C.saved, pending: C.pending, invalid: C.invalid, failed: C.failed };

/**
 * Settings › Profile (UI/UX deep dive #5), behind the name card: height, birth date, body
 * basis, usual day, current and goal weight. Each change is saved on its own through the offline
 * profile patch; targets left on auto follow at once. The starting weight stays the setup baseline
 * (it's what progress and the computed target count from); current weight is a weigh-in.
 */
export function ProfileScreen() {
  const { t } = useTheme();
  const showBoth = useUnitPrefs().showBoth;
  const db = useDb();
  const router = useRouter();
  const profile = useProfile((s) => s.profile);
  // The newest day's weigh-in by the shared pick, as Progress (#1036)
  const latest = useLive(() => latestWeighIn(db), [db], ['weight_entries']);
  // Maintenance mode (maintenance.md §5): the goal choice, only while the server announces it
  const goalChoice = useAppConfig((c) => c.maintenanceGoal);
  const today = useProfileToday();
  const trendKg = useLive(() => emaTrend(weighInWindow(db, today)).at(-1)?.trendKg ?? null, [db, today], ['weight_entries']);
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (!profile) {
    return (
      <SettingsScreen title={C.title}>
        <Text style={[body, { color: t.muted }]}>Loading…</Text>
      </SettingsScreen>
    );
  }
  const units = profile.units;

  const save = async (patch: ProfilePatch, extra?: string | null) => {
    setBusy(true);
    const r = await saveProfileChange(db, patch);
    setBusy(false);
    setOpen(null);
    setNote(r === 'sent' || r === 'pending' ? joinNote(RESULT_NOTE[r], extra) : RESULT_NOTE[r]);
  };
  const setBasis = (b: FormulaBasis) => {
    if (b === profile.formulaBasis) return;
    const { patch, raisedTo } = basisChange(profile, b);
    void save(patch, raisedTo ? C.raised(groupThousands(raisedTo)) : null);
  };

  const birth = formatBirthDate(profile.birthDate);
  const manual = profile.calorieTarget !== null;
  const steady = goalChoice && goalOf(profile) === 'maintain';
  const centreKg = steadyCentreKg(trendKg, latest?.weightKg ?? null, profile.startWeightKg);

  return (
    <SettingsScreen
      title={C.title}
      keyboard
      overlay={
        <>
          {open === 'height' ? <HeightSheet units={units} cm={profile.heightCm} busy={busy} onSave={(cm) => void save({ heightCm: cm })} onDismiss={() => setOpen(null)} /> : null}
          {open === 'goal' ? <GoalSheet units={units} kg={profile.goalWeightKg} busy={busy} onSave={(kg) => void save({ goalWeightKg: kg })} onDismiss={() => setOpen(null)} /> : null}
          {open === 'birth' ? (
            <BirthDateSheet visible initial={profile.birthDate} onCancel={() => setOpen(null)} onDone={(date) => void save({ birthDate: date })} />
          ) : null}
          <ConfirmSheet
            open={open === 'toSteady'}
            title={C.toSteadyTitle}
            message={(manual ? C.toSteadyMessageManual : C.toSteadyMessage)(weightText(centreKg, units, showBoth))}
            confirm={C.toSteadyConfirm}
            cancel={C.keepAsIs}
            busy={busy}
            testID="profile-to-steady"
            onConfirm={() => void save(goalSwitchPatch('maintain', centreKg))}
            onCancel={() => setOpen(null)}
          />
          {open === 'toLose' ? (
            <GoalSheet
              units={units}
              kg={profile.goalWeightKg}
              busy={busy}
              toLose={{ belowKg: centreKg, now: weightText(centreKg, units, showBoth) }}
              onSave={(kg) => void save(goalSwitchPatch('lose', kg))}
              onDismiss={() => setOpen(null)}
            />
          ) : null}
          <Toast message={note} onHide={() => setNote(null)} />
        </>
      }
    >
      {/* Units moved to Settings › Appearance & units (settings audit 2026-12-17, G) */}
      <Section title={C.aboutYou}>
        <Row testID="profile-height" title={C.height} value={heightText(profile.heightCm, units, showBoth)} onPress={() => setOpen('height')} accessibilityLabel={`${C.height}, ${heightSpoken(profile.heightCm, units, showBoth)}`} />
        <Row testID="profile-birth" title={C.birthDate} value={birth.short} onPress={() => setOpen('birth')} accessibilityLabel={`${C.birthDate}, ${birth.full}`} last />
      </Section>

      <Section title={FORMULA_BASIS_COPY.label}>
        <View testID="profile-basis" accessibilityRole="radiogroup" accessibilityLabel={FORMULA_BASIS_COPY.label} style={styles.group}>
          {FORMULA_BASES.map((b) => {
            const on = profile.formulaBasis === b;
            return (
              <Pressable
                key={b}
                testID={`profile-basis-${b}`}
                accessibilityRole="radio"
                accessibilityLabel={FORMULA_BASIS_COPY.choices[b]}
                accessibilityState={{ checked: on, disabled: busy }}
                disabled={busy}
                onPress={() => setBasis(b)}
                style={[styles.choice, { backgroundColor: on ? t.surfaceHi : t.surface2 }, on && { borderColor: t.accentSoft, borderWidth: 1 }]}
              >
                <Icon name={on ? 'radio_button_checked' : 'radio_button_unchecked'} color={on ? t.accent : t.muted} />
                <Text style={[body, { color: t.text, flex: 1 }]}>{FORMULA_BASIS_COPY.choices[b]}</Text>
              </Pressable>
            );
          })}
          <Text style={[caption, styles.note, { color: t.muted }]}>{FORMULA_BASIS_COPY.help}</Text>
        </View>
      </Section>

      <Section title={C.usualDay}>
        <View accessibilityRole="radiogroup" accessibilityLabel={C.usualDay} style={styles.group}>
          {ACTIVITY.map((a) => (
            <OptionRow
              key={a.value}
              icon={a.icon}
              title={a.title}
              sub={a.sub}
              selected={profile.activityLevel === a.value}
              onPress={() => (profile.activityLevel === a.value || busy ? undefined : void save({ activityLevel: a.value }))}
            />
          ))}
          <Text style={[caption, styles.note, { color: t.muted }]}>{C.usualDayNote}</Text>
        </View>
      </Section>

      {goalChoice ? (
        <Section title={C.goalSection}>
          <View testID="profile-goal-choice" accessibilityRole="radiogroup" accessibilityLabel={C.goalSection} style={styles.group}>
            <OptionRow icon="trending_down" title={C.goalLose} sub={C.goalLoseSub} selected={!steady} onPress={() => (!steady || busy ? undefined : setOpen('toLose'))} />
            <OptionRow icon="trending_flat" title={C.goalSteady} sub={C.goalSteadySub} selected={steady} onPress={() => (steady || busy ? undefined : setOpen('toSteady'))} />
          </View>
        </Section>
      ) : null}

      <Section title={C.weight}>
        <Row
          testID="profile-current"
          title={C.current}
          sub={latest ? C.currentSub : C.currentNone}
          value={latest ? weightText(latest.weightKg, units, showBoth) : undefined}
          onPress={() => router.push('/progress?focus=weight' as Href)}
        />
        {steady ? (
          <Row
            testID="profile-steady-centre"
            title={C.steadyAround}
            sub={C.steadyAroundSub}
            value={weightText(profile.maintainWeightKg ?? profile.goalWeightKg, units, showBoth)}
            accessibilityLabel={`${C.steadyAround}, ${weightSpoken(profile.maintainWeightKg ?? profile.goalWeightKg, { units, showBoth })}`}
          />
        ) : (
          <Row testID="profile-goal" title={C.goal} value={weightText(profile.goalWeightKg, units, showBoth)} onPress={() => setOpen('goal')} accessibilityLabel={`${C.goal}, ${weightSpoken(profile.goalWeightKg, { units, showBoth })}`} />
        )}
        <Row testID="profile-start" title={C.start} sub={C.startSub} value={weightText(profile.startWeightKg, units, showBoth)} last />
      </Section>

      <Text testID="profile-targets-note" style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>
        {manual ? C.manualNote : C.autoNote}
      </Text>
    </SettingsScreen>
  );
}

function HeightSheet({ units, cm, busy, onSave, onDismiss }: { units: Units; cm: number; busy: boolean; onSave: (cm: number) => void; onDismiss: () => void }) {
  const { t } = useTheme();
  const start = cmToFtIn(cm);
  const [typed, setTyped] = useState({ cm: String(Math.round(cm * 10) / 10), ft: String(start.ft), inches: String(start.inches) });
  const value = parseHeight(units, typed);
  const range = units === 'metric' ? `${HEIGHT_CM.min} and ${HEIGHT_CM.max} cm` : `${heightText(HEIGHT_CM.min + 1, 'imperial')} and ${heightText(HEIGHT_CM.max - 1, 'imperial')}`;
  return (
    <Sheet onDismiss={() => (busy ? undefined : onDismiss())}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {C.heightTitle}
      </Text>
      {units === 'metric' ? (
        <Field label="Centimetres" testID="profile-height-cm" value={typed.cm} onChangeText={(v) => setTyped((s) => ({ ...s, cm: v }))} keyboardType="decimal-pad" maxLength={5} />
      ) : (
        <View style={styles.pair}>
          <View style={{ flex: 1 }}>
            <Field label="Feet" testID="profile-height-ft" value={typed.ft} onChangeText={(v) => setTyped((s) => ({ ...s, ft: v }))} keyboardType="number-pad" maxLength={1} />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Inches" testID="profile-height-in" value={typed.inches} onChangeText={(v) => setTyped((s) => ({ ...s, inches: v }))} keyboardType="decimal-pad" maxLength={4} />
          </View>
        </View>
      )}
      <FieldError message={value === null ? C.heightError(range) : null} />
      <Button title={C.save} busy={busy} disabled={value === null} onPress={() => value !== null && onSave(value)} />
      <Button variant="plain" title={C.cancel} disabled={busy} onPress={onDismiss} />
    </Sheet>
  );
}

/**
 * The goal weight. With `toLose` it is the switch from steady to losing (QA 2 on #1066): it asks for
 * a goal below the current weight, as steady's goal weight is the current weight itself.
 */
function GoalSheet({
  units,
  kg,
  busy,
  toLose,
  onSave,
  onDismiss,
}: {
  units: Units;
  kg: number;
  busy: boolean;
  toLose?: { belowKg: number; now: string };
  onSave: (kg: number) => void;
  onDismiss: () => void;
}) {
  const { t } = useTheme();
  const [text, setText] = useState(kgToWeightText(kg, units));
  const parsed = parseGoal(text, units);
  const notBelow = toLose != null && parsed !== null && parsed >= toLose.belowKg;
  const value = notBelow ? null : parsed;
  return (
    <Sheet onDismiss={() => (busy ? undefined : onDismiss())}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {toLose ? C.toLoseTitle : C.goalTitle}
      </Text>
      {toLose ? <Text style={[body, { color: t.text }]}>{C.toLoseMessage}</Text> : null}
      <Field label={units === 'imperial' ? 'Pounds' : 'Kilograms'} testID="profile-goal-input" value={text} onChangeText={setText} keyboardType="decimal-pad" maxLength={6} />
      <FieldError message={parsed === null ? C.goalError : notBelow ? C.toLoseBelow(toLose.now) : null} />
      <Button title={toLose ? C.toLoseConfirm : C.save} busy={busy} disabled={value === null} onPress={() => value !== null && onSave(value)} />
      <Button variant="plain" title={toLose ? C.keepAsIs : C.cancel} disabled={busy} onPress={onDismiss} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  pad: { paddingHorizontal: 16, paddingVertical: 8 },
  // Inside the card, away from its rounded corners: the notes' first letters were clipped
  group: { gap: 8, padding: 8 },
  note: { paddingHorizontal: 8, paddingBottom: 4 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderRadius: radii.md, paddingHorizontal: 14 },
  pair: { flexDirection: 'row', gap: 12 },
});
