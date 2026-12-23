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
import { LIVE_ACCEPTS, LiveExerciseId, LiveSnapshot, LIVE_MAX_ADDED, LIVE_MAX_EXERCISES, LIVE_MAX_GROUPS, LIVE_MAX_QUEUE, LIVE_MAX_SETS_PER_EXERCISE, kgToLb, lbToKg, type LiveSetRef, type WeightUnit } from '@nokaru/shared';

import {
  activeSlot,
  addedRequired,
  currentAdded,
  liveAdded,
  nextSlotAfter,
  possibleSlots,
  requiredWorkingLeft,
  setWeight,
  slotOrder,
  startedNow,
  toggleSetDone,
  updateAdded,
  workingSetLeft,
  variantOfSet,
  withCarriedVariant,
  type DraftExercise,
  type DraftSet,
  type GymDraft,
  type LiftKey,
  type SlotDraft,
} from '../draft';
import { liftInfo, type SlotId } from '../library';
import { MAX_WEIGHT, weightStep } from '../plan';
import type { PlateSetup } from '../plates';
import { nextUndoneSet } from '../reveal';
import { groupOf } from '../supersets';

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

// --- lifts: plan slots and added lifts (mcp-voice-control.md §2) -------------------------------------

/**
 * A key of the day's own lifts, else an added lift's catalogue id: the built-in slots, or a custom
 * plan day's lifts (planDraft.ts draftSlots: the draft's `exercises`). Asked of the draft, never of the
 * built-in list: a plan lift such as `db-bench` read as a missing added lift crashed the gym day (QA 2
 * on #855). An added lift's id is never a key of the day (addLift, inSessionIds).
 */
export const isSlotKey = (d: Pick<GymDraft, 'exercises'>, key: LiftKey): key is SlotId => Object.prototype.hasOwnProperty.call(d.exercises, key);

/** Every lift with rows this session: the slots done here, then every added lift (a skipped one keeps its keys). */
function keyedLifts(d: GymDraft): LiftKey[] {
  return [...possibleSlots(d), ...(d.added ?? []).map((a) => a.id)];
}

/**
 * Added lifts held out of voice (Security and the PM on #790): a lift with a barbell tier note, on a
 * caution or refer day, whose note isn't answered on the phone yet (`tierNoted`). It's listed in the
 * snapshot's `exercises` with its sets (so end_workout counts them), but never queued or current, and
 * a command naming it is refused: voice can't get around the note.
 */
export function heldLifts(d: GymDraft, tier: string | null | undefined): Set<string> {
  if (tier !== 'caution' && tier !== 'refer') return new Set();
  return new Set(liveAdded(d).filter((a) => liftInfo(a.id)?.tierNote && !d.tierNoted?.includes(a.id)).map((a) => a.id));
}

/** The lifts a command may act on: the slots done here, then the added lifts done today (not skipped, not "not set up", not held). */
export function openLifts(d: GymDraft, held: ReadonlySet<string> = new Set()): LiftKey[] {
  return [...possibleSlots(d), ...liveAdded(d).filter((a) => !held.has(a.id)).map((a) => a.id)];
}

/** A lift's sets and weight: a slot's, or an added lift's (any, skipped too); null when there's none. */
export function liftOf(d: GymDraft, key: LiftKey): DraftExercise | null {
  if (isSlotKey(d, key)) return d.exercises[key] ?? null;
  return d.added?.find((a) => a.id === key) ?? null;
}

/** The lift as the snapshot names it: a slot's exercise (liveExerciseId), an added lift by its own id. */
export function liftExerciseId(d: GymDraft, key: LiftKey): string {
  if (isSlotKey(d, key)) return liveExerciseId(d.exercises[key], key);
  return LiveExerciseId.safeParse(key).success ? key : 'user';
}

