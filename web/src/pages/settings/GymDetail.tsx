import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { Button, ConfirmButton, Empty, Field, Input, Panel, Select, TextArea, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { useAppConfig, useWrites } from '../../data/store';
import { Section, SegRadio, Switch, useProfile } from './common';
import { G, useGyms } from './Gyms';
import { EquipmentChecklist, PlanPreview, PlatesEditor, PresetCards } from './GymEquipment';
import {
  CHECK_IN_WORD,
  DAY_NAME,
  dayError,
  DAYS,
  dayState,
  isPresetEquipment,
  nextInterval,
  platesToSave,
  PRESET_LABELS,
  presetEquipment,
  presetSummary,
  PRESET_IDS,
  sameValue,
  TIME_STEPS,
  timeText,
  type CheckIn,
  type DayKey,
  type DayState,
  type EquipmentProfileValue,
  type GymRow,
  type Interval,
  type PlatesValue,
  type PresetId,
  type WeeklyHours,
} from './gymLogic';

export function GymDetailPage() {
  const { id } = useParams({ from: '/settings/gyms/$id' });
  const gyms = useGyms();
  const gym = gyms.find((g) => g.documentId === id);
  if (!gym) {
    return (
      <>
        <PageHead title={G.title} />
        <section className="card">
          <h2 className="sr-only">Gym</h2>
          <Empty title="This gym isn’t here">It may have been deleted, or it’s still loading.</Empty>
        </section>
      </>
    );
  }
  return <GymDetail key={gym.documentId} gym={gym} />;
}

/** The fields a save writes, and the row's refresh: one helper for every card. */
function useGymSave(gym: GymRow) {
  const { update, reload } = useWrites();
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const save = async (card: string, patch: Partial<GymRow>, note: string) => {
    setBusy(card);
    try {
      await update('gyms', gym.documentId, patch);
      if (patch.isDefault === true) void reload('gyms');
      toast(note);
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, save };
}

function GymDetail({ gym }: { gym: GymRow }) {
  const cfg = useAppConfig();
  const { busy, save } = useGymSave(gym);
  const { remove, restore } = useWrites();
  const { toast, fail } = useToast();
  const navigate = useNavigate();

  const del = async () => {
    try {
      await remove('gyms', gym.documentId);
      void navigate({ to: '/settings/gyms' });
      toast(`${gym.name} deleted`, { label: 'Undo', run: () => void restore('gyms', gym).then(() => toast(`${gym.name} is back`), fail) });
    } catch (e) {
      fail(e);
    }
  };

  return (
    <>
      <PageHead title={gym.name} sub={[presetSummary(gym), gym.isDefault ? 'Your default gym' : null].filter(Boolean).join(' · ')} />
      <div className="set-gym-layout">
        <div className="set-stack">
          <EquipmentCard gym={gym} plates={cfg.gymPlates === true} busy={busy === 'equipment'} save={save} />
        </div>
        <div className="set-stack">
          <DetailsCard gym={gym} busy={busy === 'details'} save={save} />
          <HoursCard gym={gym} busy={busy === 'hours'} save={save} />
          <Section title="Delete gym" sub={`Delete ${gym.name}? Past sessions stay in your history.`}>
            <ConfirmButton confirmLabel={`Delete ${gym.name}`} onConfirm={() => void del()}>
              Delete gym
            </ConfirmButton>
          </Section>
        </div>
      </div>
    </>
  );
}

type Save = (card: string, patch: Partial<GymRow>, note: string) => Promise<boolean>;

function DetailsCard({ gym, busy, save }: { gym: GymRow; busy: boolean; save: Save }) {
  const [name, setName] = useState(gym.name);
  const [location, setLocation] = useState(gym.location ?? '');
  const [checkIn, setCheckIn] = useState<CheckIn | ''>(gym.checkIn ?? '');
  const [notes, setNotes] = useState(gym.notes ?? '');
  const [planName, setPlanName] = useState(gym.planName ?? '');
  const [cost, setCost] = useState(gym.monthlyCost != null ? String(gym.monthlyCost) : '');
  const [currency, setCurrency] = useState(gym.currency ?? 'USD');
  const [renewal, setRenewal] = useState(gym.renewalDate ?? '');
  const [tried, setTried] = useState(false);

  const nameOk = name.trim().length > 0 && name.trim().length <= 80;
  const costNum = cost.trim() === '' ? null : Number(cost.replace(',', '.'));
  const costOk = costNum === null || (Number.isFinite(costNum) && costNum >= 0 && costNum <= 10_000);
  const currencyOk = costNum === null || /^[A-Z]{3}$/.test(currency.trim().toUpperCase());
  const next: Partial<GymRow> = {
    name: name.trim(),
    location: location.trim() || null,
    checkIn: checkIn || null,
    notes: notes.trim() || null,
    planName: planName.trim() || null,
    monthlyCost: costNum === null ? null : Math.round(costNum * 100) / 100,
    currency: costNum === null ? (gym.currency ?? null) : currency.trim().toUpperCase(),
    renewalDate: renewal || null,
  };
  const changed = (Object.keys(next) as (keyof GymRow)[]).filter((k) => (next[k] ?? null) !== (gym[k] ?? null));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!nameOk || !costOk || !currencyOk || !changed.length) return;
    const patch = Object.fromEntries(changed.map((k) => [k, next[k]])) as Partial<GymRow>;
    // monthlyCost needs a currency (currency_required): send both together
    if ('monthlyCost' in patch && patch.monthlyCost != null) patch.currency = next.currency;
    await save('details', patch, 'Gym saved');
  };

  return (
    <Section title="Details">
      <form className="set-stack" onSubmit={submit} noValidate>
        <Field label={G.name} error={tried && !nameOk ? G.nameError : null}>
          {(a) => <Input {...a} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Location" hint="Free text only, never map coordinates.">
          {(a) => <Input {...a} value={location} maxLength={200} placeholder="e.g. Downtown, next to the grocery store" onChange={(e) => setLocation(e.target.value)} />}
        </Field>
        <Field label="How you check in" hint="Nokaru saves how you check in, never the code or card number.">
          {(a) => (
            <Select {...a} value={checkIn} onChange={(e) => setCheckIn(e.target.value as CheckIn | '')}>
              <option value="">Not set</option>
              {(Object.keys(CHECK_IN_WORD) as CheckIn[]).map((c) => (
                <option key={c} value={c}>
                  {CHECK_IN_WORD[c]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <fieldset className="set-fieldset">
          <legend className="set-legend">Membership</legend>
          <div className="set-pair-plain">
            <Field label="Plan or tier">{(a) => <Input {...a} value={planName} maxLength={80} onChange={(e) => setPlanName(e.target.value)} />}</Field>
            <Field label="Renewal date">{(a) => <Input {...a} type="date" value={renewal} onChange={(e) => setRenewal(e.target.value)} className="set-date-input" />}</Field>
            <Field label="Cost per month" error={tried && !costOk ? 'Enter an amount from 0 to 10,000.' : null}>
              {(a) => <Input {...a} inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} className="set-num-input" />}
            </Field>
            <Field label="Currency" hint="A 3-letter code, e.g. USD" error={tried && !currencyOk ? 'Use a 3-letter code such as USD or EUR.' : null}>
              {(a) => <Input {...a} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} className="set-num-input" />}
            </Field>
          </div>
        </fieldset>
        <Field label="Notes" hint="Don't store door codes or membership numbers here.">
          {(a) => <TextArea {...a} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />}
        </Field>
        <div>
          <Button type="submit" tone="primary" busy={busy} disabled={!changed.length}>
            Save details
          </Button>
        </div>
      </form>
      <div className="set-mt">
        <Switch
          label={G.makeDefault}
          sub={gym.isDefault ? `${gym.name} is your default.` : G.defaultSub}
          checked={gym.isDefault}
          disabled={busy || gym.isDefault}
          onChange={(on) => (on ? void save('details', { isDefault: true }, `${gym.name} is your default.`) : undefined)}
        />
      </div>
    </Section>
  );
}

function EquipmentCard({ gym, plates: platesOn, busy, save }: { gym: GymRow; plates: boolean; busy: boolean; save: Save }) {
  const profile = useProfile();
  const units = profile?.units ?? 'imperial';
  const [equipment, setEquipment] = useState<EquipmentProfileValue>(gym.equipment ?? {});
  const [preset, setPreset] = useState<PresetId | null>(gym.preset);
  const [plates, setPlates] = useState<PlatesValue | null>(gym.plates ?? null);
  const [switchTo, setSwitchTo] = useState<PresetId | null>(null);

  const platesOut = platesOn ? safePlates(plates, equipment) : undefined;
  const dirty = !sameValue(equipment, gym.equipment ?? {}) || preset !== gym.preset || (platesOn && !sameValue(platesOut ?? null, gym.plates ?? null));
  // A gym saved without a preset still reads as one when its equipment matches it exactly
  const shown = preset && isPresetEquipment(preset, equipment) ? preset : (PRESET_IDS.find((id) => isPresetEquipment(id, equipment)) ?? preset);
  const custom = !shown || !isPresetEquipment(shown, equipment);
  const pickedCard = shown && !custom ? shown : null;

  const applyPreset = (id: PresetId) => {
    setPreset(id);
    setEquipment(presetEquipment(id));
    setSwitchTo(null);
  };
  const pick = (id: PresetId) => {
    if (id === pickedCard) return;
    // Switching away from changes made by hand asks first (equip.preset.replace)
    if (custom && Object.keys(equipment).length > 0) setSwitchTo(id);
    else applyPreset(id);
  };
  const submit = async () => {
    const patch: Partial<GymRow> = { equipment, preset };
    if (platesOn) patch.plates = platesOut ?? null;
    await save('equipment', patch, 'Equipment saved');
  };
  const reset = () => {
    setEquipment(gym.equipment ?? {});
    setPreset(gym.preset);
    setPlates(gym.plates ?? null);
  };

  const actions = (
    <div className="toolbar">
      <Button tone="ghost" disabled={!dirty || busy} onClick={reset}>
        Undo changes
      </Button>
      <Button tone="primary" busy={busy} disabled={!dirty} onClick={() => void submit()}>
        Save equipment
      </Button>
    </div>
  );

  return (
    <>
      <Section title="What you’ll do here" sub="The plan’s six lifts at this gym, from what’s ticked below.">
        <PlanPreview equipment={equipment} />
      </Section>
      <Section title="Equipment" sub={custom ? (preset ? `Custom (from ${PRESET_LABELS[preset]})` : 'Custom') : `${PRESET_LABELS[shown!]}, as it comes`} action={actions}>
        <details className="set-details" open={Object.keys(gym.equipment ?? {}).length === 0}>
          <summary>Start from a preset</summary>
          <PresetCards legend="What's there" value={pickedCard} onChange={pick} />
        </details>
        <EquipmentChecklist equipment={equipment} from={preset} units={units} onChange={setEquipment} />
        <p className="muted t-caption">Not sure what’s there? That’s fine. Tap “Not here” in a session and Nokaru will update this.</p>
      </Section>
      {platesOn ? (
        <Section title="Plates" sub="For plate math on the gym day: “Sled 90 + 2×25 per side”." action={dirty ? actions : undefined}>
          <PlatesEditor plates={plates} equipment={equipment} defaultUnit={units === 'metric' ? 'kg' : 'lb'} onChange={setPlates} />
        </Section>
      ) : null}
      <Panel
        open={switchTo !== null}
        onClose={() => setSwitchTo(null)}
        title={switchTo ? `Switch to ${PRESET_LABELS[switchTo]}?` : ''}
        footer={
          <>
            <Button tone="ghost" onClick={() => setSwitchTo(null)}>
              Keep mine
            </Button>
            <Button tone="primary" onClick={() => switchTo && applyPreset(switchTo)}>
              Switch
            </Button>
          </>
        }
      >
        <p>Your equipment changes will be replaced. Nothing is saved until you press Save equipment.</p>
      </Panel>
    </>
  );
}

function safePlates(p: PlatesValue | null, eq: EquipmentProfileValue): PlatesValue | null {
  try {
    return platesToSave(p, eq);
  } catch {
    return p;
  }
}

const STATE_WORD: { value: DayState; label: string }[] = [
  { value: 'hours', label: 'Hours' },
  { value: 'closed', label: 'Closed' },
  { value: 'unknown', label: 'Not sure' },
];

function HoursCard({ gym, busy, save }: { gym: GymRow; busy: boolean; save: Save }) {
  const [hours, setHours] = useState<WeeklyHours>(gym.hours ?? {});
  const [holiday, setHoliday] = useState(gym.holidayNotes ?? '');
  const errors = Object.fromEntries(DAYS.map((d) => [d, hours[d] ? dayError(hours[d]!) : null])) as Record<DayKey, string | null>;
  const valid = DAYS.every((d) => !errors[d]);
  const out: WeeklyHours | null = Object.keys(hours).length ? hours : null;
  const dirty = !sameValue(out, gym.hours ?? null) || (holiday.trim() || null) !== (gym.holidayNotes ?? null);

  const setDay = (d: DayKey, v: Interval[] | undefined) =>
    setHours((h) => {
      const n = { ...h };
      if (v === undefined) delete n[d];
      else n[d] = v;
      return n;
    });
  const setState = (d: DayKey, s: DayState) => setDay(d, s === 'unknown' ? undefined : s === 'closed' ? [] : (hours[d]?.length ? hours[d] : [{ open: '06:00', close: '22:00' }]));
  const copyFrom = (from: DayKey, to: readonly DayKey[]) =>
    setHours((h) => {
      const n = { ...h };
      for (const d of to) {
        if (h[from] === undefined) delete n[d];
        else n[d] = h[from]!.map((i) => ({ ...i }));
      }
      return n;
    });

  const submit = () => save('hours', { hours: out, holidayNotes: holiday.trim() || null }, 'Hours saved');

  return (
    <Section
      title="Hours"
      sub={Object.keys(gym.hours ?? {}).length ? 'In the gym’s local time.' : 'Add hours to see “open until” on gym days.'}
      action={
        <Button tone="primary" busy={busy} disabled={!dirty || !valid} onClick={() => void submit()}>
          Save hours
        </Button>
      }
    >
      <div className="toolbar set-hours-tools">
        <Button tone="ghost" icon="copy" onClick={() => copyFrom('mon', ['tue', 'wed', 'thu', 'fri'])}>
          Copy Monday to weekdays
        </Button>
        <Button tone="ghost" icon="copy" onClick={() => copyFrom('mon', DAYS.slice(1))}>
          Copy Monday to every day
        </Button>
      </div>
      <ul className="set-days">
        {DAYS.map((d) => {
          const s = dayState(out, d);
          const day = hours[d] ?? [];
          const add = nextInterval(day);
          return (
            <li key={d} className="set-day">
              <div className="set-day-head">
                <span className="set-day-name">{DAY_NAME[d]}</span>
                <SegRadio legend={`${DAY_NAME[d]} hours`} value={s} options={STATE_WORD} onChange={(v) => setState(d, v)} />
              </div>
              {s === 'hours' ? (
                <div className="set-intervals">
                  {day.map((iv, i) => (
                    <div key={i} className="set-interval">
                      <TimeSelect label={`${DAY_NAME[d]}, opens`} value={iv.open} max="23:45" onChange={(v) => setDay(d, day.map((x, j) => (j === i ? { ...x, open: v } : x)))} />
                      <span aria-hidden="true">–</span>
                      <TimeSelect label={`${DAY_NAME[d]}, closes`} value={iv.close} min="00:15" onChange={(v) => setDay(d, day.map((x, j) => (j === i ? { ...x, close: v } : x)))} />
                      <Button tone="ghost" aria-label={`Remove these hours, ${DAY_NAME[d]} ${timeText(iv.open)} to ${timeText(iv.close)}`} onClick={() => setDay(d, day.filter((_, j) => j !== i))}>
                        Remove
                      </Button>
                    </div>
                  ))}
                  <div className="toolbar">
                    {add ? (
                      <Button tone="ghost" icon="plus" onClick={() => setDay(d, [...day, add])}>
                        Add hours
                      </Button>
                    ) : null}
                    <Button tone="ghost" onClick={() => setDay(d, [{ open: '00:00', close: '24:00' }])}>
                      Open 24 hours
                    </Button>
                  </div>
                  {errors[d] ? (
                    <p className="field-error" role="alert">
                      {errors[d]}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="muted t-caption">Open past midnight? Close at Midnight, then add the early hours on the next day from 12:00 AM.</p>
      <Field label="Holiday hours">{(a) => <TextArea {...a} value={holiday} maxLength={500} placeholder={'e.g. "Closed Thanksgiving, short hours Dec 24"'} onChange={(e) => setHoliday(e.target.value)} />}</Field>
    </Section>
  );
}

function TimeSelect({ label, value, min = '00:00', max = '24:00', onChange }: { label: string; value: string; min?: string; max?: string; onChange: (v: string) => void }) {
  return (
    <select className="input set-time" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {TIME_STEPS.filter((t) => t >= min && t <= max).map((t) => (
        <option key={t} value={t}>
          {t === '24:00' ? 'Midnight (end of day)' : timeText(t)}
        </option>
      ))}
    </select>
  );
}
