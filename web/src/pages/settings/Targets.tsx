import { useState, type FormEvent, type ReactNode } from 'react';
import type { Profile, ProfilePatchInput } from '@nokaru/shared/schemas';
import { Button, Field, Input, Loading, Panel, Select, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { useAppConfig } from '../../data/store';
import { group, Section, useProfile, useProfilePatch } from './common';
import {
  BASIS_WORD,
  CALORIE_FLOOR,
  clampCalories,
  computedTargets,
  estimate,
  ML_PER_OZ,
  parseCalories,
  parseProtein,
  parseSteps,
  PROTEIN_MAX_G,
  PROTEIN_MIN_G,
  STEP_CAP_CHOICES,
  STEP_CAP_DEFAULT,
  WATER_MAX_ML,
  WATER_MIN_ML,
  waterDefaultMl,
} from './targetsLogic';

/** Settings › Daily targets words (app/src/features/settings/copy.ts, StepCapSheet, TargetsUpdateSheet). */
const C = {
  title: 'Daily targets',
  sub: 'Estimates from your profile, or your own numbers. From week 4, the check-in tunes them to your real results.',
  calories: 'Calories',
  caloriesField: 'Calories a day',
  caloriesHelp: 'Set your own daily target, or go back to the one Nokaru works out from your profile.',
  protein: 'Protein',
  proteinField: 'Grams a day',
  proteinHelp: `Set your own daily protein, from ${PROTEIN_MIN_G} to ${PROTEIN_MAX_G} g, or use the target Nokaru works out from your profile.`,
  auto: "Use Nokaru's target",
  own: 'Your own',
  estimated: 'Estimated',
  steps: 'Steps',
  stepsField: 'Steps a day',
  stepsHelp: 'The weekly check-in can raise it by 1,000 every two weeks, up to your step ceiling. It never lowers it on its own.',
  stepsNone: 'Not set yet. The check-in sets one after two weeks of steps.',
  stepCap: 'Step ceiling',
  stepCapHelp: 'Every two weeks the steps target can rise by 1,000, up to this ceiling. Choosing a lower one never lowers your current target; it just stops rising.',
  water: 'Water',
  waterHelp: 'Your daily goal. Nothing medical about it: pick what suits you.',
  waterDefault: (s: string) => `Use the default (${s})`,
  save: 'Save',
  saved: 'Saved',
  calSaved: (n: string) => `Target saved: ${n} kcal.`,
  calClamped: (n: string) => `Target saved: ${n} kcal, the lowest for your formula basis.`,
  proteinSaved: (n: number) => `Protein target saved: ${n} g.`,
  update: 'Update targets',
  updateSub: (c: string, p: number) => `New estimates: ${c} kcal, ${p} g protein`,
  updateTitle: 'Update my targets?',
  updateBody: 'The app now starts from a more typical day. Either way, these are estimates the app tunes after 4 weeks.',
  dropCalories: (n: string) => `Use the new estimate instead of my ${n} kcal`,
  dropProtein: (n: number) => `Use the new estimate instead of my ${n} g`,
  keepsOwn: 'Your own target stays unless you switch it here.',
  updated: 'Updated. Your targets use the new estimates.',
  notNow: 'Not now',
} as const;

export function TargetsPage() {
  const profile = useProfile();
  if (!profile) return <Loading label="Loading your targets" />;
  return <Targets profile={profile} />;
}

function Targets({ profile }: { profile: Profile }) {
  const cfg = useAppConfig();
  const patch = useProfilePatch();
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState(false);
  const t = computedTargets(profile);
  const water = profile.waterGoalMl ?? waterDefaultMl(profile.units);
  const oz = profile.units === 'imperial';
  const showUpdate = cfg.targetsVersion === true && profile.targetsVersion !== 2;

  const save = async (p: ProfilePatchInput, note: string = C.saved) => {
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

  const version = profile.targetsVersion === 2 ? 2 : 1;
  const floor = CALORIE_FLOOR[profile.formulaBasis];

  return (
    <>
      <PageHead title={C.title} sub={C.sub} />
      <div className="set-hero" role="list" aria-label="Your targets now">
        <HeroStat label={C.calories} value={group(t.calories)} unit="kcal" own={t.caloriesOwn} color="var(--accent)" />
        <HeroStat label={C.protein} value={String(t.proteinG)} unit="g" own={t.proteinOwn} color="var(--protein)" />
        <HeroStat label={C.steps} value={profile.stepsTarget != null ? group(profile.stepsTarget) : '—'} unit={profile.stepsTarget != null ? 'steps' : ''} color="var(--steps)" />
        <HeroStat label={C.water} value={oz ? (water / ML_PER_OZ).toFixed(0) : group(water)} unit={oz ? 'fl oz' : 'ml'} own={profile.waterGoalMl != null} color="var(--water)" />
      </div>

      {showUpdate ? <UpdateOffer profile={profile} onOpen={() => setOffer(true)} /> : null}

      <div className="set-grid">
        <Section title={C.calories} sub={C.caloriesHelp}>
          <TargetForm
            key={`c${profile.calorieTarget ?? 'auto'}`}
            label={C.caloriesField}
            unit="kcal"
            initial={profile.calorieTarget ?? t.auto.calories}
            parse={parseCalories}
            error="Enter a whole number of calories, up to 6,000."
            busy={busy}
            own={t.caloriesOwn}
            onSave={(n) => {
              const { target, clamped } = clampCalories(profile.formulaBasis, n);
              return save({ calorieTarget: target }, (clamped ? C.calClamped : C.calSaved)(group(target)));
            }}
            onAuto={() => save({ calorieTarget: null }, `Using Nokaru’s estimate: ${group(t.auto.calories)} kcal.`)}
          />
          <dl className="set-explain">
            <div>
              <dt>Nokaru’s estimate</dt>
              <dd>
                <span className="num">{group(t.auto.calories)}</span> kcal
              </dd>
            </div>
            <div>
              <dt>How</dt>
              <dd>
                Resting energy from your height, starting weight and age (<span className="num">{group(t.auto.bmr)}</span> kcal), × {version === 2 ? '1.4' : '1.2'} for a usual day, then 500 less.
              </dd>
            </div>
            <div>
              <dt>Lowest target</dt>
              <dd>
                <span className="num">{group(floor)}</span> kcal for the {BASIS_WORD[profile.formulaBasis].toLowerCase()} basis. A target you type is rounded to 10 and never goes under it.
              </dd>
            </div>
          </dl>
        </Section>

        <Section title={C.protein} sub={C.proteinHelp}>
          <TargetForm
            key={`p${profile.proteinTargetG ?? 'auto'}`}
            label={C.proteinField}
            unit="g"
            initial={profile.proteinTargetG ?? t.auto.proteinG}
            parse={parseProtein}
            error={`Enter a whole number of grams from ${PROTEIN_MIN_G} to ${PROTEIN_MAX_G}.`}
            busy={busy}
            own={t.proteinOwn}
            onSave={(n) => save({ proteinTargetG: n }, C.proteinSaved(n))}
            onAuto={() => save({ proteinTargetG: null }, `Using Nokaru’s estimate: ${t.auto.proteinG} g.`)}
          />
          <dl className="set-explain">
            <div>
              <dt>Nokaru’s estimate</dt>
              <dd>
                <span className="num">{t.auto.proteinG}</span> g, {version === 2 ? '2.0 g per kg' : '0.8 g per lb'} of your goal weight
              </dd>
            </div>
            <div>
              <dt>Protein day</dt>
              <dd>
                <span className="num">{t.proteinDayG}</span> g or more counts as a protein day
              </dd>
            </div>
          </dl>
        </Section>

        <Section title={C.steps} sub={profile.stepsTarget == null ? C.stepsNone : C.stepsHelp}>
          <TargetForm
            key={`s${profile.stepsTarget ?? 'none'}`}
            label={C.stepsField}
            unit="steps"
            initial={profile.stepsTarget ?? null}
            parse={parseSteps}
            error="Enter a whole number of steps, up to 100,000."
            busy={busy}
            own={false}
            onSave={(n) => save({ stepsTarget: n }, `Steps target saved: ${group(n)}.`)}
          />
          {cfg.stepRampCap === true ? (
            <Field label={C.stepCap} hint={C.stepCapHelp}>
              {(a) => (
                <Select {...a} value={String(profile.stepRampCap ?? STEP_CAP_DEFAULT)} disabled={busy} onChange={(e) => void save({ stepRampCap: Number(e.target.value) }, `Step ceiling: ${group(Number(e.target.value))} steps.`)}>
                  {STEP_CAP_CHOICES.map((n) => (
                    <option key={n} value={n}>
                      {group(n)} steps{n === STEP_CAP_DEFAULT ? ' (default)' : ''}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
        </Section>

        <Section title={C.water} sub={C.waterHelp}>
          <TargetForm
            key={`w${profile.waterGoalMl ?? 'default'}-${profile.units}`}
            label={oz ? 'Fluid ounces a day' : 'Millilitres a day'}
            unit={oz ? 'fl oz' : 'ml'}
            initial={oz ? Math.round(water / ML_PER_OZ) : Math.round(water)}
            parse={(s) => {
              const n = Number(s.replace(/[\s,]/g, ''));
              if (!Number.isFinite(n) || n <= 0) return null;
              const ml = Math.round(oz ? n * ML_PER_OZ : n);
              return ml >= WATER_MIN_ML && ml <= WATER_MAX_ML ? ml : null;
            }}
            toNumber={(ml) => ml}
            error={oz ? 'Enter a goal from 17 to 202 fl oz.' : `Enter a goal from ${group(WATER_MIN_ML)} to ${group(WATER_MAX_ML)} ml.`}
            busy={busy}
            own={profile.waterGoalMl != null}
            autoLabel={C.waterDefault(oz ? '64 fl oz' : '1,900 ml')}
            onSave={(ml) => save({ waterGoalMl: ml }, 'Water goal saved')}
            onAuto={() => save({ waterGoalMl: null }, 'Water goal back to the default')}
          />
        </Section>
      </div>

      {offer && showUpdate ? <UpdatePanel profile={profile} onClose={() => setOffer(false)} /> : null}
    </>
  );
}

function HeroStat({ label, value, unit, own, color }: { label: string; value: string; unit: string; own?: boolean; color: string }) {
  return (
    <div className="set-hero-stat" role="listitem">
      <span className="set-hero-label">{label}</span>
      <span className="set-hero-value num" style={{ color }}>
        {value}
        {unit ? <small> {unit}</small> : null}
      </span>
      {own !== undefined ? <span className="set-hero-src">{own ? C.own : C.estimated}</span> : null}
    </div>
  );
}

/** One target: a number with Save, and "use Nokaru's" while the user's own is set. */
function TargetForm({
  label,
  unit,
  initial,
  parse,
  error,
  busy,
  own,
  onSave,
  onAuto,
  autoLabel = C.auto,
  toNumber,
}: {
  label: string;
  unit: string;
  initial: number | null;
  parse: (s: string) => number | null;
  error: string;
  busy: boolean;
  own: boolean;
  onSave: (n: number) => Promise<boolean>;
  onAuto?: () => Promise<boolean>;
  autoLabel?: string;
  toNumber?: (n: number) => number;
}) {
  const [text, setText] = useState(initial == null ? '' : String(initial));
  const [tried, setTried] = useState(false);
  const value = parse(text);
  const changed = text.trim() !== (initial == null ? '' : String(initial));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (value === null) return;
    await onSave(toNumber ? toNumber(value) : value);
  };
  return (
    <form className="set-target-form" onSubmit={submit} noValidate>
      <Field label={`${label} (${unit})`} error={tried && value === null ? error : null}>
        {(a) => <Input {...a} inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} className="set-num-input" />}
      </Field>
      <div className="toolbar">
        <Button type="submit" tone="primary" busy={busy} disabled={!changed}>
          {C.save}
        </Button>
        {own && onAuto ? (
          <Button tone="ghost" disabled={busy} onClick={() => void onAuto()}>
            {autoLabel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function UpdateOffer({ profile, onOpen }: { profile: Profile; onOpen: () => void }) {
  const next = estimate(profile, 2);
  return (
    <div className="note set-offer">
      <div>
        <strong>{C.update}</strong>
        <div>{C.updateSub(group(next.calories), next.proteinG)}</div>
      </div>
      <Button onClick={onOpen}>Review</Button>
    </div>
  );
}

/** "Update my targets?" (targets-v2.md §3): one patch, overrides dropped only when chosen. */
function UpdatePanel({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const patch = useProfilePatch();
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState(false);
  const v1 = estimate(profile, 1);
  const v2 = estimate(profile, 2);
  const calOwn = profile.calorieTarget ?? null;
  const proOwn = profile.proteinTargetG ?? null;
  const [dropCal, setDropCal] = useState(false);
  const [dropPro, setDropPro] = useState(false);
  const row = (label: string, from: number, to: number, unit: string, kept: boolean): ReactNode => (
    <div className="set-change">
      <span>{label}</span>
      <span className={`num${kept ? ' muted' : ''}`}>
        {group(from)} → {group(kept ? from : to)} {unit}
      </span>
    </div>
  );
  const update = async () => {
    setBusy(true);
    try {
      await patch({ targetsVersion: 2, ...(dropCal ? { calorieTarget: null } : {}), ...(dropPro ? { proteinTargetG: null } : {}) });
      toast(C.updated);
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      open
      onClose={onClose}
      title={C.updateTitle}
      footer={
        <>
          <Button tone="ghost" onClick={onClose} disabled={busy}>
            {C.notNow}
          </Button>
          <Button tone="primary" onClick={() => void update()} busy={busy}>
            Update
          </Button>
        </>
      }
    >
      <p>{C.updateBody}</p>
      {row(C.calories, calOwn ?? v1.calories, v2.calories, 'kcal', calOwn != null && !dropCal)}
      {row(C.protein, proOwn ?? v1.proteinG, v2.proteinG, 'g', proOwn != null && !dropPro)}
      {calOwn != null ? (
        <label className="set-check">
          <input type="checkbox" checked={dropCal} onChange={(e) => setDropCal(e.target.checked)} />
          {C.dropCalories(group(calOwn))}
        </label>
      ) : null}
      {proOwn != null ? (
        <label className="set-check">
          <input type="checkbox" checked={dropPro} onChange={(e) => setDropPro(e.target.checked)} />
          {C.dropProtein(proOwn)}
        </label>
      ) : null}
      {calOwn != null || proOwn != null ? <p className="muted t-caption">{C.keepsOwn}</p> : null}
    </Panel>
  );
}
