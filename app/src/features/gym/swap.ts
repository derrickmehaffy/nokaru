/**
 * The swap sheet's rules (brief §3.3, D7). Pure functions over the draft; the screen
 * does the gym write ("Remove") and the toast.
 *
 *  - Options: the slot's candidates the session's frozen snapshot can do, minus the
 *    current one, in library order (B1). An exercise marked busy earlier is still
 *    offered: taking it says it is free again.
 *  - Busy right now (the default reason): the current exercise joins the session's busy
 *    list, then selectExercise runs with that list and the tapped option as lastUsed,
 *    which takes it. Busy lives in the draft only: the next session starts with none.
 *  - Not at this gym: the family leaves the snapshot (the one live edit an open session
 *    takes, §3.1), and the slots re-select; slots with a logged set keep what they have.
 *  - Skip (nothing else free): the slot is left out of this session only.
 *
 *  - From the lift library (the PM, 2026-12-16: bench press for chest press): after the slot's
 *    own swaps, catalogue lifts for the same movement and body area as the slot's main lift, that
 *    this gym can do. A lift that needs a rack with safeties is listed when the gym has a rack;
 *    picking it asks the rack question first (SwapSheet), as the lift picker does.
 *
 * A slot with a done set never changes (PM ruling on the review, option b): swapTo, pickBusy, Skip
 * and Not here's re-pick all leave it as it is, so its sets are never lost and are saved as the
 * exercise that was done. The sheet offers "Do the rest on…" (#992: finishOn, its remaining sets
 * only), Wait and Do later.
 */
import { canDo, hasFamily, selectExercise, SLOTS, type EquipmentFamily, type EquipmentProfileValue } from '@nokaru/shared';

import { familiesNeededBy, removeFamily } from '@/features/gyms/equipment';
import type { LastWeight } from './data';
import { holdOf } from './hurtHold';
import { hasDoneSet, inSessionIds, parseWeight, prefill, reselect, workingWeightsCleared, type GymDraft, type SlotDraft } from './draft';
import { ALL_LIFTS, candidatesFor, exerciseInfo, liftAsExercise, liftInfo, type ExerciseInfo, type LiftInfo, type SlotId } from './library';
import { draftSlots, planCandidates, planHintOpts, selectPlanLift } from './planDraft';
import { needsRackSafeties, withRackSafeties } from './liftPicker';

/** A slot's own candidates: a custom plan day's lift's (planCandidates), else the built-in slot's. */
const ownCandidates = (d: GymDraft, slot: SlotId): ExerciseInfo[] =>
  d.plan ? planCandidates(d, slot).flatMap((id) => exerciseInfo(id) ?? liftAsExercise(id) ?? []) : [...candidatesFor(slot)];

/** What the sheet offers for a slot. */
export function swapOptions(d: GymDraft, slot: SlotId): ExerciseInfo[] {
  if (hasDoneSet(d.exercises[slot])) return [];
  const cur = d.exercises[slot].exercise;
  return ownCandidates(d, slot).filter((c) => c.id !== cur && canDo(d.equipment, c.id));
}

const patternBase = (p: string | null) => (p ?? '').split(' (')[0].trim();

/**
 * Whether this gym can do `id` for a swap: it can now, or the only thing missing is safeties on a
 * rack it has (the rack question decides). A gym without the rack (or the barbell) doesn't list it.
 */
function swappable(equipment: EquipmentProfileValue, id: string): boolean {
  if (canDo(equipment, id)) return true;
  return needsRackSafeties(id) && hasFamily(equipment, 'rack', {}) && canDo(withRackSafeties(equipment, null), id);
}

/**
 * The catalogue lifts the sheet offers after the slot's own swaps: the same movement (pattern) and
 * body area as the slot's main lift, not one of the plan's lifts or swaps, not already in today's
 * session, and swappable at this gym (`equipment`: the safeties gate's copy). By name. The body
 * area keeps rear-shoulder pulls (face pull, band pull-apart) out of the seated row's list.
 */
