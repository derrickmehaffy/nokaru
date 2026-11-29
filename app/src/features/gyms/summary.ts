/**
 * The one-line equipment summary of a gym (brief §1.2, §2.1): the preset's label, or
 * "Custom (from {preset})" once the equipment differs from the preset. Derived, never
 * stored (brief §7).
 */
import { PRESETS, type PresetId } from '@nokaru/shared';

import { gfmt, gymsCopy } from './copy';
import type { EquipmentProfileValue, GymRow } from './schema';

/** Brief §2.1, verbatim. */
export const PRESET_LABELS: Record<PresetId, string> = {
  'big-box': 'Big-box gym',
  hotel: 'Hotel gym',
  'home-dumbbells': 'Home: dumbbells',
  bodyweight: 'Bodyweight only',
  'bodyweight-bands': 'Bodyweight + bands',
};

/** Brief §2.1, verbatim: what each preset has (the preset cards' second line). */
export const PRESET_DESCRIPTIONS: Record<PresetId, string> = {
  'big-box': 'Machines, cables, dumbbells, cardio',
  hotel: 'Dumbbells, a flat bench, a bike or treadmill',
  'home-dumbbells': 'Dumbbells and an adjustable bench',
  bodyweight: 'Floor and a sturdy chair or wall',
  'bodyweight-bands': 'Resistance bands with a door anchor',
};

/** JSON with sorted keys, so two profiles compare by value and not by key order. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Two values compare equal by content, whatever their key order. */
export function canonicalEqual(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

/** True when `equipment` is exactly the preset's profile. */
export function isPresetEquipment(preset: PresetId, equipment: EquipmentProfileValue): boolean {
  return canonical(equipment) === canonical(PRESETS[preset]);
}

export function presetSummary(g: Pick<GymRow, 'preset' | 'equipment'>): string {
  if (!g.preset || !(g.preset in PRESET_LABELS)) return gymsCopy['gyms.summary.customNoPreset'];
  const label = PRESET_LABELS[g.preset];
  return isPresetEquipment(g.preset, g.equipment) ? label : gfmt('gyms.summary.custom', { preset: label });
}
