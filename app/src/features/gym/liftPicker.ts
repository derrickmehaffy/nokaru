/**
 * "Add a lift": what the picker lists (lift library design, goal 2; copy deck
 * docs/reference/lift-library.md §4). Pure: the sheet (LiftPickerSheet) draws it.
 *
 * Every catalogue lift not already in today's session is listed, in two groups: the ones this
 * gym's equipment can do ("At {gym}") and the rest ("Not set up at {gym}", still pickable). A
 * search matches the name or the equipment; the body-area and equipment chips narrow it further.
 */
import { EQUIPMENT_DATA, SLOTS, canDo, hasFamily, type BodyArea, type EquipmentFamily, type EquipmentProfileValue, type PresetId } from '@nokaru/shared';

import { toggleFamily } from '@/features/gyms/equipment';

import { doAddedAnyway, type GymDraft } from './draft';
import { ALL_LIFTS, liftInfo, type LiftInfo } from './library';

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

/** Whether `id` needs a rack whose safeties catch the bar (the barbell back squat and bench press). */
export function needsRackSafeties(id: string): boolean {
  return (REQUIREMENTS[id] ?? []).some(([family, need]) => family === 'rack' && need.safeties === true);
}

/**
 * A lift behind the safeties gate (#753, #763; Security and the PM on #773): it needs a rack with
 * safeties and this gym's rack isn't known to have them (no rack, `safeties: false`, or "Not sure",
 * which is stored as false). Picking one asks the rack question first; only an explicit Yes adds it.
 */
export function safetiesGated(equipment: EquipmentProfileValue, id: string): boolean {
  return needsRackSafeties(id) && !hasFamily(equipment, 'rack', { safeties: true });
}

/**
 * Why a lift can't be done at a gym (owner feedback 2026-12-30: a plan's barbell lifts showed as
 * dumbbell swaps with no reason): its rack isn't known to have safeties, or the families it lacks.
 * Null when it can be done (a swap for another reason, e.g. busy).
 */
export function missingReason(equipment: EquipmentProfileValue, id: string): { kind: 'safeties' } | { kind: 'missing'; families: string[] } | null {
  const families = missingFamilies(equipment, id);
  // Anything beyond the rack missing (a barbell, a bench) is named first: the safeties line only when the rack is all it lacks
  if (families.some((f) => f !== 'rack')) return { kind: 'missing', families };
  if (safetiesGated(equipment, id)) return { kind: 'safeties' };
  return families.length > 0 ? { kind: 'missing', families } : null;
}

/**
 * The equipment the safeties gate reads mid-session (the PM, after QA 1 on #775): the session's own
 * copy, frozen at start, with a downgrade on the live gym applied at once. If the gym's rack no longer
 * has safeties (set to No or Not sure) or the rack was removed since the session started, the session
 * reads it that way now, so the picker (and a voice add) gate the lifts that need them again. An
 * upgrade (safeties set to Yes elsewhere) counts from the next session. `live` null (no gym, or it's
 * gone): the session's copy as it is.
 */
export function withSafetyDowngrade(session: EquipmentProfileValue, live: EquipmentProfileValue | null): EquipmentProfileValue {
  if (!live || !hasFamily(session, 'rack', { safeties: true }) || hasFamily(live, 'rack', { safeties: true })) return session;
  if (!hasFamily(live, 'rack', {})) {
    const { rack: _gone, ...rest } = session;
    return rest;
  }
  return { ...session, rack: { ...session.rack, safeties: false } };
}

/**
 * The equipment every safeties gate on the gym day reads (the picker, a kept lift's "Not set up"
 * row): withSafetyDowngrade against the session's gym as it is now. A session whose gym row is gone
 * fails closed and reads as no rack (the PM, after Security on #785), so a later change to the
 * delete "in use" check can't reopen the gate. A session with no gym keeps its own copy: that's where
 * the rack question's Yes is kept, so it can't fail closed without asking forever.
 */