/** The draft with a lift's rows replaced (`d` itself when there's no such lift). */
export function withLiftSets(d: GymDraft, key: LiftKey, sets: DraftSet[]): GymDraft {
  if (isSlotKey(d, key)) return { ...d, exercises: { ...d.exercises, [key]: { ...d.exercises[key], sets } } };
  return updateAdded(d, key, (a) => ({ ...a, sets }));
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
  let added: NonNullable<GymDraft['added']> | null = null;
  let used: NonNullable<NonNullable<GymDraft['live']>['used']> | null = null;
  for (const slot of keyedLifts(d)) {
    const x = liftOf(d, slot)!;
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
    if (isSlotKey(d, slot)) {
      exercises ??= { ...d.exercises };
      exercises[slot] = { ...(x as SlotDraft), sets };
    } else {
      added ??= [...(d.added ?? [])];
      added = added.map((a) => (a.id === slot ? { ...a, sets } : a));
    }
    used ??= { ...d.live?.used };
    used[slot] = [...taken].sort((a, b) => a - b);
  }
  if (!used) return d;
  return { ...d, ...(exercises ? { exercises } : {}), ...(added ? { added } : {}), live: { ...d.live, used } };
}

/** Every row of the lift has its key (else the lift is left out of the snapshot). */
export const liftKeyed = (d: GymDraft, slot: LiftKey): boolean => (liftOf(d, slot)?.sets ?? []).every((s) => s.liveKey !== undefined);

/** The set as the snapshot names it. */
export function liveRef(d: GymDraft, slot: LiftKey, row: number): LiveSetRef {
  return { exerciseId: liftExerciseId(d, slot), setIndex: liveSetIndex(liftOf(d, slot)!.sets, row) };
}

/**
 * The open set a live ref names, or null: a slot done this session whose exercise is the ref's (a
 * swap since, or a skipped slot, names none), with a row of that index. Two slots both reading as
 * `user` are told apart by the index; if both have it, it's ambiguous (null).
 */
