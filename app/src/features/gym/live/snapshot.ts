/**
 * The live snapshot (docs/contracts/mcp-live-gym.md §2): what the phone publishes while a session is
 * open, built from the draft. Pure.
 *
 * `queue` is the gym day's own order, never re-derived: it walks the draft with the screen's own
 * functions (activeSlot for where it starts, nextSlotAfter after each set, as the rest bar's "Next"
 * and the advance after a rest do, and nextUndoneSet inside a card, as the tap path does). So Do
 * later, Start now, swaps, skipped slots, warm-ups first and a repeat's lifts all come from the same
 * code as the screen.
 *
 * A set's `setIndex` here is the live one (liveSetIndex): warm-up rows by their place among the
 * lift's warm-ups (0, 1, …), working sets from LIVE_WORKING_BASE up by their own number. The ramp
 * coming or going with the weight then never moves a working set's index, so a command sent against
 * an older snapshot can't land on another set.
 */
import { LiveExerciseId, LiveSnapshot, LIVE_MAX_EXERCISES, LIVE_MAX_QUEUE, LIVE_MAX_SETS_PER_EXERCISE, kgToLb, lbToKg, type LiveSetRef, type WeightUnit } from '@nokaru/shared';

import { activeSlot, nextSlotAfter, possibleSlots, setWeight, slotOrder, toggleSetDone, type DraftSet, type GymDraft, type SlotDraft } from '../draft';
import type { SlotId } from '../library';
import { MAX_WEIGHT } from '../plan';
import type { PlateSetup } from '../plates';
import { nextUndoneSet } from '../reveal';

/** Working set n is live setIndex LIVE_WORKING_BASE + n − 1; warm-ups take 0 up to it. */
export const LIVE_WORKING_BASE = 10;
/** The snapshot's reps bound (the shared WorkoutSet bound). */
const MAX_REPS = 50;

export type PlatesOf = (slot: SlotId) => PlateSetup | null;

/** A slot's exercise as the snapshot names it: a library id, else `user` (contract §2, a closed set). */
export function liveExerciseId(x: Pick<SlotDraft, 'exercise'>, slot: SlotId): string {
  const id = x.exercise ?? slot;
  return LiveExerciseId.safeParse(id).success ? id : 'user';
}

/** Row `row`'s live setIndex (see the top of this file). */
export function liveSetIndex(sets: readonly DraftSet[], row: number): number {
  const s = sets[row];
  if (s.warmup) return sets.slice(0, row).filter((o) => o.warmup).length;
  return LIVE_WORKING_BASE + s.setIndex - 1;
}

/** The set as the snapshot names it. */
export function liveRef(d: GymDraft, slot: SlotId, row: number): LiveSetRef {
  return { exerciseId: liveExerciseId(d.exercises[slot], slot), setIndex: liveSetIndex(d.exercises[slot].sets, row) };
}

/**
 * The open set a live ref names, or null: a slot done this session whose exercise is the ref's (a
 * swap since, or a skipped slot, names none), with a row of that index. Two slots both reading as
 * `user` are told apart by the index; if both have it, it's ambiguous (null).
 */
export function findLiveSet(d: GymDraft, ref: LiveSetRef): { slot: SlotId; row: number } | null {
  const found: { slot: SlotId; row: number }[] = [];
  for (const slot of possibleSlots(d)) {
    const x = d.exercises[slot];
    if (liveExerciseId(x, slot) !== ref.exerciseId) continue;
    const row = x.sets.findIndex((_, i) => liveSetIndex(x.sets, i) === ref.setIndex);
    if (row >= 0) found.push({ slot, row });
  }
  return found.length === 1 ? found[0] : null;
}

/** A weight in `from` as `to`, to 0.1 (the snapshot is in the user's unit; a lift may be in the other). */
export function convertWeight(weight: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return weight;
  const w = to === 'lb' ? kgToLb(weight) : lbToKg(weight);
  return Math.round(w * 10) / 10;
}

const clampWeight = (w: number) => (Number.isFinite(w) ? Math.max(0, Math.min(MAX_WEIGHT, w)) : 0);
const clampReps = (r: number) => (Number.isFinite(r) ? Math.max(0, Math.min(MAX_REPS, Math.round(r))) : 0);

/**
 * The remaining undone sets in the order the gym day offers them: from the current exercise
 * (activeSlot), each set in its card's order (nextUndoneSet), then what the rest bar's "Next" names
 * after it (nextSlotAfter), until nothing is left. Worked on a copy where each set is ticked in turn.
 */
