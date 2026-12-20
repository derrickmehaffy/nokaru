/**
 * The equipment profile as the editor changes it (brief §2.1, §2.2, §6.5; decision D10).
 * Pure functions over `EquipmentProfileValue`; every one returns a new object and leaves
 * its input (and the shared PRESETS) untouched.
 *
 *  - Families this app doesn't know (a newer server's) are kept through every edit and
 *    shown as "Other equipment" (§6.5). Never strip unknown keys.
 *  - Unticking everything is `{}`: bodyweight. The profile is never invalid.
 *  - "Not sure" keeps the starting preset's value; with none, the D10 fallback.
 */
import { EQUIPMENT_DATA, EQUIPMENT_FAMILIES, PRESET_IDS, PRESETS, type EquipmentFamily, type PresetId } from '@nokaru/shared';

import type { EquipmentProfileValue } from './schema';
import { isPresetEquipment } from './summary';

/** The checklist's three groups (brief §2.2), in display order. */
export const EQUIP_GROUPS: { machines: EquipmentFamily[]; free: EquipmentFamily[]; cardio: EquipmentFamily[] } = {
  // The plan's machines first, then the lift library's (Research's lift-library.md §2, 1.9)
  machines: [
    'leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'leg-curl', 'shoulder-press', 'assisted-pullup',
    'smith', 'hack-squat', 'leg-extension', 'calf-raise', 'hip-abductor', 'hip-adductor', 'pec-deck',
    // The plan tree's (plan-tree.md, #902)
    'incline-chest-press', 'chest-supported-row', 'hip-thrust',
  ],
  free: [
    'cable', 'dumbbells', 'bench', 'bands',
    'barbell', 'rack', 'ez-bar', 'kettlebells', 'pullup-bar', 'dip-station', 'back-extension', 'preacher-curl',
    // The plan tree's (plan-tree.md, #902)
    'trap-bar', 'landmine', 'ab-wheel',
  ],
  cardio: ['bike', 'elliptical', 'treadmill'],
};

/** EQUIPMENT_FAMILIES in words: one naming source (equipmentNames.ts). */
export { FAMILY_LABELS } from './equipmentNames';

/** The families with an attribute row (brief §2.2). */
export type AttrFamily = 'leg-curl' | 'dumbbells' | 'bench' | 'treadmill' | 'rack' | 'kettlebells' | 'calf-raise';
export const ATTR_FAMILIES: readonly AttrFamily[] = ['leg-curl', 'dumbbells', 'bench', 'treadmill', 'rack', 'kettlebells', 'calf-raise'];

/** D10: "Not sure" with no preset value to keep. */
export const NOT_SURE_FALLBACK = {
  'leg-curl': { variants: ['seated', 'lying'] },
  dumbbells: { maxLb: 50 },
  bench: { adjustable: false },
  treadmill: { maxInclinePct: 12 },
  // Not sure about safeties: left unset, shown as "Not sure". Every safeties gate reads only
  // `safeties: true`, so the back squat and bench press still ask the rack question first
  rack: {},
  kettlebells: { maxLb: 35 },
  'calf-raise': { variants: ['standing', 'seated'] },
} as const satisfies Record<AttrFamily, Record<string, unknown>>;

export const DUMBBELLS_MIN_LB = 5;
export const DUMBBELLS_MAX_LB = 200;
export const DUMBBELLS_STEP_LB = 5;
export const INCLINE_MIN_PCT = 0;
export const INCLINE_MAX_PCT = 30;

const KG_PER_LB = 0.45359237;
const KNOWN = new Set<string>(EQUIPMENT_FAMILIES);

type Loose = Record<string, unknown>;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** A preset's own attributes for a family, or undefined when the preset lacks it. */
function presetAttrs(from: PresetId | null, f: string): Loose | undefined {
  if (!from) return undefined;
  const v = (PRESETS[from] as Loose | undefined)?.[f];
  return v === undefined ? undefined : clone(v as Loose);
}

/** Choosing a preset card: the preset's profile (a copy), and the preset it came from. */
export function applyPreset(id: PresetId): { preset: PresetId; equipment: EquipmentProfileValue } {
  return { preset: id, equipment: clone(PRESETS[id]) };
}

/**
 * Ticks or unticks a family. Ticking one that isn't there takes the preset's attributes,
 * else the D10 fallback for the attribute families, else `{}`. Ticking one already there
 * keeps its values.
 */
export function toggleFamily(eq: EquipmentProfileValue, f: EquipmentFamily, on: boolean, from: PresetId | null): EquipmentProfileValue {
  if (!on) return removeFamily(eq, f);
  const cur = eq as Loose;
  if (cur[f] !== undefined) return clone(eq);
  const fallback = (NOT_SURE_FALLBACK as Record<string, Loose>)[f];
  const attrs = presetAttrs(from, f) ?? (fallback ? clone(fallback) : {});
  return { ...clone(eq), [f]: attrs } as EquipmentProfileValue;
}

