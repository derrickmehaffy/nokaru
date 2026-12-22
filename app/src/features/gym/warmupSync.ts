/**
 * Which lifts get warm-up rows, and how many (PM rulings, warm-up ramp): the draft's warm-up rows
 * brought in line with the setting, the lift's weight and the session's first lift. Pure.
 *
 *  - Auto: the lifts the library marks `warmupSet`, plus the session's first lift, always.
 *  - Off: no warm-up rows (a warm-up already ticked done is a logged set and stays; a lift already
 *    begun keeps its rows, see below).
 *  - Warm-up 2 (the ramp) comes and goes with the lift's weight (warmupPlan).
 *
 * "The first lift" is the first lift actually started: the slot of the earliest set ticked done.
 * Before any set is ticked it is the current exercise (a Start now choice, else the day's order),
 * so a swap keeps it on its slot and Start now on a later lift moves it there.
 *
 * A lift's warm-up rows are frozen once one of its working sets is done: none added (a warm-up never
 * appears after the lift has begun) and none taken away, so saved setIndex values never shift.
 * Before that, a row is only taken away while it is untouched: not ticked, not adjusted.
 *
 * A lift whose warm-up was removed or made a working set (⋯, `warmupsFixed`) is left alone: no row
 * comes back and none is taken away.
 */
import { exerciseLoad } from '@nokaru/shared';

import { liftInfo, type SlotId } from './library';
import { dayExercise } from './planDraft';
import { activeSlot, parseWeight, possibleSlots, slotOrder, type DraftSet, type GymDraft, type SlotDraft } from './draft';
import type { PlateSetup } from './plates';
import { templatePlan, warmupPlan, type WarmupPlan } from './warmup';
import { emptyBarWeight } from './weightBasis';
import type { WarmupMode } from './warmupSetting';

/** The first lift actually started (see above), or null when nothing is left to start. */
export function firstLiftSlot(d: GymDraft): SlotId | null {
  const order = slotOrder(d);
  let first: { slot: SlotId; at: number; pos: number } | null = null;
  for (const slot of possibleSlots(d)) {
    for (const s of d.exercises[slot].sets) {
      if (!s.done) continue;
      // A set from before doneAt counts as the earliest.
      const at = Number.isFinite(s.doneAt) ? s.doneAt! : -Infinity;
      const pos = order.indexOf(slot);
      if (!first || at < first.at || (at === first.at && pos < first.pos)) first = { slot, at, pos };
    }
  }
  return first ? first.slot : activeSlot(d);
}

const stepOf = (s: DraftSet): 1 | 2 => (s.step === 2 ? 2 : 1);
const touched = (s: DraftSet) => s.done || s.adjusted === true;

/** A slot's sets with its warm-up rows matching `plan` (an empty plan: none wanted). */
export function reconcileWarmups(sets: DraftSet[], plan: WarmupPlan[]): DraftSet[] {
  const warm = sets.filter((s) => s.warmup);
  const work = sets.filter((s) => !s.warmup);
  // Frozen once a working set of the lift is done (PM): no row added or taken away, whatever the
  // weight or the setting, so the saved setIndex of every set never shifts (the server keeps a
  // set's doneAt and heart rate by exerciseId + setIndex).
  if (work.some((s) => s.done)) return sets;
  const out: DraftSet[] = [];
  for (const step of [1, 2] as const) {
    const have = warm.filter((s) => stepOf(s) === step);
    const wanted = plan.find((p) => p.step === step);
    const fresh = (): DraftSet => ({ setIndex: 0, warmup: true, ...(step === 2 ? { step: 2 as const } : {}), reps: wanted!.reps, done: false, ...(wanted!.pct !== undefined ? { pct: wanted!.pct } : {}) });
    if (wanted && have.length === 0) {
      out.push(fresh());
      continue;
    }
    // One row per step; a second of the same step is kept only once it is logged. An untouched row
    // follows a saved warm-up coming, changing its share or going (#976): the plan's reps and share.
    // Reps alone never replace it: a warm-up's reps stepped on the gym day aren't `adjusted`.
    have.forEach((s, i) => {
      if (wanted && i === 0 && !touched(s) && s.pct !== wanted.pct) out.push({ ...fresh(), ...(s.liveKey !== undefined ? { liveKey: s.liveKey } : {}) });
      else if ((wanted && i === 0) || touched(s)) out.push(s);
    });
  }
  const same = out.length === warm.length && out.every((s, i) => s === warm[i]);
  return same ? sets : [...out, ...work];
}

/**
 * The draft with every lift's warm-up rows in line (see the top of this file). Returns `d` itself
 * when nothing changes, so the screen can run it after every edit.
 */
export function syncWarmups(
  d: GymDraft,
  opts: {
    mode: WarmupMode;
    platesOf?: (slot: SlotId) => PlateSetup | null;
    /** A lift's saved warm-up (#976), by the exercise done: its rows follow it. */
    templateOf?: (exerciseId: string) => readonly { pct: number; reps: number }[] | undefined;
  },
): GymDraft {
  const first = opts.mode === 'auto' ? firstLiftSlot(d) : null;
  let exercises: Record<SlotId, SlotDraft> | null = null;
  for (const slot of Object.keys(d.exercises) as SlotId[]) {
    const x = d.exercises[slot];
    // A warm-up removed or made a working set (⋯): the lift's rows stay as the user left them.
    if (x.exercise === null || x.warmupsFixed) continue;
    // An assisted lift never: its weight is help, so a lighter warm-up would be harder (#1125)
    // A saved warm-up (#976) gives the lift its warm-up whatever the library says
    const tpl = opts.templateOf?.(x.exercise);
    const wants = opts.mode === 'auto' && exerciseLoad(x.exercise) !== 'assisted' && (tpl !== undefined || dayExercise(d, slot)?.warmupSet === true || slot === first);
    const plates = opts.platesOf?.(slot) ?? null;
    const floor = emptyBarWeight(x.exercise, x.unit);
    const plan = !wants ? [] : tpl ? templatePlan(parseWeight(x.weightText), x.unit, tpl, plates, floor) : warmupPlan(parseWeight(x.weightText), x.unit, plates, floor);
    const sets = reconcileWarmups(x.sets, plan);
    if (sets === x.sets) continue;
    exercises ??= { ...d.exercises };
    exercises[slot] = { ...x, sets };
  }
  // Added lifts (lift library): a warm-up when the catalogue says the lift has one, like a slot's
  // own; never the "first lift" ramp, which belongs to the plan's first lift
  let added: GymDraft['added'] | null = null;
  for (const [i, x] of (d.added ?? []).entries()) {
    if (x.warmupsFixed) continue;
    const tpl = opts.templateOf?.(x.id);
    const wants = opts.mode === 'auto' && exerciseLoad(x.id) !== 'assisted' && (tpl !== undefined || liftInfo(x.id)?.warmupSet === true);
    const plan = !wants ? [] : tpl ? templatePlan(parseWeight(x.weightText), x.unit, tpl, null, emptyBarWeight(x.id, x.unit)) : warmupPlan(parseWeight(x.weightText), x.unit, null, emptyBarWeight(x.id, x.unit));
    const sets = reconcileWarmups(x.sets, plan);
    if (sets === x.sets) continue;
    added ??= [...d.added!];
    added[i] = { ...x, sets };
  }
  if (!exercises && !added) return d;
  return { ...d, ...(exercises ? { exercises } : {}), ...(added ? { added } : {}) };
}
