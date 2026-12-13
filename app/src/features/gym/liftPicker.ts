/**
 * "Add a lift": what the picker lists (lift library design, goal 2; copy deck
 * docs/reference/lift-library.md §4). Pure: the sheet (LiftPickerSheet) draws it.
 *
 * Every catalogue lift not already in today's session is listed, in two groups: the ones this
 * gym's equipment can do ("At {gym}") and the rest ("Not set up at {gym}", still pickable). A
 * search matches the name or the equipment; the body-area and equipment chips narrow it further.
 */
import { EQUIPMENT_DATA, canDo, hasFamily, type BodyArea, type EquipmentFamily, type EquipmentProfileValue, type PresetId } from '@nokaru/shared';

import { toggleFamily } from '@/features/gyms/equipment';

import { ALL_LIFTS, type LiftInfo } from './library';

type Need = readonly [string, Record<string, unknown>];
const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, readonly Need[] | undefined>;

/** Lower-case, accents and punctuation folded, for "dead" to find "Deadlift (barbell)". */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface PickerQuery {
  equipment: EquipmentProfileValue;
  query: string;
  area: BodyArea | 'all';
  /** An equipment family the lift must use, or 'any'. */
  family: string | 'any';
  /** Ids already in today's session (draft.ts inSessionIds): never listed. */
  hide: ReadonlySet<string>;
}

const byName = (a: LiftInfo, b: LiftInfo) => a.name.localeCompare(b.name);

/** The picker's two groups, each by name. Every word of the query must match the name or the equipment. */
export function pickerList(q: PickerQuery): { here: LiftInfo[]; notSetUp: LiftInfo[] } {
  const words = fold(q.query).split(' ').filter(Boolean);
  const here: LiftInfo[] = [];
  const notSetUp: LiftInfo[] = [];
  for (const l of ALL_LIFTS) {
    if (q.hide.has(l.id)) continue;
    if (q.area !== 'all' && l.bodyArea !== q.area) continue;
    if (q.family !== 'any' && !l.equipmentFamily.includes(q.family)) continue;
    if (words.length > 0) {
      const hay = `${fold(l.name)} ${fold(l.equipment)}`;
      if (!words.every((w) => hay.includes(w))) continue;
    }
    (canDo(q.equipment, l.id) ? here : notSetUp).push(l);
  }
  return { here: here.sort(byName), notSetUp: notSetUp.sort(byName) };
}

/** The equipment families any catalogue lift uses, for the equipment chip's choices (stable order). */
export const PICKER_FAMILIES: readonly string[] = [...new Set(ALL_LIFTS.flatMap((l) => l.equipmentFamily))];

/** The families (with what's needed of each) this gym lacks for `id`, in the catalogue's order. */
export function missingFamilies(equipment: EquipmentProfileValue, id: string): string[] {
  return (REQUIREMENTS[id] ?? []).filter(([family, need]) => !hasFamily(equipment, family, need)).map(([family]) => family);
}

/**
 * "Add to {gym}": the gym's equipment with what `id` needs added (picker.addEquip.yes). A missing
 * family is ticked as the equipment editor would (toggleFamily: the preset's attributes, else the
 * "not sure" fallback); then each requirement's own attribute (safeties, adjustable, a variant) is
 * set, so the lift is possible afterwards. Families already there keep their values, except for the
 * attribute the lift needs.
 */
export function withEquipmentFor(equipment: EquipmentProfileValue, id: string, from: PresetId | null): EquipmentProfileValue {
  let eq = equipment;
  for (const [family, need] of REQUIREMENTS[id] ?? []) {
    if (hasFamily(eq, family, need)) continue;
    eq = toggleFamily(eq, family as EquipmentFamily, true, from);
    const attrs = { ...((eq as Record<string, Record<string, unknown>>)[family] ?? {}) };
    if (need.safeties === true) attrs.safeties = true;
    if (need.adjustable === true) attrs.adjustable = true;
    if (typeof need.variant === 'string') {
      const variants = Array.isArray(attrs.variants) ? (attrs.variants as string[]) : [];
      if (!variants.includes(need.variant)) attrs.variants = [...variants, need.variant];
    }
    eq = { ...eq, [family]: attrs } as EquipmentProfileValue;
  }
  return eq;
}