export function catalogueSwapsFor(d: GymDraft, slot: SlotId, equipment: EquipmentProfileValue = d.equipment, opts: { rest?: boolean } = {}): LiftInfo[] {
  // A slot with a done set lists them only for "Do the rest on…" (#992: finishOn)
  if (hasDoneSet(d.exercises[slot]) !== (opts.rest === true)) return [];
  const main = liftInfo(slot);
  const base = patternBase(main?.pattern ?? null);
  if (!main || !base) return [];
  const fixed = new Set(ownCandidates(d, slot).map((c) => c.id));
  const inSession = inSessionIds(d);
  // The day's own lifts: the built-in slots, or a custom plan day's lifts
  const plan = new Set<string>(d.plan ? draftSlots(d) : (SLOTS as readonly string[]));
  return ALL_LIFTS.filter(
    (l) =>
      !fixed.has(l.id) &&
      !plan.has(l.id) &&
      !inSession.has(l.id) &&
      l.bodyArea === main.bodyArea &&
      patternBase(l.pattern) === base &&
      swappable(equipment, l.id),
  ).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A catalogue lift taken from the swap sheet: a swap like any other (swapTo: the slot's sets, its
 * own pre-fill). Busy right now also puts the current exercise on the busy list, as pickBusy does;
 * selectExercise only knows the slot's own swaps, so it isn't asked.
 */
export function swapToCatalogue(d: GymDraft, slot: SlotId, id: string, busy: boolean, last: Record<string, LastWeight> = {}): GymDraft {
  if (hasDoneSet(d.exercises[slot])) return d;
  const cur = d.exercises[slot].exercise;
  const next = busy && cur && cur !== id && !d.busy.includes(cur) ? { ...d, busy: [...d.busy, cur] } : d;
  return swapTo(next, slot, id, last);
}

const withSlot = (d: GymDraft, slot: SlotId, e: SlotDraft): GymDraft => ({ ...d, exercises: { ...d.exercises, [slot]: e } });

/**
 * The slot does `exercise` instead, with no reason recorded (a swap after Keep). The sets
 * stay (they follow the slot, setsFor); the weight is that exercise's pre-fill from its own
 * history (prefill: the progression's suggestion) when `last` is given, else blank (a barbell lift:
 * the empty bar in the slot's unit). A working set's own weight (per-set weights) is dropped: it was
 * for the other exercise.
 */
export function swapTo(d: GymDraft, slot: SlotId, exercise: string, last: Record<string, LastWeight> = {}): GymDraft {
  const cur = d.exercises[slot];
  if (hasDoneSet(cur)) return d;
  // A custom plan lift's swap keeps the plan lift's rep range and progression for its suggestion
  const w = prefill(last, exercise, holdOf(d), cur.unit, planHintOpts(d, slot));
  const { skippedForSession: _skipped, ...rest } = cur;
  return withSlot(d, slot, {
    ...rest,
    // A working set's own weight was for the other exercise: each follows the new weight again.
    sets: workingWeightsCleared(cur.sets),
    exercise,
    status: exercise === slot ? 'main' : 'swap',
    weightText: w.weightText,
    unit: w.unit ?? cur.unit,
  });
}

/** Busy right now: the current exercise joins the busy list and the tapped option is taken. */
export function pickBusy(d: GymDraft, slot: SlotId, picked: string, last: Record<string, LastWeight> = {}): GymDraft {
  if (hasDoneSet(d.exercises[slot])) return d;
  const cur = d.exercises[slot].exercise;
  const busy = d.busy.filter((b) => b !== picked);
  if (cur && cur !== picked && !busy.includes(cur)) busy.push(cur);
  // A custom plan day's lift picks from its own candidates (selectPlanLift): selectExercise knows only
  // the six built-in slots and throws on any other key
  const sel = d.plan ? selectPlanLift({ d, key: slot, equipment: d.equipment, busy, lastUsed: picked }) : selectExercise({ equipment: d.equipment, slot, busy, lastUsed: picked });
  // The option was possible and is now free, so selectExercise takes it.
  const next = { ...d, busy };
  return sel.exercise === picked ? swapTo(next, slot, picked, last) : next;
}

/**
 * The families the current exercise needs that the snapshot has: what "Not at this gym"
 * can remove. Two (a dumbbell and a bench) means asking which one isn't here.
 */
export function familiesToAsk(d: GymDraft, slot: SlotId): EquipmentFamily[] {
  const cur = d.exercises[slot].exercise;
  if (!cur) return [];
  const has = d.equipment as Record<string, unknown>;
  return [...new Set(familiesNeededBy(cur))].filter((f) => has[f] !== undefined);
}

/**
 * Not at this gym: `family` leaves the snapshot and the slots re-select (lastUsed is the
 * current pick, so a slot that can still do it keeps it). Every slot with a logged set,
 * the sheet's own included, stays on the exercise that was done.
 */
export function notHere(d: GymDraft, _slot: SlotId, family: EquipmentFamily, last: Record<string, LastWeight> = {}): GymDraft {
  return reselect({ ...d, equipment: removeFamily(d.equipment, family) }, { last });
}

/** Skip this one for today: the slot is out of this session (no sets, not counted, not saved). */
export function skipForSession(d: GymDraft, slot: SlotId): GymDraft {
  if (hasDoneSet(d.exercises[slot])) return d;
  return withSlot(d, slot, { ...d.exercises[slot], exercise: null, status: 'allBusy', sets: [], skippedForSession: true });
}

/**
 * #992 "Do the rest on…": a slot with a done set whose machine got taken. The slot's own candidates
 * this gym can do, other than what it's on now (the catalogue lifts come from catalogueSwapsFor with
 * `rest`). Empty before any set is done: the ordinary swap applies then.
 */
export function restOptions(d: GymDraft, slot: SlotId): ExerciseInfo[] {
  const x = d.exercises[slot];
  if (!hasDoneSet(x)) return [];
  return ownCandidates(d, slot).filter((c) => c.id !== x.exercise && canDo(d.equipment, c.id));
}

/**
 * #992: the slot's remaining sets are done as `id`; its done sets stay exactly as they were. Each done
 * working set keeps the lift it was done as (its variant, pinned to the old exercise when it had none,
 * #817's per-set swapId) and its weight. The undone working sets (an added optional one too) drop their
 * own weight and are done as the new lift, said explicitly (their variant), following its weight, whose weight is its own pre-fill (in the slot's unit; another unit's history
 * leaves the weight as it was). Busy right now puts the old exercise on the busy list, as pickBusy does.
 * The slot still counts as one lift (its sets, "Set 2 of 3"); its "Done as" chips now include `id`.
 */
export function finishOn(d: GymDraft, slot: SlotId, id: string, busy: boolean, last: Record<string, LastWeight> = {}): GymDraft {
  const cur = d.exercises[slot];
  const from = cur.exercise;
  if (!hasDoneSet(cur) || !from || from === id) return d;
  const lifted = parseWeight(cur.weightText);
  const sets = cur.sets.map((s) => {
    if (s.warmup) return s;
    if (s.done) return { ...s, variant: s.variant ?? from, ...(typeof s.weight === 'number' ? {} : { weight: lifted, adjusted: true as const }) };
    // Said explicitly: an undone set with no variant of its own follows the last done set's
    // (variantOfSet), which is now the old lift (QA 2 on #1150)
    const { variant: _v, weight: _w, adjusted: _a, ...rest } = s;
    return { ...rest, variant: id };
  });
  const w = prefill(last, id, holdOf(d), cur.unit, planHintOpts(d, slot));
  const sameUnit = (w.unit ?? cur.unit) === cur.unit;
  return withSlot({ ...d, busy: busy && !d.busy.includes(from) ? [...d.busy, from] : d.busy }, slot, {
    ...cur,
    sets,
    exercise: id,
    status: id === slot ? 'main' : 'swap',
    weightText: sameUnit && w.weightText !== '' ? w.weightText : cur.weightText,
  });
}
