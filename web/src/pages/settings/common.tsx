/**
 * Settings helpers shared by the sections: the profile PATCH (profile.md: every edit after setup
 * sends only what changed), unit conversions ported from the app (app/src/state/setupDraft.ts and
 * app/src/features/profile/logic.ts), and a few small controls the kit doesn't have (a switch, a
 * radio list, a section card).
 */
import { useCallback, useId, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { MeResponse, Profile, ProfilePatchInput } from '@nokaru/shared/schemas';
import { kgToLb, lbToKg } from '@nokaru/shared/units';
import { api } from '../../data/api';
import { useMe, useWrites } from '../../data/store';
import './settings.css';

type Units = Profile['units'];

/**
 * `api()` with PATCH. The shared Method type has no PATCH yet (see the report's shared changes);
 * fetch sends whatever method string it gets, so this only widens the type.
 */
export function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return api<T>('PATCH' as unknown as 'PUT', path, body);
}

/** The signed-in profile, or null while loading or before setup. */
export function useProfile(): Profile | null {
  return useMe().data?.profile ?? null;
}

/**
 * Saves a profile change with PATCH /api/me/profile (only the fields given) and puts the saved
 * profile in the ['me'] cache. Optimistic: the change shows at once and is rolled back if refused.
 */
export function useProfilePatch() {
  const qc = useQueryClient();
  const { setMe } = useWrites();
  return useCallback(
    async (patch: ProfilePatchInput): Promise<Profile> => {
      const before = qc.getQueryData<MeResponse>(['me']);
      if (before?.profile) setMe({ ...before, profile: { ...before.profile, ...patch } as Profile });
      try {
        const saved = await apiPatch<Profile>('/api/me/profile', patch);
        const now = qc.getQueryData<MeResponse>(['me']);
        if (now) setMe({ ...now, profile: saved });
        return saved;
      } catch (e) {
        if (before) setMe(before);
        throw e;
      }
    },
    [qc, setMe],
  );
}

/* ---------- numbers and units (app/src/state/setupDraft.ts) ---------- */

export const HEIGHT_CM = { min: 100, max: 250 } as const;
/** Weight bounds (exclusive), from the shared ProfileInput. */
export const WEIGHT_KG = { min: 20, max: 400 } as const;
const CM_PER_IN = 2.54;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function parseDecimal(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function cmToFtIn(cm: number): { ft: number; inches: number } {
  let total = Math.round(cm / CM_PER_IN);
  const ft = Math.floor(total / 12);
  total -= ft * 12;
  return { ft, inches: total };
}

export function imperialToCm(ft: string, inches: string): number | null {
  const f = parseDecimal(ft);
  const i = inches.trim() === '' ? 0 : parseDecimal(inches);
  if (f == null || i == null || !Number.isInteger(f) || i >= 12) return null;
  const cm = Math.round((f * 12 + i) * CM_PER_IN);
  return cm >= HEIGHT_CM.min && cm <= HEIGHT_CM.max ? cm : null;
}

export function metricToCm(text: string): number | null {
  const cm = parseDecimal(text);
  return cm != null && cm >= HEIGHT_CM.min && cm <= HEIGHT_CM.max ? round1(cm) : null;
}

/** "160 cm", or "5′ 3″" in imperial. */
export function heightText(cm: number, units: Units): string {
  if (units === 'metric') return `${round1(cm)} cm`;
  const { ft, inches } = cmToFtIn(cm);
  return `${ft}′ ${inches}″`;
}

export function weightTextToKg(text: string, units: Units): number | null {
  const n = parseDecimal(text);
  if (n == null) return null;
  const kg = units === 'imperial' ? lbToKg(n) : Math.round(n * 1000) / 1000;
  return kg > WEIGHT_KG.min && kg < WEIGHT_KG.max ? kg : null;
}

export function kgToWeightText(kg: number, units: Units): string {
  const v = round1(units === 'imperial' ? kgToLb(kg) : kg);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** "56 kg" or "123.5 lb". */
export const weightText = (kg: number, units: Units): string => `${kgToWeightText(kg, units)} ${units === 'imperial' ? 'lb' : 'kg'}`;

export const group = (n: number) => Math.round(n).toLocaleString('en-US');

/** "Nov 28" (app/src/features/claudeAccess/copy.ts). */
export function shortDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(d);
}

/* ---------- small controls ---------- */

/** A section of a settings page: a card with a heading and an optional line under it. */
export function Section({ title, sub, action, children, className = '' }: { title?: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section className={`card set-card ${className}`} aria-labelledby={title ? id : undefined}>
      {title || action ? (
        <div className="set-card-head">
          <div>
            {title ? <h2 id={id}>{title}</h2> : null}
            {sub ? <p className="set-card-sub">{sub}</p> : null}
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** An on/off switch with a visible label and an optional line under it. */
export function Switch({ label, sub, checked, onChange, disabled }: { label: string; sub?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="set-switch-row">
      <label htmlFor={id} className="set-switch-text">
        <span className="set-switch-label">{label}</span>
        {sub ? <span className="set-switch-sub">{sub}</span> : null}
      </label>
      <button id={id} type="button" role="switch" aria-checked={checked} className="set-switch" disabled={disabled} onClick={() => onChange(!checked)}>
        <span aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * A radio group as a list of rows (native radios, so arrows move between them and the choice is
 * said in words, never colour alone).
 */
export function RadioList<T extends string>({
  legend,
  options,
  value,
  onChange,
  disabled,
  hideLegend,
  compact,
}: {
  legend: string;
  options: { value: T; label: string; sub?: string }[];
  value: T | null;
  onChange: (v: T) => void;
  disabled?: boolean;
  hideLegend?: boolean;
  compact?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className={`set-radios${compact ? ' compact' : ''}`} disabled={disabled}>
      <legend className={hideLegend ? 'sr-only' : 'set-legend'}>{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className={`set-radio${o.value === value ? ' on' : ''}`}>
          <input type="radio" name={name} value={o.value} checked={o.value === value} onChange={() => onChange(o.value)} />
          <span className="set-radio-text">
            <span>{o.label}</span>
            {o.sub ? <span className="set-radio-sub">{o.sub}</span> : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** A row of segmented radio buttons (44px targets), for short choices such as units or levels. */
export function SegRadio<T extends string>({ legend, options, value, onChange, disabled, hideLegend = true }: { legend: string; options: { value: T; label: string }[]; value: T | null; onChange: (v: T) => void; disabled?: boolean; hideLegend?: boolean }) {
  const name = useId();
  return (
    <fieldset className="set-seg" disabled={disabled}>
      <legend className={hideLegend ? 'sr-only' : 'set-legend'}>{legend}</legend>
      <div className="set-seg-track">
        {options.map((o) => (
          <label key={o.value} className={o.value === value ? 'on' : undefined}>
            <input type="radio" name={name} value={o.value} checked={o.value === value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A key–value row for read-only facts. */
export function Fact({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="set-fact">
      <div>
        <div className="set-fact-label">{label}</div>
        {sub ? <div className="set-fact-sub">{sub}</div> : null}
      </div>
      <div className="set-fact-value">{value}</div>
    </div>
  );
}