export function liveQueue(d: GymDraft): { slot: SlotId; row: number }[] {
  const out: { slot: SlotId; row: number }[] = [];
  let sim = d;
  const open = possibleSlots(d);
  const hasUndone = (x: GymDraft, s: SlotId) => x.exercises[s].sets.some((r) => !r.done);
  // The current exercise; with every required set done, a lift with an optional set left (as the
  // bar's "Next" would name it after its last set).
  let slot: SlotId | null = activeSlot(sim) ?? slotOrder(sim).find((s) => open.includes(s) && hasUndone(sim, s)) ?? null;
  // Every tick takes one undone set away, so this ends; the cap is a guard only.
  for (let guard = 0; slot !== null && guard < 200; guard++) {
    const sets = sim.exercises[slot].sets;
    const row = nextUndoneSet(sets, -1);
    if (row === null) break;
    out.push({ slot, row });
    const s = slot;
    sim = { ...sim, exercises: { ...sim.exercises, [s]: { ...sim.exercises[s], sets: toggleSetDone(sets, row, 0) } } };
    slot = nextSlotAfter(sim, s, slotOrder(sim).indexOf(s));
  }
  return out;
}

export interface SnapshotInput {
  /** The snapshot's version (the caller keeps it in the draft). */
  version: number;
  /** The user's unit (the profile's): every weight is given in it. */
  units: WeightUnit;
  /** The app clock now (a rest that has ended reads as none). */
  now: number;
  platesOf?: PlatesOf;
}

/** One set's planned values as shown, in the user's unit. */
function planned(d: GymDraft, slot: SlotId, row: number, units: WeightUnit, platesOf?: PlatesOf) {
  const x = d.exercises[slot];
  const s = x.sets[row];
  return { reps: clampReps(s.reps), weight: clampWeight(convertWeight(setWeight(x, row, platesOf?.(slot) ?? null), x.unit, units)) };
}

/**
 * The snapshot for the draft, or null when it doesn't pass the shared schema (it never should: the
 * values are clamped to its bounds and the lists cut to its lengths).
 */
export function buildSnapshot(d: GymDraft, input: SnapshotInput): LiveSnapshot | null {
  const { units, platesOf } = input;
  const order = liveQueue(d).slice(0, LIVE_MAX_QUEUE);
  const queue = order.map(({ slot, row }) => liveRef(d, slot, row));

  let current: LiveSnapshot['current'] = null;
  if (order.length > 0) {
    const { slot, row } = order[0];
    const sets = d.exercises[slot].sets;
    const s = sets[row];
    const same = sets.filter((o) => o.warmup === s.warmup);
    current = {
      ...queue[0],
      warmup: s.warmup,
      setNo: Math.min(LIVE_MAX_SETS_PER_EXERCISE, same.indexOf(s) + 1),
      setsInExercise: Math.min(LIVE_MAX_SETS_PER_EXERCISE, Math.max(1, same.length)),
      ...planned(d, slot, row, units, platesOf),
    };
  }

  // The next exercise: the first queued set of another lift, with that lift's queued working sets.
  let next: LiveSnapshot['next'] = null;
  const other = order.find((o) => o.slot !== order[0]?.slot);
  if (other) {
    const rest = order.filter((o) => o.slot === other.slot);
    const working = rest.filter((o) => !d.exercises[o.slot].sets[o.row].warmup);
    const head = working[0] ?? rest[0];
    next = {
      exerciseId: liveExerciseId(d.exercises[other.slot], other.slot),
      sets: Math.min(LIVE_MAX_SETS_PER_EXERCISE, Math.max(1, working.length)),
      ...planned(d, head.slot, head.row, units, platesOf),
    };
  }

  const rest = d.rest && d.rest.endAt > input.now ? new Date(d.rest.endAt).toISOString() : null;

  const exercises = slotOrder(d)
    .filter((slot) => possibleSlots(d).includes(slot))
    .slice(0, LIVE_MAX_EXERCISES)
    .map((slot) => {
      const x = d.exercises[slot];
      return {
        exerciseId: liveExerciseId(x, slot),
        sets: x.sets.slice(0, LIVE_MAX_SETS_PER_EXERCISE).map((s, row) => ({
          setIndex: liveSetIndex(x.sets, row),
          warmup: s.warmup,
          ...planned(d, slot, row, units, platesOf),
          done: s.done,
        })),
      };
    });

  const parsed = LiveSnapshot.safeParse({
    sessionClientId: d.clientId,
    openedAt: new Date(Date.parse(d.startedAt)).toISOString(),
    version: input.version,
    units,
    current,
    next,
    restEndsAt: rest,
    queue,
    exercises,
  });
  return parsed.success ? parsed.data : null;
}

/** The snapshot's content without its version: two equal keys need no new publish. */
export function snapshotKey(s: LiveSnapshot): string {
  const { version: _v, ...rest } = s;
  return JSON.stringify(rest);
}
