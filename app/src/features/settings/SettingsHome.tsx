import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import type { Profile } from '@nokaru/shared';

import { getMe, signOut } from '@/auth/client';
import { pfmt, photoCopy } from '@/features/progress/body/photos/copy';
import { forgetPhotoRows } from '@/features/progress/body/photos/data';
import { bodyPhotoCount } from '@/features/progress/body/photos/files';
import type { MeResponse } from '@/auth/schemas';
import { useOptionalDb } from '@/data/DbProvider';
import { useDevOptions } from '@/state/devOptions';
import { useProfile } from '@/state/profile';
import { useProfilePatch } from '@/state/profilePatch';
import { useSettings, type ThemePreference } from '@/state/settings';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title as titleStyle } from '@/theme/type';
import { Button } from '@/auth/ui/kit';
import { PROFILE_COPY } from '@/features/profile/copy';
import { Icon } from '@/ui/Icon';
import { exactAlarmSupported } from '@/features/gym/exactAlarm';
import { BodyFigureRow } from '@/features/gym/BodyFigureRow';
import { AddedLiftsRow } from '@/features/gym/AddedLiftsRow';
import { ImportHistoryRow } from '@/features/gym/import/ImportHistoryRow';
import { TrainingPlansRow } from '@/features/gym/TrainingPlansRow';
import { CheckInReminderRow } from '@/features/gyms/CheckInReminderRow';
import { gymsCopy } from '@/features/gyms/copy';
import { claudeCopy } from '@/features/claudeAccess/copy';
import { securityCopy } from '@/features/security/copy';
import { HealthConnectRow } from '@/features/health/HealthConnectRow';
import { targetSummary } from './appInfo';
import { TargetsUpdateSheet, targetsUpdateCopy, useTargetsUpdate } from '@/features/targetsUpdate/TargetsUpdateSheet';
import { CalorieTargetSheet } from './CalorieTargetSheet';
import { ProteinTargetSheet } from './ProteinTargetSheet';
import { MedicationRow, medicationRowShown } from './MedicationRow';
import { saveCalorieTarget, saveProfileChange, saveProteinTarget } from './targets';
import { stepRampCapOf } from '@nokaru/shared';
import { StepCapSheet, stepCapCopy } from './StepCapSheet';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { basisOfProfile } from '../../setup/formulaBasis';
import { cfmt, checkinCopy } from '@/features/checkin/copy';
import { groupThousands } from '@/features/today/logic';
import { settingsCopy } from './copy';
import { RestAlertsRow } from './RestAlertsRow';
import { VoiceLoggingRow } from './VoiceLoggingRow';
import { GpsDistanceRows } from './GpsDistanceRows';
import { UnitsSetting } from './UnitsSetting';
import { CheckInProgressRows } from './CheckInProgressRows';
import { errorKind } from '@/features/meal/logSafe';
import { RestNotifyRow } from './RestNotifyRow';
import { OnePageRow } from './OnePageRow';
import { WarmupSetsRow } from './WarmupSetsRow';
import { WorkoutLayoutRow } from '@/features/gym/WorkoutLayoutRow';
import { MusicButtonsRow } from '@/features/gym/MusicButtonsRow';
import { TickVibrateRow } from '@/features/gym/TickVibrateRow';
import { HiddenRecipesRow } from '@/features/recipes/HiddenRecipesRow';
import { FoodProfileRow, useFoodProfileRowShown } from '@/features/foodProfile/FoodProfileRow';
import { FoodIdeasRow, useFoodIdeasRowShown } from '@/features/foods/FoodIdeasRow';
import { RemindersRows } from '@/features/reminders/RemindersRows';
import { NoticeAlertsRow } from '@/features/notices/NoticeAlertsRow';
import { unsyncedCounts, unsyncedPhrase } from './serverSwitch';
import { exportCopy } from '@/features/export/copy';
import { Row, Section, SettingsScreen, Sheet } from './ui';
import { StepsTargetSheet, stepsTargetCopy } from './StepsTargetSheet';
import { TimeZoneSheet, timeZoneCopy } from './TimeZoneSheet';
import { deviceTimeZone } from '@/setup/profile';
import { NumberPadRow } from '@/features/gym/NumberPadRow';
import { RateSetsRow } from '@/features/gym/RateSetsRow';