export function gateEquipment(session: EquipmentProfileValue, gymClientId: string | null, live: EquipmentProfileValue | null): EquipmentProfileValue {
  if (gymClientId === null) return session;
  return withSafetyDowngrade(session, live ?? {});
}

/**
 * "Add to {gym}": the gym's equipment with what `id` needs added (picker.addEquip.yes). A missing
 * family is ticked as the equipment editor would (toggleFamily: the preset's attributes, else the
 * "not sure" fallback), then an adjustable bench or a variant the lift needs is set.
 *
 * **Safeties are never set here** (Security on #773): a rack is added with the editor's fallback
 * (safeties unset: "Not sure") and an existing rack keeps its value. Only `rackSafeties: true`, the user's
 * explicit Yes to the rack question, marks the rack as catching the bar (adding the rack if needed).
 */
export function withEquipmentFor(
  equipment: EquipmentProfileValue,
  id: string,
  from: PresetId | null,
  opts: { rackSafeties?: boolean } = {},
): EquipmentProfileValue {
  let eq = equipment;
  for (const [family, need] of REQUIREMENTS[id] ?? []) {
    if (hasFamily(eq, family, need)) continue;
    eq = toggleFamily(eq, family as EquipmentFamily, true, from);
    const attrs = { ...((eq as Record<string, Record<string, unknown>>)[family] ?? {}) };
    if (need.adjustable === true) attrs.adjustable = true;
    if (typeof need.variant === 'string') {
      const variants = Array.isArray(attrs.variants) ? (attrs.variants as string[]) : [];
      if (!variants.includes(need.variant)) attrs.variants = [...variants, need.variant];
    }
    eq = { ...eq, [family]: attrs } as EquipmentProfileValue;
  }
  return opts.rackSafeties === true ? withRackSafeties(eq, from) : eq;
}

/** The rack marked as catching the bar (the user's Yes): ticked first when the gym has none. */
export function withRackSafeties(equipment: EquipmentProfileValue, from: PresetId | null): EquipmentProfileValue {
  if (hasFamily(equipment, 'rack', { safeties: true })) return equipment;
  const eq = toggleFamily(equipment, 'rack' as EquipmentFamily, true, from);
  const rack = { ...((eq as Record<string, Record<string, unknown>>).rack ?? {}), safeties: true };
  return { ...eq, rack } as EquipmentProfileValue;
}

const patternBase = (p: string | null) => (p ?? '').split(' (')[0].trim();

/**
 * What to do instead of a gated lift (No or Not sure to the rack question; PM on #773): the plan's
 * own lifts for the same movement (the slot whose main lift shares its pattern, then its swaps), that
 * this gym can do and that aren't in today's session.
 */
export function alternativesFor(equipment: EquipmentProfileValue, id: string, hide: ReadonlySet<string>): LiftInfo[] {
  const base = patternBase(liftInfo(id)?.pattern ?? null);
  if (!base) return [];
  const slot = SLOTS.find((s) => patternBase(liftInfo(s)?.pattern ?? null) === base);
  if (!slot) return [];
  const candidates = (EQUIPMENT_DATA.slotCandidates as Record<string, readonly string[]>)[slot] ?? [];
  return candidates
    .filter((c) => c !== id && !hide.has(c) && canDo(equipment, c))
    .map((c) => liftInfo(c))
    .filter((l): l is LiftInfo => l !== null);
}

/**
 * A kept lift's "Not set up" row, Add equipment: this session's copy gets what `id` needs (as the
 * gym does: withEquipmentFor, safeties only with `rackSafeties`), and the lift comes into today only
 * if this session can now do it. If it still can't, it stays "not set up": for example a lift that
 * needs safeties, added without them.
 */
export function withNotSetUpEquipment(d: GymDraft, id: string, rackSafeties: boolean): GymDraft {
  const equipment = withEquipmentFor(d.equipment, id, null, { rackSafeties });
  const next = { ...d, equipment };
  return canDo(equipment, id) ? doAddedAnyway(next, id) : next;
}