export function findLiveSet(d: GymDraft, ref: LiveSetRef, held: ReadonlySet<string> = new Set()): { slot: LiftKey; row: number } | null {
  const found: { slot: LiftKey; row: number }[] = [];
  for (const slot of openLifts(d, held)) {
    const x = liftOf(d, slot)!;
    if (liftExerciseId(d, slot) !== ref.exerciseId) continue;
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
 * The lift with the latest ticked set (plan slots still in the session, and added lifts with
 * `withAdded`, not held), when it has a working set left; else null.
 */
function lastWorked(d: GymDraft, withAdded: boolean, held: ReadonlySet<string>): LiftKey | null {
  let best: { key: LiftKey; at: number } | null = null;
  const consider = (key: LiftKey) => {
    for (const x of liftOf(d, key)!.sets) {
      if (x.done && typeof x.doneAt === 'number' && (best === null || x.doneAt > best.at)) best = { key, at: x.doneAt };
    }
  };
  for (const slot of possibleSlots(d)) if (!held.has(slot)) consider(slot);
  if (withAdded) for (const a of liveAdded(d)) if (!held.has(a.id)) consider(a.id);
  const found = best as { key: LiftKey; at: number } | null;
  if (found === null || !workingSetLeft(liftOf(d, found.key)!.sets)) return null;
  // A superset's lift doesn't hold the queue: its rounds go through activeSlot (supersets.md §2)
  if (groupOf(d, found.key)) return null;
  // Put off (Do later) since its last tick: moved on from (QA 2 on #812)
  if (d.putOff?.slot === found.key && d.putOff.at >= found.at) return null;
  return found.key;
}

/**
 * The remaining undone sets in the order the gym day offers them: from the lift last worked on
 * while it has a set left (lastWorked), else the current exercise (activeSlot), each set in its card's order (nextUndoneSet), then what the rest bar's "Next" names
 * after it (nextSlotAfter), until nothing is left. Worked on a copy where each set is ticked in turn.
 * As on the screen, warm-ups never hold a lift: they're queued (first, in card order) only while
 * their lift has a working set left, so the unticked warm-ups of a lift whose working sets are all
 * done drop out of the queue. They stay in `exercises`, so a set named by its key can still be ticked.
 */
export function liveQueue(d: GymDraft, withAdded = true, held: ReadonlySet<string> = new Set()): { slot: LiftKey; row: number }[] {
  const out: { slot: LiftKey; row: number }[] = [];
  let sim = d;
  const open = possibleSlots(d);
  const hasUndone = (x: GymDraft, s: SlotId) => workingSetLeft(x.exercises[s].sets);
  const tick = (key: LiftKey, row: number) => {
    sim = withLiftSets(sim, key, toggleSetDone(liftOf(sim, key)!.sets, row, 0));
  };

  const walkPlan = () => {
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
      tick(s, row);
      slot = nextSlotAfter(sim, s, slotOrder(sim).indexOf(s));
    }
  };

  // Added lifts (mcp-voice-control.md §2) come after the plan's, in the order added, as the gym day
  // offers them (currentAdded): one with a required set left before one with only an optional set.
  const walkAdded = () => {
    if (!withAdded) return;
    const lifts = liveAdded(d).filter((a) => !held.has(a.id));
    const required = (id: string) => requiredWorkingLeft(liftOf(d, id)!.sets, addedRequired(d, id));
    const ordered = [...lifts.filter((a) => required(a.id)), ...lifts.filter((a) => !required(a.id))];
    for (const a of ordered) {
      for (let guard = 0; guard < 200; guard++) {
        const sets = liftOf(sim, a.id)!.sets;
        const row = workingSetLeft(sets) ? nextUndoneSet(sets, -1) : null;
        if (row === null) break;
        out.push({ slot: a.id, row });
        tick(a.id, row);
      }
    }
  };

  // The lift last worked on stays first while it has a set left: one with sets added past its
  // required ones (Add a set) keeps them next, as the walk below does after each of its sets. So
  // the "Next" the server reads off this queue after a set is what the next snapshot puts first,
  // and a log_set logs what was announced (QA 2 on #809; the PM: Option A). Skip moves on (a skipped
  // lift has no sets left), and so does a tick on another lift (that one is then the last worked).
  const last = lastWorked(d, withAdded, held);
  // Start now on another lift is moving on: that one is current, as the walk takes it after a set
  const chosen = startedNow(d);
  if (last !== null && (chosen === null || chosen === last)) {
    for (let guard = 0; guard < 200; guard++) {
      const sets = liftOf(sim, last)!.sets;
      const row = workingSetLeft(sets) ? nextUndoneSet(sets, -1) : null;
      if (row === null) break;
      out.push({ slot: last, row });
      tick(last, row);
    }
  }

  // With every plan lift's required sets done and an added lift up (the gym day's current card),
  // the added lifts come first and the plan's optional sets after them.
  if (withAdded && activeSlot(d) === null && currentAdded(d) !== null) {
    walkAdded();
    walkPlan();
  } else {
    walkPlan();
    walkAdded();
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
  /**
   * The server takes `accepts` (app-config `voiceControl`, mcp-voice-control.md §9): the snapshot
   * says which kinds this build applies, and lists the added lifts too. Without it, the plan's slots
   * only, as an older server's strict schema expects.
   */
  voiceControl?: boolean;
  /** Today's readiness tier: held lifts (heldLifts) stay out of the queue. */
  tier?: string | null;
  /**
   * The server takes `variant` (app-config `liveVariant`, mcp-live-gym.md §2): a mixed slot's set is
   * named and weighed as the variant the card shows. Off, the lift as before (an older server's strict
   * schema refuses `variant`), and voice logs it so (ApplyContext `variants`).
   */
  variants?: boolean;
  /**
   * The server takes a lift's own `unit` (app-config `liveLiftUnit`, mcp-live-gym.md §2a): each lift's
   * weights go out in the unit its card enters it in, unconverted, and say so; `current` and `next`
   * take their lift's. Off, every weight converted to `units` and no `unit`, as an older server expects.
   */
  liftUnit?: boolean;
  /**
   * The server takes `rate_set` (app-config `liveRateSet`, mcp-voice-control.md §13): `accepts` lists it,
   * and voice can rate a done working set. Off: not listed, as an older server's strict schema expects.
   */
  rateSet?: boolean;
  /**
   * The server takes `exercises[].group` (app-config `supersets`, supersets.md §4): each grouped
   * lift says its group's number (1-based, in the draft's group order). Off, no `group`, as an older
   * server's strict schema expects.
   */
  supersets?: boolean;
}

/** The unit the open card enters a lift in (its stepper's and plates' unit), or null when it isn't on the card. */
export const entryUnitOf = (d: GymDraft, key: LiftKey): WeightUnit | null => liftOf(d, key)?.unit ?? null;

/** The kinds this build applies beyond the first three (§2): fixed per build, never per lift. */
export const APP_ACCEPTS: LiveSnapshot['accepts'] = [...LIVE_ACCEPTS];

/** A grouped lift's `group` (1-based, the draft's group order), only when the server takes it. */
const groupField = (d: GymDraft, key: LiftKey, on: boolean): { group: number } | Record<string, never> => {
  if (!on) return {};
  const at = (d.groups ?? []).findIndex((g) => g.lifts.includes(key));
  return at >= 0 && at < LIVE_MAX_GROUPS ? { group: at + 1 } : {};
};

/** A plan slot's plates (an added lift has none). */
const platesFor = (d: GymDraft, platesOf: PlatesOf | undefined, key: LiftKey) => (isSlotKey(d, key) ? (platesOf?.(key) ?? null) : null);

/** One set's planned values as shown, in the user's unit. */
/**
 * A plan slot's lift as voice will log set `row` (mixed variants, owner feedback 2026-12-16): a set
 * with no variant of its own takes the last one used, with its weight (withCarriedVariant), as a tap
 * and apply.ts's set_done do. Anything else as it is.
 */
export function asLogged(d: GymDraft, key: LiftKey, row: number, variants = true): DraftExercise {
  const x = liftOf(d, key)!;
  if (!isSlotKey(d, key)) return x;
  if (variants) return withCarriedVariant(x as SlotDraft, row);
  // A server without `variant` names the lift: an undone set on another variant is said and logged as
  // the lift, at the lift's weight (QA 1 on #817), so what voice says is what's saved
  const s = x.sets[row];
  if (!s || s.done || s.warmup || !s.variant || s.variant === (x as SlotDraft).exercise) return x;
  const { variant: _v, weight: _w, adjusted: _a, ...plain } = s;
  return { ...x, sets: x.sets.map((o, i) => (i === row ? plain : o)) };
}

/**
 * The variant voice should name for set `row` (mcp-live-gym.md §2 `variant`): the one the card shows
 * for it when that isn't the lift the snapshot keys on; absent otherwise (and for a warm-up).
 */
export function liveVariant(d: GymDraft, key: LiftKey, row: number, variants = true): { variant: string } | Record<string, never> {
  if (!variants || !isSlotKey(d, key)) return {};
  const x = d.exercises[key];
  if (!x?.sets[row] || x.sets[row].warmup) return {};
  const v = variantOfSet(x, row);
  return v && v !== liftExerciseId(d, key) && v !== 'user' && LiveExerciseId.safeParse(v).success ? { variant: v } : {};
}

function planned(d: GymDraft, slot: LiftKey, row: number, units: WeightUnit, platesOf?: PlatesOf, variants = false, own = false) {
  const x = asLogged(d, slot, row, variants);
  const s = x.sets[row];
  // `own` (§2a): the weight in the lift's own unit, unconverted, as its card shows it
  return { reps: clampReps(s.reps), weight: clampWeight(convertWeight(setWeight(x, row, platesFor(d, platesOf, slot)), x.unit, own ? x.unit : units)) };
}

/** `{ unit }` for a lift when the server takes it (§2a), from the card's entry unit; else nothing. */
const unitField = (d: GymDraft, key: LiftKey, own: boolean): { unit: WeightUnit } | Record<string, never> => {
  const u = own ? entryUnitOf(d, key) : null;
  return u ? { unit: u } : {};
};

/**
 * The snapshot for the draft, or null when it doesn't pass the shared schema (it never should: the
 * values are clamped to its bounds and the lists cut to its lengths).
 */
export function buildSnapshot(draft: GymDraft, input: SnapshotInput): LiveSnapshot | null {
  const { units, platesOf } = input;
  const voice = input.voiceControl === true;
  const vars = input.variants === true;
  const own = input.liftUnit === true;
  // Keys as publishDraft stores them (it stamps the same way first, so these are the stored ones).
  const d = stampLiveKeys(draft);
  const order = liveQueue(d, voice, heldLifts(d, input.tier))
    .filter((o) => liftKeyed(d, o.slot))
    .slice(0, LIVE_MAX_QUEUE);
  const queue = order.map(({ slot, row }) => liveRef(d, slot, row));

  let current: LiveSnapshot['current'] = null;
  if (order.length > 0) {
    const { slot, row } = order[0];
    const sets = liftOf(d, slot)!.sets;
    const s = sets[row];
    const same = sets.filter((o) => o.warmup === s.warmup);
    current = {
      ...queue[0],
      // Mixed variants: voice names the variant the card shows (its weight is that set's, planned)
      ...liveVariant(d, slot, row, vars),
      warmup: s.warmup,
      setNo: Math.min(LIVE_MAX_SETS_PER_EXERCISE, same.indexOf(s) + 1),
      setsInExercise: Math.min(LIVE_MAX_SETS_PER_EXERCISE, Math.max(1, same.length)),
      ...planned(d, slot, row, units, platesOf, vars, own),
      ...unitField(d, slot, own),
    };
  }

  // The next exercise: the first queued set of another lift, with that lift's queued working sets.
  let next: LiveSnapshot['next'] = null;
  const other = order.find((o) => o.slot !== order[0]?.slot);
  if (other) {
    const rest = order.filter((o) => o.slot === other.slot);
    const working = rest.filter((o) => !liftOf(d, o.slot)!.sets[o.row].warmup);
    const head = working[0] ?? rest[0];
    next = {
      exerciseId: liftExerciseId(d, other.slot),
      ...liveVariant(d, head.slot, head.row, vars),
      sets: Math.min(LIVE_MAX_SETS_PER_EXERCISE, Math.max(1, working.length)),
      ...planned(d, head.slot, head.row, units, platesOf, vars, own),
      ...unitField(d, head.slot, own),
    };
  }

  const rest = d.rest && d.rest.endAt > input.now ? new Date(d.rest.endAt).toISOString() : null;

  const listed: LiftKey[] = [
    ...slotOrder(d).filter((slot) => possibleSlots(d).includes(slot)),
    // Every added lift, a skipped or "not set up" one too, so voice can say so (§2)
    ...(voice ? (d.added ?? []).map((a) => a.id) : []),
  ];
  const exercises = listed
    .filter((key) => liftKeyed(d, key))
    .slice(0, LIVE_MAX_EXERCISES)
    .map((key) => {
      const x = liftOf(d, key)!;
      const a = isSlotKey(d, key) ? null : d.added!.find((o) => o.id === key)!;
      // The variant its next working set is done as (mixed variants), when that isn't the lift
      const upNext = x.sets.findIndex((s) => !s.done && !s.warmup);
      return {
        exerciseId: liftExerciseId(d, key),
        ...(upNext >= 0 ? liveVariant(d, key, upNext, vars) : {}),
        sets: x.sets.slice(0, LIVE_MAX_SETS_PER_EXERCISE).map((s, row) => ({
          setIndex: liveSetIndex(x.sets, row),
          warmup: s.warmup,
          ...planned(d, key, row, units, platesOf, vars, own),
          done: s.done,
        })),
        ...unitField(d, key, own),
        ...groupField(d, key, input.supersets === true),
        ...(a ? { added: true as const } : {}),
        ...(a?.skipped ? { skipped: true as const } : {}),
        ...(a?.notSetUp ? { notSetUp: true as const } : {}),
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
    // `rate_set` (mcp-voice-control.md §13) only to a server that takes it: an older one's strict schema refuses it
    ...(voice ? { accepts: input.rateSet ? [...APP_ACCEPTS!, 'rate_set' as const] : APP_ACCEPTS, added: Math.min(LIVE_MAX_ADDED, d.added?.length ?? 0) } : {}),
    // A custom plan's day (training-plans.md §8, mcp-voice-control.md §2): its lifts are the day's
    // (every entry without `added`), not the built-in slots. Only a plan draft has one, and only an
    // app that saw `trainingPlans` makes plan drafts.
    ...(d.plan ? { customPlan: true as const } : {}),
  });
  return parsed.success ? parsed.data : null;
}

/** The snapshot's content without its version: two equal keys need no new publish. */
export function snapshotKey(s: LiveSnapshot): string {
  const { version: _v, ...rest } = s;
  return JSON.stringify(rest);
}
