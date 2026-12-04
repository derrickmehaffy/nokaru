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
 * A set's `setIndex` here is its live key (contract §2, as #554 words it: warm-ups 0…8, working
 * set n at 9 + n). Each row is given its key once, the first time it's published (stampLiveKeys),
 * and keeps it through every edit that keeps the row: a warm-up made a working set keeps its own, and
 * a working set renumbered behind it keeps its own. A key is never given to another row in the same
 * session, even after its row is gone. So a command made against an older snapshot ticks the set it
 * named, or names no set and is refused (`changed`), never a different set (Security on #554).
 *
 * Bounds (QA 3 on #554): every key is below 60 and unique within its lift. A row that can't get one
 * (a 10th warm-up, or no key left under 60) makes its whole lift unkeyed: that lift is left out of
 * the snapshot's queue and exercises, so voice can't target it, and the rest still publishes.
 */
import { LiveExerciseId, LiveSnapshot, LIVE_MAX_EXERCISES, LIVE_MAX_QUEUE, LIVE_MAX_SETS_PER_EXERCISE, kgToLb, lbToKg, type LiveSetRef, type WeightUnit } from '@nokaru/shared';

import { activeSlot, nextSlotAfter, possibleSlots, setWeight, slotOrder, toggleSetDone, workingSetLeft, type DraftSet, type GymDraft, type SlotDraft } from '../draft';
import type { SlotId } from '../library';
import { MAX_WEIGHT, weightStep } from '../plan';
import type { PlateSetup } from '../plates';
import { nextUndoneSet } from '../reveal';

/** Working set n's first-choice key is LIVE_WORKING_BASE + n − 1 (9 + n); warm-ups take 0…LIVE_MAX_WARMUP_KEY. */
export const LIVE_WORKING_BASE = 10;
export const LIVE_MAX_WARMUP_KEY = 8;
/** Every key is below this (the shared setIndex bound). */
export const LIVE_KEY_LIMIT = 60;
/** The snapshot's reps bound (the shared WorkoutSet bound). */
const MAX_REPS = 50;

export type PlatesOf = (slot: SlotId) => PlateSetup | null;

/** A slot's exercise as the snapshot names it: a library id, else `user` (contract §2, a closed set). */
export function liveExerciseId(x: Pick<SlotDraft, 'exercise'>, slot: SlotId): string {
  const id = x.exercise ?? slot;
  return LiveExerciseId.safeParse(id).success ? id : 'user';
}

/** Row `row`'s live key, or -1 while it has none (never published). */
export function liveSetIndex(sets: readonly DraftSet[], row: number): number {
  return sets[row]?.liveKey ?? -1;
}

const firstFree = (taken: Set<number>, from: number, to: number): number | null => {
  for (let k = from; k <= to; k++) if (!taken.has(k)) return k;
  return null;
};

/**
 * The draft with a live key on every row of the lifts done this session (see the top of this
 * file): a row keeps its key; a new one takes its first choice (a warm-up the first free of
 * 0…8, working set n 9 + n) when that key was never given in this lift, else the first free key
 * from 10 up to 59, else none. `d` itself when nothing changes.
 */
export function stampLiveKeys(d: GymDraft): GymDraft {
  let exercises: GymDraft['exercises'] | null = null;
  let used: NonNullable<NonNullable<GymDraft['live']>['used']> | null = null;
  for (const slot of possibleSlots(d)) {
    const x = d.exercises[slot];
    const taken = new Set(d.live?.used?.[slot] ?? []);
    const seen = new Set<number>();
    let changed = false;
    const sets = x.sets.map((row) => {
      const k = row.liveKey;
      if (k !== undefined && !seen.has(k)) {
        seen.add(k);
        taken.add(k);
        return row;
      }
      const natural = row.warmup ? null : LIVE_WORKING_BASE + row.setIndex - 1;
      const key = row.warmup
        ? firstFree(taken, 0, LIVE_MAX_WARMUP_KEY)
        : natural !== null && natural < LIVE_KEY_LIMIT && !taken.has(natural)
          ? natural
          : firstFree(taken, LIVE_WORKING_BASE, LIVE_KEY_LIMIT - 1);
      changed = true;
      const { liveKey: _old, ...rest } = row;
      if (key === null) return rest;
      seen.add(key);
      taken.add(key);
      return { ...rest, liveKey: key };
    });
    if (!changed) continue;
    exercises ??= { ...d.exercises };
    exercises[slot] = { ...x, sets };
    used ??= { ...d.live?.used };
    used[slot] = [...taken].sort((a, b) => a - b);
  }
  if (!exercises) return d;
  return { ...d, exercises, live: { ...d.live, used: used! } };
}

/** Every row of the lift has its key (else the lift is left out of the snapshot). */
export const liftKeyed = (d: GymDraft, slot: SlotId): boolean => d.exercises[slot].sets.every((s) => s.liveKey !== undefined);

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
    const row = x.sets.findIndex((r) => r.liveKey !== undefined && r.liveKey === ref.setIndex);
    if (row >= 0) found.push({ slot, row });
  }
  return found.length === 1 ? found[0] : null;
}

