/**
 * The first-run setup draft (steps 1–2). In memory only: it outlives a
 * fold/unfold (screens remount, the store doesn't) and a failed save, but
 * body stats are never written to kv storage. Cleared after a successful
 * save and whenever the local session is cleared (sign-out, 401).
 *
 * Canonical values are metric (cm, kg) and null until the text parses and is
 * in range; the raw texts are kept so a half-typed field survives a remount.
 */
import { create } from 'zustand';
import { kgToLb, lbToKg, type ActivityLevel, type Units } from '@nokaru/shared';

import type { FormulaBasis } from '../setup/formulaBasis';

/** heightCm bounds from the shared ProfileInput. */
export const HEIGHT_CM = { min: 100, max: 250 } as const;
/** Weight bounds (exclusive) from the shared ProfileInput. */
export const WEIGHT_KG = { min: 20, max: 400 } as const;

const CM_PER_IN = 2.54;

export type SetupField =
  | 'heightCm'
  | 'birthDate'
  | 'formulaBasis'
  | 'activityLevel'
  | 'startWeightKg'
  | 'goalWeightKg'
  | 'form';

export interface SetupDraft {
  units: Units;
  /** Imperial height texts (feet, inches) or the metric text (cm). */
  heightFt: string;
  heightIn: string;
  heightCmText: string;
  heightCm: number | null;
  /** YYYY-MM-DD, already checked against the shared BirthDate schema. */
  birthDate: string | null;
  /** The calorie formula's basis (setup/formulaBasis.ts). No default: the person picks. */
  formulaBasis: FormulaBasis | null;
  activityLevel: ActivityLevel | null;
  startWeightText: string;
  startWeightKg: number | null;
  goalWeightText: string;
  goalWeightKg: number | null;
  /**
   * Lose weight or keep it steady (maintenance.md §1; asked only with app-config `maintenanceGoal`).
   * Steady needs no goal weight: the start weight is the centre, and the goal weight mirrors it.
   */
  goal: 'lose' | 'maintain';
  /** From a 400's zod issues (or the client-side check), by field. */
  fieldErrors: Partial<Record<SetupField, string>>;
}

interface SetupDraftState extends SetupDraft {
  setUnits: (units: Units) => void;
  setHeightImperial: (ft: string, inches: string) => void;
  setHeightMetric: (cm: string) => void;
  setBirthDate: (date: string) => void;
  setFormulaBasis: (basis: FormulaBasis) => void;
  setActivityLevel: (level: ActivityLevel) => void;
  setStartWeight: (text: string) => void;
  setGoalWeight: (text: string) => void;
  setGoal: (goal: 'lose' | 'maintain') => void;
  setFieldErrors: (errors: SetupDraft['fieldErrors']) => void;
  reset: () => void;
}

const initial: SetupDraft = {
  units: 'imperial',
  heightFt: '',
  heightIn: '',
  heightCmText: '',
  heightCm: null,
  birthDate: null,
  formulaBasis: null,
  activityLevel: null,
  startWeightText: '',
  startWeightKg: null,
  goalWeightText: '',
  goalWeightKg: null,
  goal: 'lose',
  fieldErrors: {},
};

