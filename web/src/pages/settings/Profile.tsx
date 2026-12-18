import { useMemo, useState, type FormEvent } from 'react';
import type { Profile } from '@nokaru/shared/schemas';
import type { ActivityLevel, FormulaBasis } from '@nokaru/shared/targets';
import { Button, Field, Input, Loading, Select, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { useRows } from '../../data/store';
import { formatLong } from '../../data/dates';
import {
  cmToFtIn,
  Fact,
  HEIGHT_CM,
  heightText,
  imperialToCm,
  kgToWeightText,
  metricToCm,
  RadioList,
  Section,
  SegRadio,
  useProfile,
  useProfilePatch,
  weightText,
  weightTextToKg,
} from './common';
import { basisChange, BASIS_WORD } from './targetsLogic';

/** Settings › Profile words (app/src/features/profile/copy.ts). */
const C = {
  title: 'Profile',
  sub: 'What your estimated targets start from. Each change saves on its own.',
  aboutYou: 'About you',
  units: 'Units',
  height: 'Height',
  birthDate: 'Birth date',
  usualDay: 'Your usual day',
  usualDayNote: 'This doesn’t change your calorie target.',
  weight: 'Weight',
  goal: 'Goal weight',
  start: 'Starting weight',
  startSub: 'From setup. Progress counts from here, and the estimate starts from it.',
  current: 'Current weight',
  currentNone: 'No weigh-ins yet',
  autoNote: 'Your daily targets follow these.',
  manualNote: 'Your calorie target is set by hand in Daily targets. Protein follows your goal weight unless it’s set by hand too.',
  heightError: (range: string) => `Enter a height between ${range}.`,
  goalError: 'Enter a weight between 20 and 400 kg (44 and 881 lb).',
  ageError: 'Enter a birth date for an age between 18 and 120.',
  saved: 'Saved',
  raised: (kcal: string) => `Your calorie target went up to ${kcal} kcal, the lowest for this basis.`,
  timezone: 'Time zone',
  timezoneHint: 'Your days start and end at midnight here.',
  useBrowserZone: 'Use this browser’s zone',
  basisLabel: 'Body basis for the calorie formula',
  basisHelp:
    "Pick what best fits your body right now. If you've been on hormone therapy for about a year or more, the option that matches your current hormones is usually closer. This only sets the starting estimate. From week 4, Nokaru adjusts it to your real results.",
} as const;

/** "Your usual day" (app/src/setup/activity.ts). Stored as context only. */
const ACTIVITY: { value: ActivityLevel; label: string; sub: string }[] = [
  { value: 'sedentary', label: 'Mostly sitting', sub: 'At a desk, at home or driving' },
  { value: 'light', label: 'On your feet some of the day', sub: 'Retail, teaching, walking meetings' },
  { value: 'moderate', label: 'Active', sub: 'Lifting or moving most of the day' },
];

export function ProfilePage() {
  const profile = useProfile();
  if (!profile) return <Loading label="Loading your profile" />;
  return <ProfileForm profile={profile} />;
}

function ProfileForm({ profile }: { profile: Profile }) {
  const patch = useProfilePatch();
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState(false);
  const units = profile.units;

  const save = async (p: Parameters<typeof patch>[0], note: string = C.saved) => {
    setBusy(true);
    try {
      await patch(p);
      toast(note);
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const setBasis = (b: FormulaBasis) => {
    if (b === profile.formulaBasis) return;
    const { patch: p, raisedTo } = basisChange(profile, b);
    void save(p, raisedTo ? `${C.saved}. ${C.raised(raisedTo.toLocaleString('en-US'))}` : C.saved);
  };

  return (
    <>
      <PageHead title={C.title} sub={C.sub} />
      <div className="set-grid">
        <Section title={C.aboutYou}>
          <div className="set-stack">
            <div className="set-inline">
              <span className="set-inline-label" aria-hidden="true">
                {C.units}
              </span>
              <SegRadio
                legend={C.units}
                value={units}
                disabled={busy}
                options={[
                  { value: 'imperial', label: 'lb, ft and in' },
                  { value: 'metric', label: 'kg and cm' },
                ]}
                onChange={(u) => (u === units ? undefined : void save({ units: u }))}
              />
            </div>
            <BodyForm key={units} profile={profile} busy={busy} onSave={save} />
            <TimeZoneField value={profile.timezone} busy={busy} onSave={(tz) => void save({ timezone: tz })} />
          </div>
        </Section>

        <Section title={C.weight}>
          <WeightForm key={units} profile={profile} busy={busy} onSave={save} />
        </Section>

        <Section title={C.basisLabel} sub={C.basisHelp}>
          <RadioList<FormulaBasis>
            legend={C.basisLabel}
            hideLegend
            value={profile.formulaBasis}
            disabled={busy}
            options={(['male', 'female', 'average'] as const).map((b) => ({ value: b, label: BASIS_WORD[b] }))}
            onChange={setBasis}
          />
        </Section>

        <Section title={C.usualDay} sub={C.usualDayNote}>
          <RadioList<ActivityLevel>
            legend={C.usualDay}
            hideLegend
            value={profile.activityLevel === 'active' ? 'moderate' : profile.activityLevel}
            disabled={busy}
            options={ACTIVITY}
            onChange={(a) => (a === profile.activityLevel ? undefined : void save({ activityLevel: a }))}
          />
        </Section>
      </div>
      <p className="muted set-foot-note">{profile.calorieTarget != null ? C.manualNote : C.autoNote}</p>
    </>
  );
}

function BodyForm({ profile, busy, onSave }: { profile: Profile; busy: boolean; onSave: (p: Partial<Profile>) => Promise<boolean> }) {
  const units = profile.units;
  const start = cmToFtIn(profile.heightCm);
  const [cm, setCm] = useState(String(Math.round(profile.heightCm * 10) / 10));
  const [ft, setFt] = useState(String(start.ft));
  const [inches, setInches] = useState(String(start.inches));
  const [birth, setBirth] = useState(profile.birthDate);
  const [tried, setTried] = useState(false);

  const height = units === 'metric' ? metricToCm(cm) : imperialToCm(ft, inches);
  const range = units === 'metric' ? `${HEIGHT_CM.min} and ${HEIGHT_CM.max} cm` : `${heightText(HEIGHT_CM.min + 1, 'imperial')} and ${heightText(HEIGHT_CM.max - 1, 'imperial')}`;
  const age = ageOf(birth);
  const birthOk = age !== null && age >= 18 && age <= 120;
  const dirty = height !== null ? height !== profile.heightCm || birth !== profile.birthDate : true;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (height === null || !birthOk) return;
    const p: Partial<Profile> = {};
    if (height !== profile.heightCm) p.heightCm = height;
    if (birth !== profile.birthDate) p.birthDate = birth;
    if (Object.keys(p).length) await onSave(p);
  };

  return (
    <form className="set-stack" onSubmit={submit} noValidate>
      {units === 'metric' ? (
        <Field label={`${C.height} (cm)`} error={tried && height === null ? C.heightError(range) : null}>
          {(a) => <Input {...a} inputMode="decimal" value={cm} onChange={(e) => setCm(e.target.value)} maxLength={5} className="set-num-input" />}
        </Field>
      ) : (
        <fieldset className="set-pair">
          <legend className="set-legend">{C.height}</legend>
          <Field label="Feet">{(a) => <Input {...a} inputMode="numeric" value={ft} onChange={(e) => setFt(e.target.value)} maxLength={1} className="set-num-input" />}</Field>
          <Field label="Inches">{(a) => <Input {...a} inputMode="decimal" value={inches} onChange={(e) => setInches(e.target.value)} maxLength={4} className="set-num-input" />}</Field>
          {tried && height === null ? <p className="field-error set-pair-error">{C.heightError(range)}</p> : null}
        </fieldset>
      )}
      <Field label={C.birthDate} hint={birthOk ? `Age ${age}` : undefined} error={tried && !birthOk ? C.ageError : null}>
        {(a) => <Input {...a} type="date" value={birth} onChange={(e) => setBirth(e.target.value)} className="set-date-input" />}
      </Field>
      <div>
        <Button type="submit" tone="primary" busy={busy} disabled={!dirty}>
          Save
        </Button>
      </div>
    </form>
  );
}

function WeightForm({ profile, busy, onSave }: { profile: Profile; busy: boolean; onSave: (p: Partial<Profile>) => Promise<boolean> }) {
  const units = profile.units;
  const unit = units === 'imperial' ? 'lb' : 'kg';
  const [goal, setGoal] = useState(kgToWeightText(profile.goalWeightKg, units));
  const [startW, setStartW] = useState(kgToWeightText(profile.startWeightKg, units));
  const [tried, setTried] = useState(false);
  const weighIns = useRows<{ weightKg: number; measuredAt: string; localDate: string }>('weight-entries');
  const latest = useMemo(() => [...weighIns].sort((a, b) => (a.measuredAt < b.measuredAt ? 1 : -1))[0] ?? null, [weighIns]);
  const goalKg = weightTextToKg(goal, units);
  const startKg = weightTextToKg(startW, units);
  // Only a changed number is sent: what was shown converts back to the same text
  const goalChanged = goalKg !== null && goal !== kgToWeightText(profile.goalWeightKg, units);
  const startChanged = startKg !== null && startW !== kgToWeightText(profile.startWeightKg, units);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (goalKg === null || startKg === null) return;
    const p: Partial<Profile> = {};
    if (goalChanged) p.goalWeightKg = goalKg;
    if (startChanged) p.startWeightKg = startKg;
    if (Object.keys(p).length) await onSave(p);
  };

  return (
    <form className="set-stack" onSubmit={submit} noValidate>
      <Fact label={C.current} value={latest ? <span className="num">{weightText(latest.weightKg, units)}</span> : <span className="muted">{C.currentNone}</span>} sub={latest ? `Last weigh-in, ${formatLong(latest.localDate)}` : 'Log a weigh-in on Progress'} />
      <div className="set-pair-plain">
        <Field label={`${C.goal} (${unit})`} error={tried && goalKg === null ? C.goalError : null}>
          {(a) => <Input {...a} inputMode="decimal" value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={6} className="set-num-input" />}
        </Field>
        <Field label={`${C.start} (${unit})`} hint={C.startSub} error={tried && startKg === null ? C.goalError : null}>
          {(a) => <Input {...a} inputMode="decimal" value={startW} onChange={(e) => setStartW(e.target.value)} maxLength={6} className="set-num-input" />}
        </Field>
      </div>
      <Fact label="Started" value={formatLong(profile.startDate)} />
      <div>
        <Button type="submit" tone="primary" busy={busy} disabled={!goalChanged && !startChanged}>
          Save
        </Button>
      </div>
    </form>
  );
}

function TimeZoneField({ value, busy, onSave }: { value: string; busy: boolean; onSave: (tz: string) => void }) {
  const zones = useMemo(() => {
    let list: string[] = [];
    try {
      list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
    } catch {
      list = [];
    }
    return list.includes(value) ? list : [value, ...list];
  }, [value]);
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <div className="set-stack-tight">
      <Field label={C.timezone} hint={C.timezoneHint}>
        {(a) => (
          <Select {...a} value={value} disabled={busy} onChange={(e) => onSave(e.target.value)}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {browser && browser !== value && zones.includes(browser) ? (
        <div>
          <Button tone="ghost" disabled={busy} onClick={() => onSave(browser)}>
            {C.useBrowserZone} ({browser.replace(/_/g, ' ')})
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ageOf(birth: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return null;
  const today = new Date().toISOString().slice(0, 10);
  if (birth > today) return null;
  const [by, bm, bd] = birth.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - by - (tm > bm || (tm === bm && td >= bd) ? 0 : 1);
}