/**
 * A weight in `from` as `to` (the snapshot is in the user's unit; a lift may be in the other),
 * rounded to `to`'s stepper grid (5 lb, 2.5 kg), as a weight in that unit is shown and said: a
 * 47.5 kg lift reads "105 pounds", never "104.7" (QA 1 on #562). Said back, the phone converts it
 * and snaps it to the lift's own grid or plates (apply.ts liftWeight), so it lands on 47.5 again.
 */
export function convertWeight(weight: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return weight;
  const w = to === 'lb' ? kgToLb(weight) : lbToKg(weight);
  const step = weightStep(to);
  return Math.round(Math.round(w / step) * step * 100) / 100;
}

const clampWeight = (w: number) => (Number.isFinite(w) ? Math.max(0, Math.min(MAX_WEIGHT, w)) : 0);
const clampReps = (r: number) => (Number.isFinite(r) ? Math.max(0, Math.min(MAX_REPS, Math.round(r))) : 0);

/**
 * The remaining undone sets in the order the gym day offers them: from the current exercise
 * (activeSlot), each set in its card's order (nextUndoneSet), then what the rest bar's "Next" names
 * after it (nextSlotAfter), until nothing is left. Worked on a copy where each set is ticked in turn.
 * As on the screen, warm-ups never hold a lift: they're queued (first, in card order) only while
 * their lift has a working set left, so the unticked warm-ups of a lift whose working sets are all
 * done drop out of the queue. They stay in `exercises`, so a set named by its key can still be ticked.
 */
export function liveQueue(d: GymDraft): { slot: SlotId; row: number }[] {
  const out: { slot: SlotId; row: number }[] = [];
  let sim = d;
  const open = possibleSlots(d);
  const hasUndone = (x: GymDraft, s: SlotId) => workingSetLeft(x.exercises[s].sets);
  // The current exercise; with every required set done, a lift with an optional set left (as the
  // bar's "Next" would name it after its last set).
  let slot: SlotId | null = activeSlot(sim) ?? slotOrder(sim).find((s) => open.includes(s) && hasUndone(sim, s)) ?? null;
  // Every tick takes one undone set away, so this ends; the cap is a guard only.
  for (let guard = 0; slot !== null && guard < 200; guard++) {
    const sets = sim.exercises[slot].sets;
    const row = workingSetLeft(sets) ? nextUndoneSet(sets, -1) : null;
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
export function buildSnapshot(draft: GymDraft, input: SnapshotInput): LiveSnapshot | null {
  const { units, platesOf } = input;
  // Keys as publishDraft stores them (it stamps the same way first, so these are the stored ones).
  const d = stampLiveKeys(draft);
  const order = liveQueue(d)
    .filter((o) => liftKeyed(d, o.slot))
    .slice(0, LIVE_MAX_QUEUE);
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
    .filter((slot) => possibleSlots(d).includes(slot) && liftKeyed(d, slot))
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
