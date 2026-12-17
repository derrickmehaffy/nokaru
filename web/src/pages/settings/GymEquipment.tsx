import { useId } from 'react';
import { liftName } from '../../data/gym';
import { SegRadio, Switch } from './common';
import {
  EQUIP_GROUPS,
  equipmentName,
  isPlateFamily,
  lbForDisplay,
  lbFromDisplay,
  MAX_PLATE_SIZES,
  NOT_SURE_FALLBACK,
  planLine,
  platesOffered,
  PRESET_DESCRIPTIONS,
  PRESET_IDS,
  PRESET_LABELS,
  presetEquipment,
  previewFor,
  setAttrs,
  setBase,
  setMachine,
  setPlateUnit,
  toggleFamily,
  toggleSize,
  unknownFamilies,
  type EquipmentFamily,
  type EquipmentProfileValue,
  type PlatesValue,
  type PresetId,
  type WeightUnit,
} from './gymLogic';

// Computed once: the presets are constants.
const PLAN_LINES = Object.fromEntries(PRESET_IDS.map((id) => [id, planLine(presetEquipment(id))])) as Record<PresetId, string>;

/** The five preset cards: a label, what's there, and what it means for the plan. */
export function PresetCards({ legend, value, onChange }: { legend: string; value: PresetId | null; onChange: (id: PresetId) => void }) {
  const name = useId();
  return (
    <fieldset className="set-presets">
      <legend className="set-legend">{legend}</legend>
      {PRESET_IDS.map((id) => (
        <label key={id} className={`set-preset${value === id ? ' on' : ''}`}>
          <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChange(id)} />
          <span className="set-radio-text">
            <span className="set-preset-name">{PRESET_LABELS[id]}</span>
            <span className="set-radio-sub">{PRESET_DESCRIPTIONS[id]}</span>
            <span className="set-preset-plan">{PLAN_LINES[id]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

type Loose = Record<string, unknown>;

/** The checklist in three groups, with each family's attribute row under it when ticked. */
export function EquipmentChecklist({ equipment, from, units, onChange }: { equipment: EquipmentProfileValue; from: PresetId | null; units: 'imperial' | 'metric'; onChange: (e: EquipmentProfileValue) => void }) {
  const eq = equipment as Loose;
  const unknown = unknownFamilies(eq);
  return (
    <div className="set-equip">
      {EQUIP_GROUPS.map((g) => (
        <fieldset key={g.key} className="set-equip-group">
          <legend className="set-legend">{g.title}</legend>
          <ul>
            {g.families.map((f) => {
              const on = eq[f] !== undefined;
              return (
                <li key={f} className={on ? 'on' : undefined}>
                  <label className="set-check">
                    <input type="checkbox" checked={on} onChange={(e) => onChange(toggleFamily(equipment, f, e.target.checked, from))} />
                    {equipmentName(f)}
                  </label>
                  {on && NOT_SURE_FALLBACK[f] ? <AttrRow family={f} attrs={(eq[f] ?? {}) as Loose} units={units} onChange={(a) => onChange(setAttrs(equipment, f, a))} /> : null}
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
      {unknown.length ? (
        <p className="muted t-caption">
          Other equipment ({unknown.length}): kept as it is when you save.
        </p>
      ) : null}
    </div>
  );
}

function AttrRow({ family, attrs, units, onChange }: { family: EquipmentFamily; attrs: Loose; units: 'imperial' | 'metric'; onChange: (a: Loose) => void }) {
  const id = useId();
  const both = (a: string, b: string, aw: string, bw: string, legend: string) => {
    const v = (attrs.variants as string[] | undefined) ?? [];
    const value = v.length === 2 ? 'both' : (v[0] ?? null);
    return (
      <SegRadio
        legend={`${equipmentName(family)}: ${legend}`}
        value={value}
        options={[
          { value: a, label: aw },
          { value: b, label: bw },
          { value: 'both', label: 'Both' },
        ]}
        onChange={(x) => onChange({ variants: x === 'both' ? [a, b] : [x] })}
      />
    );
  };
  const yesNo = (key: string, legend: string) => (
    <SegRadio
      legend={`${equipmentName(family)}: ${legend}`}
      value={attrs[key] === true ? 'yes' : 'no'}
      options={[
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' },
      ]}
      onChange={(x) => onChange({ [key]: x === 'yes' })}
    />
  );
  const weight = (legend: string) => {
    const unit = units === 'imperial' ? 'lb' : 'kg';
    const shown = lbForDisplay((attrs.maxLb as number | undefined) ?? 50, units);
    return (
      <span className="set-attr-num">
        <label htmlFor={id}>{legend}</label>
        <input
          id={id}
          className="input set-num-input"
          type="number"
          min={units === 'imperial' ? 5 : 2}
          max={units === 'imperial' ? 200 : 90}
          step={units === 'imperial' ? 5 : 2}
          value={shown}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n) && n > 0) onChange({ maxLb: lbFromDisplay(n, units) });
          }}
        />
        <span className="muted">{unit}</span>
      </span>
    );
  };
  let control = null;
  let legend = '';
  if (family === 'leg-curl') control = both('seated', 'lying', 'Seated', 'Lying', (legend = 'Seated, lying or both?'));
  else if (family === 'calf-raise') control = both('standing', 'seated', 'Standing', 'Seated', (legend = 'Standing, seated or both?'));
  else if (family === 'bench') control = yesNo('adjustable', (legend = 'Adjusts to upright?'));
  else if (family === 'rack') control = yesNo('safeties', (legend = 'Safety arms or pins that catch the bar?'));
  else if (family === 'dumbbells') control = weight('Heaviest pair');
  else if (family === 'kettlebells') control = weight('Heaviest kettlebell');
  else if (family === 'treadmill')
    control = (
      <span className="set-attr-num">
        <label htmlFor={id}>Highest incline</label>
        <input
          id={id}
          className="input set-num-input"
          type="number"
          min={0}
          max={30}
          step={1}
          value={(attrs.maxInclinePct as number | undefined) ?? 12}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) onChange({ maxInclinePct: Math.min(30, Math.max(0, Math.round(n))) });
          }}
        />
        <span className="muted">%</span>
      </span>
    );
  return (
    <div className="set-attr">
      {legend ? <span className="set-attr-label" aria-hidden="true">{legend}</span> : null}
      {control}
    </div>
  );
}

/** "What you'll do here": the six plan slots as this gym resolves them. */
export function PlanPreview({ equipment }: { equipment: EquipmentProfileValue }) {
  const p = previewFor(equipment);
  return (
    <div className="set-preview">
      <p className="set-preview-line">{planLine(equipment)}</p>
      <ol>
        {p.slots.map((s) => (
          <li key={s.slot}>
            <span className="muted">{liftName(s.slot)}</span>
            <span className={s.selection.exercise ? undefined : 'muted'}>
              {s.selection.exercise ? (s.selection.status === 'main' ? 'Usual machine' : liftName(s.selection.exercise)) : 'Skipped here'}
            </span>
          </li>
        ))}
        <li>
          <span className="muted">Incline walk</span>
          <span>{p.inclineWalk.equipment === 'treadmill' && 'maxInclinePct' in p.inclineWalk ? `Treadmill, up to ${p.inclineWalk.maxInclinePct}%` : <span className="muted">No treadmill</span>}</span>
        </li>
      </ol>
    </div>
  );
}

/** Plates and plate-loaded machines (gym.md "Plates"): sizes on hand, and each machine's sled. */
export function PlatesEditor({ plates, equipment, defaultUnit, onChange }: { plates: PlatesValue | null; equipment: EquipmentProfileValue; defaultUnit: WeightUnit; onChange: (p: PlatesValue | null) => void }) {
  const unit = plates?.unit ?? defaultUnit;
  const offered = platesOffered(plates, unit);
  const have = plates?.unit === unit ? plates.available : [];
  const machines = (Object.keys(equipment) as string[]).filter(isPlateFamily);
  return (
    <div className="set-stack">
      <div className="set-inline">
        <span className="set-inline-label" aria-hidden="true">
          Unit
        </span>
        <SegRadio<WeightUnit>
          legend="Plates unit"
          value={unit}
          options={[
            { value: 'lb', label: 'lb' },
            { value: 'kg', label: 'kg' },
          ]}
          onChange={(u) => onChange(setPlateUnit(plates, u))}
        />
      </div>
      <fieldset className="set-plates">
        <legend className="set-legend">Plates you have</legend>
        <p className="muted t-caption">Tick each size you have a pair of. Up to {MAX_PLATE_SIZES} sizes.</p>
        <div className="set-plate-grid">
          {offered.map((s) => {
            const on = have.includes(s);
            return (
              <label key={s} className={`set-plate${on ? ' on' : ''}`}>
                <input type="checkbox" checked={on} disabled={!on && have.length >= MAX_PLATE_SIZES} onChange={() => onChange(toggleSize(plates ?? null, s, unit))} />
                <span className="num">
                  {s} {unit}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {machines.length ? (
        <div className="set-stack-tight">
          <span className="set-legend">Plate-loaded machines</span>
          {machines.map((f) => {
            const m = plates?.machines[f];
            return (
              <div key={f} className="set-machine">
                <Switch label={equipmentName(f)} sub={m ? undefined : 'Uses a weight stack'} checked={!!m} onChange={(on) => onChange(setMachine(plates, f, on, unit))} />
                {m ? (
                  <SledInput family={f} base={m.base} unit={unit} onChange={(b) => onChange(setBase(plates, f, b))} />
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="muted t-caption">Tick a leg press, chest press, row, shoulder press, lat pulldown or leg curl machine to set it as plate-loaded.</p>
      )}
    </div>
  );
}

function SledInput({ family, base, unit, onChange }: { family: string; base: number; unit: WeightUnit; onChange: (n: number) => void }) {
  const id = useId();
  return (
    <span className="set-attr-num set-sled">
      <label htmlFor={id}>Empty weight (sled)</label>
      <input id={id} aria-describedby={`${id}-h`} className="input set-num-input" type="number" min={0} max={500} step={0.5} value={base} onChange={(e) => onChange(Number(e.target.value))} data-family={family} />
      <span className="muted">{unit}</span>
      <span id={`${id}-h`} className="muted t-caption">
        Leave at 0 if you don't know
      </span>
    </span>
  );
}