/** Removes a family (known or not). */
export function removeFamily(eq: EquipmentProfileValue, f: EquipmentFamily): EquipmentProfileValue {
  const next = clone(eq) as Loose;
  delete next[f];
  return next as EquipmentProfileValue;
}

/** "Not sure" for one family: the preset's value for that attribute, else D10's. */
function notSureAttrs(f: AttrFamily, from: PresetId | null): Loose {
  const key = Object.keys(NOT_SURE_FALLBACK[f])[0];
  if (key === undefined) return {};
  const preset = presetAttrs(from, f);
  if (preset && preset[key] !== undefined) return { [key]: preset[key] };
  return clone(NOT_SURE_FALLBACK[f]) as Loose;
}

/**
 * Sets one family's attribute (ticking it if needed):
 *  - leg curl: 'seated' | 'lying' | 'both';
 *  - dumbbells: the heaviest pair in lb, rounded to 5 and clamped to 5–200;
 *  - bench: adjusts to upright (boolean);
 *  - treadmill: the highest incline in %, a whole number clamped to 0–30;
 *  - rack: safeties that catch the bar (boolean; 'notSure' leaves it unset);
 *  - kettlebells: the heaviest in lb, as dumbbells (rounded to 5, 5–200);
 *  - calf raise: 'standing' | 'seated' | 'both';
 *  - 'notSure' (any family): the starting preset's value, else the D10 fallback.
 * A value it can't read leaves the profile as it is.
 */
export function setAttr(eq: EquipmentProfileValue, f: AttrFamily, value: unknown, from: PresetId | null): EquipmentProfileValue {
  let attrs: Loose | null = null;
  if (value === 'notSure') attrs = notSureAttrs(f, from);
  else if (f === 'leg-curl') {
    if (value === 'seated' || value === 'lying') attrs = { variants: [value] };
    else if (value === 'both') attrs = { variants: ['seated', 'lying'] };
  } else if (f === 'dumbbells') {
    if (typeof value === 'number' && Number.isFinite(value)) attrs = { maxLb: roundLb(value) };
  } else if (f === 'bench') {
    if (typeof value === 'boolean') attrs = { adjustable: value };
  } else if (f === 'rack') {
    if (typeof value === 'boolean') attrs = { safeties: value };
  } else if (f === 'kettlebells') {
    if (typeof value === 'number' && Number.isFinite(value)) attrs = { maxLb: roundLb(value) };
  } else if (f === 'calf-raise') {
    if (value === 'standing' || value === 'seated') attrs = { variants: [value] };
    else if (value === 'both') attrs = { variants: ['standing', 'seated'] };
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    attrs = { maxInclinePct: clamp(Math.round(value), INCLINE_MIN_PCT, INCLINE_MAX_PCT) };
  }
  if (!attrs) return clone(eq);
  return { ...clone(eq), [f]: attrs } as EquipmentProfileValue;
}

/** The preset whose profile this is exactly (key order aside), else null. */
export function matchingPreset(eq: EquipmentProfileValue): PresetId | null {
  return PRESET_IDS.find((id) => isPresetEquipment(id, eq)) ?? null;
}

/** Families in the profile this app doesn't know, in their stored order. */
export function unknownFamilies(eq: Record<string, unknown>): string[] {
  return Object.keys(eq).filter((k) => !KNOWN.has(k));
}

const roundLb = (lb: number) => clamp(Math.round(lb / DUMBBELLS_STEP_LB) * DUMBBELLS_STEP_LB, DUMBBELLS_MIN_LB, DUMBBELLS_MAX_LB);

/** The heaviest pair in the user's units: lb as stored, or kg rounded to 2 kg (§6.5). */
export function dumbbellsForDisplay(maxLb: number, units: 'imperial' | 'metric'): { value: number; unit: 'lb' | 'kg' } {
  if (units === 'imperial') return { value: maxLb, unit: 'lb' };
  return { value: Math.round((maxLb * KG_PER_LB) / 2) * 2, unit: 'kg' };
}

/** What a shown value stores: lb, rounded to 5 and clamped to 5–200. */
export function dumbbellsFromDisplay(value: number, units: 'imperial' | 'metric'): number {
  return roundLb(units === 'imperial' ? value : value / KG_PER_LB);
}

const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, readonly (readonly [string, unknown])[]>;

/** The families an exercise needs (none: the floor will do; unknown id: none). */
export function familiesNeededBy(exerciseId: string): EquipmentFamily[] {
  return (REQUIREMENTS[exerciseId] ?? []).map(([family]) => family as EquipmentFamily);
}