/** A decimal number typed by a person ("182", "182.5", "182,5"), or null. */
export function parseDecimal(text: string): number | null {
  const s = text.trim().replace(',', '.');
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Feet and inches → whole cm (ruling I1: 5′10″ is 178 cm, so imperial input
 * matches the metric targets), or null when not a whole, in-range height.
 */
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

/** cm → whole feet and inches (inches rounded; 12″ rolls over). */
export function cmToFtIn(cm: number): { ft: number; inches: number } {
  let total = Math.round(cm / CM_PER_IN);
  const ft = Math.floor(total / 12);
  total -= ft * 12;
  return { ft, inches: total };
}

/** A weight text in `units` → kg as stored (lb converts at 3 dp), or null when out of range. */
export function weightTextToKg(text: string, units: Units): number | null {
  const n = parseDecimal(text);
  if (n == null) return null;
  const kg = units === 'imperial' ? lbToKg(n) : Math.round(n * 1000) / 1000;
  return kg > WEIGHT_KG.min && kg < WEIGHT_KG.max ? kg : null;
}

/** kg → the text shown in `units` (one decimal, trailing .0 dropped). */
export function kgToWeightText(kg: number, units: Units): string {
  const v = round1(units === 'imperial' ? kgToLb(kg) : kg);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** Drop an error once its field changes. */
const without = (errors: SetupDraft['fieldErrors'], ...fields: SetupField[]) => {
  const next = { ...errors };
  for (const f of fields) delete next[f];
  delete next.form;
  return next;
};

export const useSetupDraft = create<SetupDraftState>()((set) => ({
  ...initial,
  setUnits: (units) =>
    set((s) => {
      if (s.units === units) return {};
      // Re-express what's already valid in the new units; keep invalid text as typed.
      const next: Partial<SetupDraft> = { units };
      if (s.heightCm != null) {
        const { ft, inches } = cmToFtIn(s.heightCm);
        next.heightFt = String(ft);
        next.heightIn = String(inches);
        next.heightCmText = String(Math.round(s.heightCm));
        // Re-derive from the text the person now sees, so what's saved matches it.
        next.heightCm = units === 'imperial' ? imperialToCm(next.heightFt, next.heightIn) : metricToCm(next.heightCmText);
      }
      if (s.startWeightKg != null) {
        next.startWeightText = kgToWeightText(s.startWeightKg, units);
        next.startWeightKg = weightTextToKg(next.startWeightText, units);
      }
      if (s.goalWeightKg != null) {
        next.goalWeightText = kgToWeightText(s.goalWeightKg, units);
        next.goalWeightKg = weightTextToKg(next.goalWeightText, units);
      }
      return next;
    }),
  setHeightImperial: (heightFt, heightIn) =>
    set((s) => ({
      heightFt,
      heightIn,
      heightCm: imperialToCm(heightFt, heightIn),
      fieldErrors: without(s.fieldErrors, 'heightCm'),
    })),
  setHeightMetric: (heightCmText) =>
    set((s) => ({ heightCmText, heightCm: metricToCm(heightCmText), fieldErrors: without(s.fieldErrors, 'heightCm') })),
  setBirthDate: (birthDate) => set((s) => ({ birthDate, fieldErrors: without(s.fieldErrors, 'birthDate') })),
  setFormulaBasis: (formulaBasis) =>
    set((s) => ({ formulaBasis, fieldErrors: without(s.fieldErrors, 'formulaBasis') })),
  setActivityLevel: (activityLevel) =>
    set((s) => ({ activityLevel, fieldErrors: without(s.fieldErrors, 'activityLevel') })),
  setStartWeight: (startWeightText) =>
    set((s) => ({
      startWeightText,
      startWeightKg: weightTextToKg(startWeightText, s.units),
      fieldErrors: without(s.fieldErrors, 'startWeightKg'),
    })),
  setGoalWeight: (goalWeightText) =>
    set((s) => ({
      goalWeightText,
      goalWeightKg: weightTextToKg(goalWeightText, s.units),
      fieldErrors: without(s.fieldErrors, 'goalWeightKg'),
    })),
  setGoal: (goal) => set((s) => ({ goal, fieldErrors: without(s.fieldErrors, 'goalWeightKg') })),
  setFieldErrors: (fieldErrors) => set({ fieldErrors }),
  reset: () => set(initial),
}));

/** Step 1 is complete: height, birth date, formula basis and usual day are all set and valid. */
export function aboutYouComplete(d: SetupDraft): boolean {
  return d.heightCm != null && d.birthDate != null && d.formulaBasis != null && d.activityLevel != null;
}

/** Step 1's answers in screen order. */
export const ABOUT_YOU_FIELDS = ['height', 'birthDate', 'formulaBasis', 'activityLevel'] as const;
export type AboutYouField = (typeof ABOUT_YOU_FIELDS)[number];

/** What step 1 still needs, in screen order (empty when {@link aboutYouComplete}). */
export function aboutYouMissing(d: SetupDraft): AboutYouField[] {
  const set: Record<AboutYouField, boolean> = {
    height: d.heightCm != null,
    birthDate: d.birthDate != null,
    formulaBasis: d.formulaBasis != null,
    activityLevel: d.activityLevel != null,
  };
  return ABOUT_YOU_FIELDS.filter((f) => !set[f]);
}

/**
 * Where to scroll step 1 to show the first missing answer: its block's offset plus the field's
 * offset in it, with a little room above. Null when nothing is missing.
 */
export function missingScrollY(missing: readonly AboutYouField[], blockY: number, fieldY: Readonly<Record<AboutYouField, number>>, room = 16): number | null {
  const first = missing[0];
  return first ? Math.max(0, blockY + fieldY[first] - room) : null;
}

/** Step 2's weights are set and valid. */
export function weightsComplete(d: SetupDraft): boolean {
  return d.startWeightKg != null && (d.goal === 'maintain' || d.goalWeightKg != null);
}

/** The goal weight setup saves: the typed one, or the start weight when keeping steady (maintenance.md §1). */
export const setupGoalWeightKg = (d: SetupDraft): number | null => (d.goal === 'maintain' ? d.startWeightKg : d.goalWeightKg);
