/**
 * A gym's equipment and what it lets you do (phase 2, D2): the profile schema a `gym` stores, the
 * presets, and equipment-aware exercise and cardio selection. The rules are
 * docs/research/library/18-gym-equipment.md; every vector in gym-equipment.json is a test.
 */
import { z } from 'zod';

import { EQUIPMENT_DATA } from './equipment-data';

export const EQUIPMENT_FAMILIES = Object.keys(EQUIPMENT_DATA.families) as Array<keyof typeof EQUIPMENT_DATA.families>;
export type EquipmentFamily = (typeof EQUIPMENT_FAMILIES)[number];

const Plain = z.object({}).strict();

/**
 * What a gym has: one key per family it has (absent: it doesn't), with that family's attributes.
 * The floor and a sturdy surface are always there. Unknown families or attributes are refused.
 */
export const EquipmentProfile = z
  .object({
    'leg-press': Plain,
    'chest-press': Plain,
    'seated-row': Plain,
    'lat-pulldown': Plain,
    'leg-curl': z
      .object({
        variants: z
          .array(z.enum(['seated', 'lying']))
          .min(1)
          .max(2)
          .refine((v) => new Set(v).size === v.length, 'Repeated variant'),
      })
      .strict(),
    'shoulder-press': Plain,
    'assisted-pullup': Plain,
    cable: Plain,
    dumbbells: z.object({ maxLb: z.number().min(5).max(200).optional() }).strict(),
    bench: z.object({ adjustable: z.boolean().optional() }).strict(),
    bike: Plain,
    elliptical: Plain,
    treadmill: z.object({ maxInclinePct: z.number().min(0).max(30).optional() }).strict(),
    bands: Plain,
    // 1.9, the lift library (docs/contracts/gym.md "Equipment families")
    barbell: Plain,
    rack: z.object({ safeties: z.boolean().optional() }).strict(),
    smith: Plain,
    'ez-bar': Plain,
    kettlebells: z.object({ maxLb: z.number().min(5).max(200).optional() }).strict(),
    'pullup-bar': Plain,
    'dip-station': Plain,
    'hack-squat': Plain,
    'leg-extension': Plain,
    'calf-raise': z
      .object({
        variants: z
          .array(z.enum(['standing', 'seated']))
          .min(1)
          .max(2)
          .refine((v) => new Set(v).size === v.length, 'Repeated variant'),
      })
      .strict(),
    'hip-abductor': Plain,
    'hip-adductor': Plain,
    'back-extension': Plain,
    'pec-deck': Plain,
    'preacher-curl': Plain,
    // 1.9.x, the lift library additions for the plan tree (gym.md "Equipment families")
    'trap-bar': Plain,
    landmine: Plain,
    'incline-chest-press': Plain,
    'chest-supported-row': Plain,
    'hip-thrust': Plain,
    'ab-wheel': Plain,
  })
  .partial()
  .strict();
export type EquipmentProfileValue = z.infer<typeof EquipmentProfile>;

export type PresetId = keyof typeof EQUIPMENT_DATA.presets;
export const PRESET_IDS = Object.keys(EQUIPMENT_DATA.presets) as PresetId[];
export const PRESETS = EQUIPMENT_DATA.presets as unknown as Record<PresetId, EquipmentProfileValue>;

export const SLOTS = Object.keys(EQUIPMENT_DATA.slotCandidates) as Array<keyof typeof EQUIPMENT_DATA.slotCandidates>;
const CANDIDATES = EQUIPMENT_DATA.slotCandidates as Record<string, readonly string[]>;
const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, ReadonlyArray<readonly [string, Record<string, unknown>]>>;

/** Whether the gym has one requirement: the family, with the attribute asked for. */
export const hasFamily = (equipment: EquipmentProfileValue, family: string, need: Record<string, unknown>): boolean => {
  const attrs = (equipment as Record<string, Record<string, unknown> | undefined>)[family];
  if (!attrs) return false;
  if (need.variant !== undefined && !((attrs.variants as string[] | undefined) ?? []).includes(need.variant as string)) return false;
  if (need.adjustable === true && attrs.adjustable !== true) return false;
  if (need.safeties === true && attrs.safeties !== true) return false;
  return true;
};

/**
 * Whether the gym can do this exercise (an exercise with no requirements needs only the floor). An id
 * naming an `Object.prototype` member (`constructor`, `toString`) is an unknown exercise: false, not a throw.
 */
export function canDo(equipment: EquipmentProfileValue, exerciseId: string): boolean {
  const needs = Object.hasOwn(REQUIREMENTS, exerciseId) ? REQUIREMENTS[exerciseId] : undefined;
  if (!needs) return false;
  return needs.every(([family, need]) => hasFamily(equipment, family, need));
}

export type Selection =
  | { exercise: string; status: 'main' | 'swap' | 'lastUsed' }
  | { exercise: null; status: 'skip' | 'allBusy'; copyKey: 'lift.swap.none' };

/**
 * The exercise for one slot: the candidates (main, then swaps, in library order) the gym can do,
 * minus the ones busy right now; last time's choice when still possible (A5); else the first.
 * Nothing possible: `skip` (the gym can't do this slot) or `allBusy`. Last time's choice is
 * reported as `main` when it is the slot's main exercise.
 */
export function selectExercise({
  equipment,
  slot,
  busy = [],
  lastUsed,
}: {
  equipment: EquipmentProfileValue;
  slot: string;
  busy?: readonly string[];
  lastUsed?: string | null;
}): Selection {
  const candidates = CANDIDATES[slot];
  if (!candidates) throw new RangeError(`Unknown slot: ${slot}`);
  const possible = candidates.filter((id) => canDo(equipment, id));
  if (possible.length === 0) return { exercise: null, status: 'skip', copyKey: 'lift.swap.none' };
  const free = possible.filter((id) => !busy.includes(id));
  if (free.length === 0) return { exercise: null, status: 'allBusy', copyKey: 'lift.swap.none' };

  const main = candidates[0];
  if (lastUsed && free.includes(lastUsed)) return { exercise: lastUsed, status: lastUsed === main ? 'main' : 'lastUsed' };
  const pick = free[0];
  return { exercise: pick, status: pick === main ? 'main' : 'swap' };
}

/** The highest incline for the plan's incline walk on this gym's treadmill, or null with none. */
export function inclineCap(equipment: EquipmentProfileValue): number | null {
  if (!equipment.treadmill) return null;
  return Math.min(8, equipment.treadmill.maxInclinePct ?? 8);
}

export type CardioKind = keyof typeof EQUIPMENT_DATA.cardioPreference;
export type CardioSelection =
  | { equipment: string }
  | { equipment: 'treadmill'; maxInclinePct: number }
  | { equipment: null; status: 'unavailable' };

/**
 * The machine for a cardio block: the first in the preference order the gym has. A brisk walk or
 * marching in place is always possible for the warm-up and finisher; the incline walk needs a
 * treadmill, capped at min(8%, its max).
 */
export function selectCardio({ equipment, kind }: { equipment: EquipmentProfileValue; kind: CardioKind }): CardioSelection {
  if (kind === 'incline-walk') {
    const cap = inclineCap(equipment);
    return cap === null ? { equipment: null, status: 'unavailable' } : { equipment: 'treadmill', maxInclinePct: cap };
  }
  const order = EQUIPMENT_DATA.cardioPreference[kind] as readonly string[];
  const pick = order.find((id) => id === 'brisk-walk-or-march' || (equipment as Record<string, unknown>)[id] !== undefined);
  return pick ? { equipment: pick } : { equipment: null, status: 'unavailable' };
}