const THEMES: { value: ThemePreference; label: string; icon: string }[] = [
  { value: 'dark', label: 'Dark', icon: 'dark_mode' },
  { value: 'light', label: 'Light', icon: 'light_mode' },
  { value: 'system', label: 'System', icon: 'contrast' },
];

export function AppearancePicker() {
  const { t } = useTheme();
  const pref = useSettings((s) => s.themePreference);
  const setPref = useSettings((s) => s.setThemePreference);
  const db = useOptionalDb();
  // The device value shows at once; the profile's `theme` follows, so the web and the phone agree
  // (settings audit 2026-12-17). Offline it waits in the profile patch like any profile change.
  const choose = (value: ThemePreference) => {
    setPref(value);
    if (!useProfile.getState().profile || useProfile.getState().profile?.theme === value) return;
    saveProfileChange(db ?? null, { theme: value }).catch((e: unknown) => console.warn('settings: the theme change is kept for the next sync', errorKind(e)));
  };
  return (
    <View accessibilityRole="radiogroup" style={[styles.segments, { backgroundColor: t.surface }]}>
      {THEMES.map((o) => {
        const on = pref === o.value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ checked: on, selected: on }}
            onPress={() => choose(o.value)}
            style={[
              styles.segment,
              on && { backgroundColor: t.surfaceHi, borderColor: t.accent, borderWidth: 1 },
            ]}
          >
            <Icon name={o.icon} size={18} filled={on} color={on ? t.text : t.muted} />
            <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

type Me = MeResponse | 'offline' | null;

// The order of the settings audit's §5 (2026-12-17)
const SECTIONS = ['appearance', 'targets', 'food', 'gym', 'checkin', 'reminders', 'account'] as const;
const SECTION_ICON: Record<(typeof SECTIONS)[number], string> = {
  appearance: 'palette',
  checkin: 'monitoring',
  targets: 'local_fire_department',
  food: 'restaurant',
  gym: 'fitness_center',
  reminders: 'notifications',
  account: 'manage_accounts',
};
const SECTION_SUB: Record<(typeof SECTIONS)[number], string> = {
  appearance: settingsCopy['section.appearance.sub'],
  checkin: settingsCopy['section.checkin.sub'],
  targets: 'Calories, protein and steps',
  food: 'Recipes, food profile and water',
  gym: 'Gyms, rest alerts and warm-ups',
  reminders: settingsCopy['section.notifications.sub'],
  account: 'Security, sign out, delete account',
};

/**
 * With nothing pending, the newer of the /api/me copy and the cached profile (by the server's
 * `updatedAt`; the /api/me copy on a tie). A background flush caches the server's saved answer
 * after this screen fetched /api/me: without this the rows showed the old copy until the screen
 * remounted (QA 2 on #565).
 */
export function newerProfile(fetched: unknown, cached: Profile | null): unknown {
  if (fetched == null) return cached;
  if (!cached) return fetched;
  const at = (fetched as { updatedAt?: unknown }).updatedAt;
  const fetchedAt = typeof at === 'string' ? Date.parse(at) : NaN;
  const cachedAt = Date.parse(cached.updatedAt);
  return Number.isFinite(fetchedAt) && !(cachedAt > fetchedAt) ? fetched : Number.isFinite(cachedAt) ? cached : fetched;
}

/**
 * Settings in sections (UX deep dive #8): the home is the profile card, one row per section, the
 * connections, Appearance and About; each section is its own screen (`section`). One component, so
 * the targets' saving and the sign-out ask live in one place whichever screen shows them.
 */
export type SettingsSection = 'appearance' | 'targets' | 'food' | 'gym' | 'checkin' | 'reminders' | 'account';

const SECTION_TITLE: Record<SettingsSection, string> = {
  appearance: settingsCopy['section.appearance'],
  checkin: settingsCopy['section.checkin'],
  targets: 'Targets',
  food: 'Food',
  gym: 'Gym',
  reminders: settingsCopy['section.notifications'],
  account: 'Account',
};

export function SettingsHome({ section }: { section?: SettingsSection } = {}) {
  const dataExport = useAppConfig((c) => c.dataExport);
  const { t } = useTheme();
  const router = useRouter();
  const db = useOptionalDb();
  const devUnlocked = useDevOptions((s) => s.unlocked);
  const [me, setMe] = useState<Me>(null);
  const [confirm, setConfirm] = useState<{ unsynced: number; photos: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editCalories, setEditCalories] = useState(false);
  const [editProtein, setEditProtein] = useState(false);
  const [savingTarget, setSavingTarget] = useState(false);
  const [targetNote, setTargetNote] = useState<string | null>(null);
  // Step ceiling (Research #522 S3): offered only while the server stores it
  const stepCapOn = useAppConfig((c) => c.stepRampCap);
  // Steps target and time zone in the app (preferences.md §6), with the synced preferences
  const prefsOn = useAppConfig((c) => c.preferences);
  const [editSteps, setEditSteps] = useState(false);
  const [editZone, setEditZone] = useState(false);
  const [savingProfileRow, setSavingProfileRow] = useState(false);
  const [zoneNote, setZoneNote] = useState<string | null>(null);
  const foodIdeasRowShown = useFoodIdeasRowShown();
  const foodProfileRowShown = useFoodProfileRowShown();
  const [editStepCap, setEditStepCap] = useState(false);
  const [savingStepCap, setSavingStepCap] = useState(false);
  // "Update targets" (targets-v2.md §3; PM): always here while the user is on version 1
  const targetsUpdate = useTargetsUpdate();
  const [updatingTargets, setUpdatingTargets] = useState(false);

  useEffect(() => {
    let live = true;
    getMe()
      .then((m) => live && setMe(m))
      .catch(() => live && setMe('offline'));
    return () => {
      live = false;
    };
  }, []);

  const user = me && me !== 'offline' ? me.user : null;
  // The targets as this device knows them (follow-up 3): with a profile change waiting to be
  // saved, the cached profile (the change on top); otherwise the fresh /api/me copy, or the cached
  // one when that can't load (offline). The note goes only on a row whose field is pending.
  const cached = useProfile((s) => s.profile);
  const pendingPatch = useProfilePatch((s) => s.record?.patch ?? null);
  const changePending = pendingPatch !== null && Object.keys(pendingPatch).length > 0;
  const source = changePending ? cached : newerProfile(me && me !== 'offline' ? me.profile : null, cached);
  const targets = targetSummary(source as Record<string, unknown> | null);
  const targetSub = (field: 'calorieTarget' | 'proteinTargetG', usual: string) =>
    pendingPatch && field in pendingPatch ? settingsCopy['settings.savePending'] : usual;
  const basis = source ? basisOfProfile(source as Record<string, unknown>) : null;
  const calorieOverride = typeof (source as { calorieTarget?: unknown } | null)?.calorieTarget === 'number';
  const saveCalories = async (requested: number | null) => {
    if (!basis) return;
    setSavingTarget(true);
    try {
      const r = await saveCalorieTarget(db, requested, basis);
      if (r.result === 'invalid' || r.result === 'failed') setTargetNote(checkinCopy['checkin.saveFailed']);
      else if (r.target === null) setTargetNote(null);
      else setTargetNote(cfmt(r.clamped ? 'target.clamped' : 'target.saved', { n: groupThousands(r.target) }));
      if (r.result !== 'failed') setEditCalories(false);
      // The rows read the fresh /api/me copy when nothing is pending: fetch it again after a send
      if (r.result === 'sent') {
        await getMe()
          .then(setMe)
          .catch(() => undefined);
      }
    } finally {
      setSavingTarget(false);
    }
  };
  const proteinOverride = typeof (source as { proteinTargetG?: unknown } | null)?.proteinTargetG === 'number';
  const saveProtein = async (requested: number | null) => {
    setSavingTarget(true);
    try {
      const r = await saveProteinTarget(db, requested);
      if (r === 'invalid' || r === 'failed') setTargetNote(checkinCopy['checkin.saveFailed']);
      else setTargetNote(requested === null ? null : settingsCopy['settings.protein.saved'].replace('{n}', String(requested)));
      if (r !== 'failed') setEditProtein(false);
      // The rows read the fresh /api/me copy when nothing is pending: fetch it again after a send
      if (r === 'sent') {
        await getMe()
          .then(setMe)
          .catch(() => undefined);
      }
    } finally {
      setSavingTarget(false);
    }
  };
  const stepCapStored = (source as { stepRampCap?: unknown } | null)?.stepRampCap;
  // Clamped as the check-in clamps it (stepRampCapOf), so the row never shows a ceiling the ramp won't use
  const stepCap = stepRampCapOf(typeof stepCapStored === 'number' ? stepCapStored : null);
  const saveStepCap = async (n: number) => {
    setSavingStepCap(true);
    try {
      const r = await saveProfileChange(db, { stepRampCap: n });
      if (r === 'invalid' || r === 'failed') setTargetNote(checkinCopy['checkin.saveFailed']);
      else setEditStepCap(false);
      if (r === 'sent') {
        await getMe()
          .then(setMe)
          .catch(() => undefined);
      }
    } finally {
      setSavingStepCap(false);
    }
  };
  const stepsStored = (source as { stepsTarget?: unknown } | null)?.stepsTarget;
  const stepsTarget = typeof stepsStored === 'number' ? stepsStored : null;
  const zoneStored = (source as { timezone?: unknown } | null)?.timezone;
  const zone = typeof zoneStored === 'string' ? zoneStored : null;
  /** A hand-set steps target or a time zone: one field through the offline profile patch, like the step ceiling. */
  const saveProfileRow = async (patch: { stepsTarget: number } | { timezone: string }, close: () => void, note: (s: string) => void) => {
    setSavingProfileRow(true);
    try {
      const r = await saveProfileChange(db, patch);
      if (r === 'invalid' || r === 'failed') note(checkinCopy['checkin.saveFailed']);
      else close();
      if (r === 'sent') {
        await getMe()
          .then(setMe)
          .catch(() => undefined);
      }
    } finally {
      setSavingProfileRow(false);
    }
  };
  const initial = (user?.name ?? user?.email ?? '?').trim().charAt(0).toUpperCase() || '?';

  const askSignOut = () => setConfirm({ unsynced: db ? unsyncedCounts(db).total : 0, photos: bodyPhotoCount() });
  const doSignOut = async () => {
    setBusy(true);
    try {
      forgetPhotoRows(db);
      await signOut();
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const caloriesSheet = editCalories ? (
    <CalorieTargetSheet
      current={targets ? Number(targets.calories.replace(/,/g, '')) : null}
      override={calorieOverride}
      busy={savingTarget}
      onSave={(v) => void saveCalories(v)}
      onDismiss={() => setEditCalories(false)}
    />
  ) : null;

  const proteinSheet = editProtein ? (
    <ProteinTargetSheet
      current={targets ? parseInt(targets.protein, 10) : null}
      override={proteinOverride}
      busy={savingTarget}
      onSave={(v) => void saveProtein(v)}
      onDismiss={() => setEditProtein(false)}
    />
  ) : null;

  const sheet = confirm ? (
    <Sheet onDismiss={() => (busy ? undefined : setConfirm(null))}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        Sign out?
      </Text>
      {confirm.unsynced > 0 ? (
        <View accessible accessibilityRole="alert" style={[styles.warn, { backgroundColor: t.surface2 }]}>
          <Icon name="cloud_off" size={20} color={t.gold} />
          <Text style={[body, { color: t.text, flex: 1 }]}>
            {`${unsyncedPhrase(confirm.unsynced)}. ${confirm.unsynced === 1 ? "It's" : "They're"} kept on this device until you sign in again.`}
          </Text>
        </View>
      ) : (
        <Text style={[body, { color: t.muted }]}>Your entries stay on this device until you sign in again.</Text>
      )}
      {confirm.photos > 0 ? (
        // Progress photos never outlive a sign-out (P10 S5): said with the count, before it happens
        <View accessible accessibilityRole="alert" testID="signout-photos-warning" style={[styles.warn, { backgroundColor: t.surface2 }]}>
          <Icon name="photo_library" size={20} color={t.gold} />
          <Text style={[body, { color: t.text, flex: 1 }]}>{pfmt(photoCopy.signOutWarning, { count: confirm.photos })}</Text>
        </View>
      ) : null}
      <Button title="Sign out" icon="logout" busy={busy} onPress={() => void doSignOut()} />
      <Button variant="plain" title="Cancel" disabled={busy} onPress={() => setConfirm(null)} />
    </Sheet>
  ) : null;

  return (
    <SettingsScreen
      title={section ? SECTION_TITLE[section] : 'Settings'}
      overlay={
        sheet ??
        caloriesSheet ??
        proteinSheet ??
        (editSteps ? (
          <StepsTargetSheet
            current={stepsTarget}
            busy={savingProfileRow}
            onSave={(n) => void saveProfileRow({ stepsTarget: n }, () => setEditSteps(false), setTargetNote)}
            onDismiss={() => setEditSteps(false)}
          />
        ) : null) ??
        (editZone && zone ? (
          <TimeZoneSheet
            current={zone}
            phone={deviceTimeZone()}
            busy={savingProfileRow}
            onPick={(z) => void saveProfileRow({ timezone: z }, () => setEditZone(false), setZoneNote)}
            onDismiss={() => setEditZone(false)}
          />
        ) : null) ??
        (editStepCap ? <StepCapSheet current={stepCap} busy={savingStepCap} onPick={(n) => void saveStepCap(n)} onDismiss={() => setEditStepCap(false)} /> : null) ??
        (updatingTargets && targetsUpdate ? (
          <TargetsUpdateSheet
            db={db}
            update={targetsUpdate}
            onClose={() => setUpdatingTargets(false)}
            onDone={(note) => {
              setUpdatingTargets(false);
              setTargetNote(note);
              // The rows read the fresh /api/me copy when nothing is pending: fetch it again, as a
              // calorie save does, or a dropped override would still show here (QA 2 on #539)
              void getMe()
                .then(setMe)
                .catch(() => undefined);
            }}
          />
        ) : null)
      }
    >
      {/* The profile card: on the home, and at the top of Account (whose account it is) */}
      {section && section !== 'account' ? null : (
      <Section>
        {/* The name card opens Profile (UI/UX deep dive #5): height, weights, basis and units, editable after setup */}
        <Pressable
          testID="profile-card"
          style={styles.profile}
          accessibilityRole="button"
          accessibilityLabel={user ? `Profile, ${user.name ?? ''}, ${user.email}` : 'Profile'}
          accessibilityHint={PROFILE_COPY.openHint}
          disabled={!cached}
          onPress={() => router.push('/settings/profile' as Href)}
        >
          <View style={[styles.avatar, { backgroundColor: t.surfaceHi }]}>
            <Text style={{ fontFamily: fonts.numeral700, fontSize: 18, color: t.accent }}>{initial}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
              {user ? (user.name ?? 'No name') : 'Profile'}
            </Text>
            <Text style={[label, { color: t.muted }]}>
              {user ? user.email : me === 'offline' ? "Can't load your profile offline" : 'Loading…'}
            </Text>
          </View>
          {cached ? <Icon name="chevron_right" color={t.muted} /> : null}
        </Pressable>
      </Section>
      )}

      {section ? null : (
        <Section>
          {SECTIONS.map((k, i) => (
            <Row
              key={k}
              testID={`settings-section-${k}`}
              icon={SECTION_ICON[k]}
              title={SECTION_TITLE[k]}
              sub={SECTION_SUB[k]}
              onPress={() => router.push(`/settings/${k}` as Href)}
              last={i === SECTIONS.length - 1}
            />
          ))}
        </Section>
      )}

      {section === 'account' ? (
      <Section>
        <Row
          testID="security-row"
          icon="shield"
          title={securityCopy['security.title']}
          onPress={() => router.push('/settings/security' as Href)}
          last={!dataExport}
        />
        {/* Export my data (export.md §4, #953): only on a server that builds exports */}
        {dataExport ? (
          <Row testID="export-row" icon="download" title={exportCopy.title} sub={exportCopy.rowSub} onPress={() => router.push('/settings/export' as Href)} last />
        ) : null}
      </Section>
      ) : null}

      {section === 'targets' ? (
      <>
      <Section title="Daily targets">
        <Row
          icon="local_fire_department"
          title="Calories"
          sub={targets ? targetSub('calorieTarget', targets.caloriesSource === 'override' ? 'Your override' : 'Auto from your profile') : 'Not available yet'}
          value={targets?.calories}
          onPress={targets && basis ? () => setEditCalories(true) : undefined}
        />
        <Row
          icon="egg_alt"
          title="Protein"
          sub={targets ? targetSub('proteinTargetG', `${targets.proteinDay} counts as a protein day`) : 'Not available yet'}
          value={targets?.protein}
          onPress={targets ? () => setEditProtein(true) : undefined}
          last={!prefsOn && !stepCapOn && !targetsUpdate}
        />
        {prefsOn ? (
          <Row
            testID="steps-target-row"
            icon="footprint"
            title={stepsTargetCopy.row}
            sub={pendingPatch && 'stepsTarget' in pendingPatch ? settingsCopy['settings.savePending'] : stepsTargetCopy.rowSub}
            value={stepsTarget === null ? stepsTargetCopy.notSet : groupThousands(stepsTarget)}
            onPress={source ? () => setEditSteps(true) : undefined}
            last={!stepCapOn && !targetsUpdate}
          />
        ) : null}
        {stepCapOn ? (
          <Row
            testID="step-cap-row"
            icon="directions_walk"
            title={stepCapCopy.row}
            sub={pendingPatch && 'stepRampCap' in pendingPatch ? settingsCopy['settings.savePending'] : stepCapCopy.rowSub}
            value={groupThousands(stepCap)}
            onPress={() => setEditStepCap(true)}
            last={!targetsUpdate}
          />
        ) : null}
        {targetsUpdate ? (
          <Row
            testID="targets-update-row"
            icon="tune"
            title={targetsUpdateCopy.settingsRow}
            sub={targetsUpdateCopy.settingsSub.replace('{calories}', groupThousands(targetsUpdate.next.calories)).replace('{protein}', String(targetsUpdate.next.proteinG))}
            onPress={() => setUpdatingTargets(true)}
            last
          />
        ) : null}
      </Section>
      {targetNote ? (
        <Text accessibilityLiveRegion="polite" style={[label, { color: t.muted, paddingHorizontal: 6 }]}>
          {targetNote}
        </Text>
      ) : null}

      {medicationRowShown(me && me !== 'offline' ? me.profile : null) ? (
        <MedicationRow db={db} profile={source as Record<string, unknown> | null} />
      ) : null}
      </>
      ) : null}

      {section === 'food' ? (
      // "Saved meals · Coming soon" is hidden until it ships (UX deep dive #8)
      // The screen's title names it: no second "Food" over the rows
      <Section>
        <HiddenRecipesRow />
        {foodProfileRowShown ? <FoodProfileRow /> : null}
        {foodIdeasRowShown ? <FoodIdeasRow db={db} /> : null}
        <Row icon="water_drop" title="Water" sub="Daily goal and your containers" onPress={() => router.push('/settings/water' as Href)} last />
      </Section>
      ) : null}

      {section === 'gym' ? (
      <Section>
        <Row
          icon="fitness_center"
          title={gymsCopy['gyms.title']}
          onPress={() => router.push('/settings/gyms')}
        />
        {/* The custom plans and which one runs (only with app-config trainingPlans) */}
        <TrainingPlansRow />
        {/* The lifts kept from "Add a lift" (lift library; only with app-config liftLibrary) */}
        <AddedLiftsRow />
        <ImportHistoryRow />
        {/* "Rest done": the way back after the gym day's "Not now" (settings audit 2026-12-17, C) */}
        <RestNotifyRow />
        {exactAlarmSupported() ? <RestAlertsRow /> : null}
        <WorkoutLayoutRow />
        <OnePageRow />
        <NumberPadRow />
        <WarmupSetsRow />
        <BodyFigureRow />
        <MusicButtonsRow />
        <TickVibrateRow />
        <RateSetsRow />
        {/* How you check in at the gym ("Check in: key fob" on Move): a gym display choice, not a notification */}
        <CheckInReminderRow />
        {/* A pointer to Claude access, where Gym write turns voice logging on (settings audit 2026-12-17, E) */}
        <VoiceLoggingRow />
      </Section>
      ) : null}
      {/* Each outdoor type's GPS switch, also on Move's type picker (settings audit 2026-12-17, D) */}
      {section === 'gym' ? <GpsDistanceRows /> : null}

      {/* Appearance & units (settings audit 2026-12-17, G): the theme moved here from the home, units from Profile */}
      {section === 'appearance' ? (
      <>
      <View style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: t.muted }]}>
          {settingsCopy['appearance.theme'].toUpperCase()}
        </Text>
        <AppearancePicker />
      </View>
      <UnitsSetting />
      {prefsOn && zone ? (
        <View style={{ gap: 4 }}>
          <Section>
            <Row
              testID="time-zone-row"
              icon="schedule"
              title={timeZoneCopy.row}
              sub={pendingPatch && 'timezone' in pendingPatch ? settingsCopy['settings.savePending'] : undefined}
              value={zone}
              onPress={() => {
                setZoneNote(null);
                setEditZone(true);
              }}
              last
            />
          </Section>
          {zoneNote ? (
            <Text testID="time-zone-note" accessibilityLiveRegion="polite" style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>
              {zoneNote}
            </Text>
          ) : null}
        </View>
      ) : null}
      </>
      ) : null}

      {/* Check-in & progress (settings audit 2026-12-17, A, B and I) */}
      {section === 'checkin' ? <CheckInProgressRows /> : null}

      {/* Notifications (settings audit 2026-12-17, H and J): the reminders, with water's own switch, and the notice alerts from About */}
      {section === 'reminders' ? (
      <>
      <RemindersRows />
      <View style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: t.muted }]}>
          {settingsCopy['notifications.notices'].toUpperCase()}
        </Text>
        <NoticeAlertsRow />
      </View>
      </>
      ) : null}

      {section ? null : (
      <Section title="Connections">
        <HealthConnectRow />
        <Row
          testID="claude-access-row"
          icon="smart_toy"
          title={claudeCopy['row.title']}
          sub={claudeCopy['row.sub']}
          onPress={() => router.push('/settings/claude' as Href)}
          last
        />
      </Section>
      )}

      {section ? null : (
      <Section>
        <Row icon="info" title="About" onPress={() => router.push('/settings/about')} last={!devUnlocked} />
        {devUnlocked ? (
          <Row icon="code" title="Developer options" onPress={() => router.push('/settings/developer')} last />
        ) : null}
      </Section>
      )}

      {section === 'account' ? (
      <>
      <Button variant="secondary" icon="logout" title="Sign out" onPress={askSignOut} />

      {/* Separated from the rest, in the usual colours: a calm, deliberate action. */}
      <View style={styles.danger}>
        <Section>
          <Row
            icon="person_remove"
            title="Delete account"
            sub="Removes your account and everything you logged"
            onPress={() => router.push('/settings/delete-account')}
            last
          />
        </Section>
      </View>
      </>
      ) : null}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
  avatar: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  segments: { flexDirection: 'row', borderRadius: radii.lg, padding: 4, gap: 4 },
  segment: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    paddingHorizontal: 6,
  },
  danger: { marginTop: 16 },
  warn: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: radii.md, alignItems: 'flex-start' },
  sectionTitle: { fontFamily: fonts.body600, fontSize: 13, lineHeight: 18, letterSpacing: 13 * 0.06, paddingHorizontal: 6 },
});
