/**
 * What a gym's equipment means for the plan (brief §1.4 "What you'll do here", §2.1 plan
 * lines). Everything here is derived from the shared rules (`selectExercise`,
 * `selectCardio`), so the preset cards' plan lines and the preview can't drift from what
 * a session will actually pick. Derived, never stored (brief §7).
 */
import { EQUIPMENT_DATA, SLOTS, selectCardio, selectExercise, type CardioSelection, type Selection } from '@nokaru/shared';

import type { SlotId } from '@/features/gym/library';
import { gfmt, gymsCopy } from './copy';
import type { EquipmentProfileValue } from './schema';

export interface PlanPreview {
  slots: { slot: SlotId; selection: Selection }[];
  /** Slots whose pick is the slot's usual machine. */
  onMachine: number;
  /** Slots with any possible exercise (the rest are skipped at this gym). */
  possible: number;
  warmup: CardioSelection;
  finisher: CardioSelection;
  inclineWalk: CardioSelection;
}

/** The six slots, resolved for a gym with no history and nothing busy, plus its cardio. */
export function previewFor(equipment: EquipmentProfileValue): PlanPreview {
  const slots = SLOTS.map((slot) => ({ slot: slot as SlotId, selection: selectExercise({ equipment, slot }) }));
  return {
    slots,
    onMachine: slots.filter((s) => s.selection.status === 'main').length,
    possible: slots.filter((s) => s.selection.exercise !== null).length,
    warmup: selectCardio({ equipment, kind: 'warmup' }),
    finisher: selectCardio({ equipment, kind: 'finisher' }),
    inclineWalk: selectCardio({ equipment, kind: 'incline-walk' }),
  };
}

const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, readonly (readonly [string, unknown])[]>;
const familiesOf = (exerciseId: string) => (REQUIREMENTS[exerciseId] ?? []).map(([family]) => family);

export type PlanLineKey =
  | 'equip.plan.allMain'
  | 'equip.plan.dumbbells'
  | 'equip.plan.bodyweightBands'
  | 'equip.plan.mixed'
  | 'equip.plan.some'
  | 'equip.plan.none';

/**
 * Which plan line fits (plan open question 11):
 *  - every slot on its usual machine: allMain;
 *  - all 6 possible, every pick using dumbbells: dumbbells;
 *  - all 6 possible, every pick needing only bands or the floor: bodyweightBands;
 *  - all 6 possible otherwise: mixed;
 *  - fewer than 6: some ("{n} of 6 lifts; the rest are skipped");
 *  - none at all: none (never "0 of 6 lifts"). Unreachable with today's data, since the
 *    floor always allows three slots, but a future data change mustn't read oddly.
 */
export function planLineKey(p: PlanPreview): PlanLineKey {
  const total = p.slots.length;
  if (p.onMachine === total) return 'equip.plan.allMain';
  if (p.possible === 0) return 'equip.plan.none';
  if (p.possible < total) return 'equip.plan.some';
  const picks = p.slots.map((s) => familiesOf(s.selection.exercise!));
  if (picks.every((f) => f.includes('dumbbells'))) return 'equip.plan.dumbbells';
  if (picks.every((f) => f.every((x) => x === 'bands'))) return 'equip.plan.bodyweightBands';
  return 'equip.plan.mixed';
}

/** The one-line "what it means for the plan" under a preset card (brief §2.1). */
export function planLine(equipment: EquipmentProfileValue): string {
  const p = previewFor(equipment);
  const key = planLineKey(p);
  return key === 'equip.plan.some' ? gfmt(key, { n: p.possible }) : gymsCopy[key];
}
