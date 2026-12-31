/**
 * What a lift's weight number means (1.9.1, owner decision 2026-12-16), said under the weight:
 * - two-dumbbell lifts: ONE dumbbell ("per dumbbell"); one-dumbbell lifts: that dumbbell ("dumbbell").
 *   The lists are shared with the server's one-time halving (`@nokaru/shared` weightBasis).
 * - barbell, EZ bar, Smith machine: the total with the bar ("with the bar").
 * - a plate-loaded machine (the gym lists it under plates): the plates, not the sled ("plates only,
 *   not the sled"); one with a known sled keeps the plate helper's sled math ("with the sled").
 * - any other machine or cable: the pin ("stack").
 * Bodyweight, band and assisted lifts, kettlebells and the machines that may be either (hack squat,
 * calf raise, back extension) say nothing: no meaning is guessed.
 */
import { dumbbellBasis, exerciseLoad, PLATE_FAMILIES, type GymPlates, type PlateFamily, type WeightUnit } from '@nokaru/shared';

import { familiesNeededBy } from '@/features/gyms/equipment';
import { copy, fmt } from './copy';

export type WeightBasis = 'per_dumbbell' | 'dumbbell' | 'with_bar' | 'plates_only' | 'with_sled' | 'stack';

const BAR_FAMILIES: readonly string[] = ['barbell', 'ez-bar', 'smith', 'trap-bar'];
/**
 * A landmine lift's weight is the plates loaded only (gym.md `weight`, #902): the anchor carries
 * part of the bar. It needs a barbell too, so it's checked before the bar families, and it has no
 * empty-bar floor.
 */
const PLATES_LOADED_FAMILIES: readonly string[] = ['landmine'];
/** Machines whose weight is a pin in a stack, unless the gym lists them as plate-loaded. */
const STACK_FAMILIES: readonly string[] = [
  ...PLATE_FAMILIES,
  'cable',
  'leg-extension',
  'hip-abductor',
  'hip-adductor',
  'pec-deck',
  'preacher-curl',
  // The plan tree's machines (#902): the pin, unless the gym lists them as plate-loaded
  'incline-chest-press',
  'chest-supported-row',
  'hip-thrust',
];
/**
 * The empty Olympic bar (QA 2 on 1.9.1): a barbell lift's total "with the bar" never goes below
 * it, and a barbell lift with no history starts at it. EZ and Smith bars vary by gym: no floor.
 */
export const EMPTY_BAR: Readonly<Record<WeightUnit, number>> = { lb: 45, kg: 20 };

/** The lowest total a lift's weight can be in `unit`: the empty bar for a barbell lift, else 0. */
export function emptyBarWeight(id: string | null | undefined, unit: WeightUnit): number {
  if (!id) return 0;
  const fams = familiesNeededBy(id) as readonly string[];
  return fams.includes('barbell') && !fams.some((f) => PLATES_LOADED_FAMILIES.includes(f)) ? EMPTY_BAR[unit] : 0;
}

const isPlateFamily = (f: string): f is PlateFamily => (PLATE_FAMILIES as readonly string[]).includes(f);

/**
 * A gym's known sled weights, as a session copies them at Start (#1164): each plate-loaded machine's
 * empty sled or carriage weight above 0, in the plates' unit. Undefined: no plates, or none known.
 */
export interface Sleds {
  unit: WeightUnit;
  base: Partial<Record<PlateFamily, number>>;
}

export function sledsOf(plates: GymPlates | null | undefined): Sleds | undefined {
  if (!plates) return undefined;
  const base: Partial<Record<PlateFamily, number>> = {};
  for (const f of PLATE_FAMILIES) {
    const b = plates.machines[f]?.base ?? 0;
    if (b > 0) base[f] = b;
  }
  return Object.keys(base).length > 0 ? { unit: plates.unit, base } : undefined;
}

/**
 * The sled a plate-loaded lift's logged weight includes (gym.md weight basis "with the sled"), in
 * `unit`: its machine's known sled when it's in the same unit, else 0 (an unknown or other-unit sled
 * floors nothing; a converted number would only guess).
 */
export function sledWeight(id: string | null | undefined, sleds: Sleds | undefined, unit: WeightUnit): number {
  if (!id || !sleds || sleds.unit !== unit) return 0;
  const fam = (familiesNeededBy(id) as readonly string[]).find(isPlateFamily);
  return fam ? (sleds.base[fam] ?? 0) : 0;
}

/**
 * The meaning of `exerciseId`'s weight at a gym with `plates` (null: none listed), or null to say
 * nothing. `plates` undefined: no gym (Settings › Added lifts), so a machine says nothing either,
 * since stack or plates depends on the gym.
 */
export function weightBasisOf(exerciseId: string, plates: GymPlates | null | undefined): WeightBasis | null {
  if (exerciseLoad(exerciseId) !== 'external') return null;
  const db = dumbbellBasis(exerciseId);
  if (db) return db === 'per_dumbbell' ? 'per_dumbbell' : 'dumbbell';
  const fams = familiesNeededBy(exerciseId) as readonly string[];
  if (fams.some((f) => PLATES_LOADED_FAMILIES.includes(f))) return 'plates_only';
  if (fams.some((f) => BAR_FAMILIES.includes(f))) return 'with_bar';
  if (plates === undefined) return null;
  const plate = fams.find(isPlateFamily);
  const machine = plate ? plates?.machines[plate] : undefined;
  if (machine) return machine.base > 0 ? 'with_sled' : 'plates_only';
  if (fams.some((f) => STACK_FAMILIES.includes(f))) return 'stack';
  return null;
}

/** The words under the weight ("per dumbbell"), or null. */
export const weightBasisText = (b: WeightBasis | null): string | null => (b ? copy[`weight.basis.${b}`] : null);

/**
 * The words under a lift's weight, as weightBasisText, but a barbell lift's names its empty bar
 * ("incl. 45 lb bar", owner feedback 2026-12-30: a total typed as plates only came out a bar low).
 * EZ and Smith bars vary by gym, so they keep "with the bar".
 */
export function liftBasisText(exerciseId: string, plates: GymPlates | null | undefined, unit: WeightUnit, short = false): string | null {
  const b = weightBasisOf(exerciseId, plates);
  const bar = b === 'with_bar' ? emptyBarWeight(exerciseId, unit) : 0;
  if (bar > 0) return fmt('weight.basis.with_bar.n', { bar: `${bar} ${unit}` });
  return short ? weightBasisCardText(b) : weightBasisText(b);
}

/** The words on the lift card: as weightBasisText, but a plate-loaded lift's is short ("plates only"). */
export const weightBasisCardText = (b: WeightBasis | null): string | null =>
  b === 'plates_only' ? copy['weight.basis.plates_only.short'] : weightBasisText(b);
