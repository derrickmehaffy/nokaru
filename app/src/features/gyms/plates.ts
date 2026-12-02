/**
 * Editing a gym's plates (plates spec §5 "Gym equipment editor"; contract gym.md "Plates"). Pure
 * helpers over the shared `GymPlates`, used by the equipment editor and by updateGym.
 *
 *  - A plate-loadable family the gym has gets a "Plate-loaded" switch; on, it's an entry in
 *    `machines` with its empty (sled) weight, 0–500 in 0.5 steps of the plates' unit (0 = unknown).
 *  - "Plates you have": the sizes on hand, at most 12, each once, sorted high → low on write.
 *  - Turning off every machine and every size clears it: the gym's `plates` is written as null.
 *  - A family no longer in the equipment loses its entry (the server's rule, applied locally too).
 *
 * The editor works on a `GymPlates | null` draft; `platesToSave` turns it into what's written.
 */
import { GymPlates, PLATE_FAMILIES, sortedPlates, type PlateFamily, type WeightUnit } from '@nokaru/shared';

import { DEFAULT_PLATES } from '@/features/gym/plates';
import type { EquipmentProfileValue } from './schema';

export { DEFAULT_PLATES, PLATE_FAMILIES };
export type { GymPlates, PlateFamily };

/** At most this many sizes (the contract's cap). */
export const MAX_PLATE_SIZES = 12;
/** The empty (sled) weight's bounds and step, in the plates' unit. */
export const SLED_MIN = 0;
export const SLED_MAX = 500;
export const SLED_STEP = 0.5;

/**
 * The sizes the checklist offers in each unit, high → low: the defaults (pre-ticked) plus the
 * other common sizes. Sizes a stored row already has are offered too (platesOffered).
 */
export const PLATE_CHOICES: Readonly<Record<WeightUnit, readonly number[]>> = {
  lb: [100, 55, 45, 35, 25, 15, 10, 5, 2.5, 1.25],
  kg: [50, 25, 20, 15, 10, 5, 2.5, 2, 1.25, 1, 0.5],
};

export const isPlateFamily = (f: string): f is PlateFamily => (PLATE_FAMILIES as readonly string[]).includes(f);

/** The profile's weight unit: imperial → lb, metric → kg. */
export const unitOfProfile = (units: 'imperial' | 'metric' | null | undefined): WeightUnit => (units === 'metric' ? 'kg' : 'lb');

/** A gym's first plates: the default sizes in `unit`, no machines yet. */
export function newPlates(unit: WeightUnit): GymPlates {
  return { unit, available: [...DEFAULT_PLATES[unit]], machines: {} };
}

/** The sled weight snapped to the 0.5 grid and clamped to 0–500; anything unreadable is 0. */
export function snapBase(base: number): number {
  if (!Number.isFinite(base)) return SLED_MIN;
  const snapped = Math.round(base / SLED_STEP) * SLED_STEP;
  return Math.min(SLED_MAX, Math.max(SLED_MIN, snapped));
}

/** "Plate-loaded" on or off for one family. On from nothing starts the plates at the defaults. */
export function setMachine(plates: GymPlates | null, family: PlateFamily, on: boolean, unit: WeightUnit): GymPlates | null {
  if (on) {
    const p = plates ?? newPlates(unit);
    if (p.machines[family]) return p;
    return { ...p, machines: { ...p.machines, [family]: { base: 0 } } };
  }
  if (!plates || !plates.machines[family]) return plates;
  const machines = { ...plates.machines };
  delete machines[family];
  return { ...plates, machines };
}

/** One machine's empty weight, snapped and clamped. A machine that isn't on is left as is. */
export function setBase(plates: GymPlates | null, family: PlateFamily, base: number): GymPlates | null {
  if (!plates || !plates.machines[family]) return plates;
  return { ...plates, machines: { ...plates.machines, [family]: { base: snapBase(base) } } };
}

/** Whether another size can be ticked. */
export const canAddSize = (plates: GymPlates | null): boolean => (plates?.available.length ?? 0) < MAX_PLATE_SIZES;

/** Ticks or unticks one size. Never a duplicate, never past 12 (a 13th is refused: unchanged). */
export function toggleSize(plates: GymPlates | null, size: number, unit: WeightUnit): GymPlates | null {
  const p = plates ?? { unit, available: [], machines: {} };
  if (p.available.includes(size)) return { ...p, available: p.available.filter((s) => s !== size) };
  if (!canAddSize(p)) return plates;
  return { ...p, available: sortedPlates([...p.available, size]) };
}

const LB_PER_KG = 2.2046226218;

/**
 * The plates' unit. The sizes start over at the new unit's defaults (a 45 lb plate isn't a kg
 * size); each sled weight is converted and snapped, so a 90 lb sled reads 41 kg, not 90 kg.
 */
export function setPlateUnit(plates: GymPlates | null, unit: WeightUnit): GymPlates {
  if (!plates) return newPlates(unit);
  if (plates.unit === unit) return plates;
  const factor = unit === 'kg' ? 1 / LB_PER_KG : LB_PER_KG;
  const machines: GymPlates['machines'] = {};
  for (const [f, m] of Object.entries(plates.machines) as [PlateFamily, { base: number }][]) {
    machines[f] = { base: snapBase(m.base * factor) };
  }
  return { unit, available: [...DEFAULT_PLATES[unit]], machines };
}

/** The sizes the checklist shows: the unit's choices plus any size the row already has, high → low. */
export function platesOffered(plates: GymPlates | null, unit: WeightUnit): number[] {
  const have = plates && plates.unit === unit ? plates.available : [];
  return sortedPlates([...new Set([...PLATE_CHOICES[unit], ...have])]);
}

/**
 * What's written for this draft and equipment: entries for families the gym no longer has are
 * dropped, sizes sorted high → low, and null when no machine and no size is left. Checked with the
 * shared schema (a value it refuses is never written: null instead would erase, so it throws).
 */
export function platesToSave(plates: GymPlates | null, equipment: EquipmentProfileValue): GymPlates | null {
  if (!plates) return null;
  const has = equipment as Record<string, unknown>;
  const machines: GymPlates['machines'] = {};
  for (const [f, m] of Object.entries(plates.machines) as [PlateFamily, { base: number }][]) {
    if (isPlateFamily(f) && has[f] !== undefined) machines[f] = { base: snapBase(m.base) };
  }
  const available = sortedPlates([...new Set(plates.available)]);
  if (Object.keys(machines).length === 0 && available.length === 0) return null;
  return GymPlates.parse({ unit: plates.unit, available, machines });
}

/** Same plates (key order and size order aside). */
export function samePlates(a: GymPlates | null | undefined, b: GymPlates | null | undefined): boolean {
  if (!a || !b) return (a ?? null) === (b ?? null);
  if (a.unit !== b.unit) return false;
  const sa = sortedPlates(a.available);
  const sb = sortedPlates(b.available);
  if (sa.length !== sb.length || sa.some((s, i) => s !== sb[i])) return false;
  const fams = new Set([...Object.keys(a.machines), ...Object.keys(b.machines)]) as Set<PlateFamily>;
  for (const f of fams) if (a.machines[f]?.base !== b.machines[f]?.base) return false;
  return true;
}
