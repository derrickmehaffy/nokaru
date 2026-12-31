import { createHash } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import type { AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { localDateOf } from '../shared/dates';
import { SLOTS } from '../shared/gym/equipment';
import { exerciseLoad, isCatalogLift } from '../shared/gym/library';
import { implausibleSet } from '../shared/gym/live';
import { isPlanLift } from '../shared/gym/plans';
import { LocalDate, MAX_SETS, SESSION_SUPERSETS_MAX, SlotOutcomes, WorkoutSet, pruneSupersets, type SessionSuperset, type SetEffort, type SetTag } from '../shared/schemas';
import { allows, connectorOf, effectiveAreas, type Areas } from './mcp-areas';
import { libraryName } from './mcp-live';
import { MAX_DAYS_BACK, timezoneOf } from './mcp-write';
import { acquireLocalLock, rowLockKey, sharedLockInTransaction } from './owner-lock';

/**
 * Editing a finished gym session's sets through the connector (docs/contracts/mcp-past-sets.md):
 * `add_past_set`, `update_past_set` and `remove_past_set`, the app's History › Edit sets on one set
 * at a time. Each one, for the grant's own user only:
 * 1. finds the session (by `documentId`, or the one session on a date), the caller's own, live,
 *    finished and at most 30 days back; anything else is the one "No such session.";
 * 2. under the session's arrays lock (the app's PUT of `sets` and its heart-rate patches take the
 *    same one) and the user's edit lock, in one transaction: answers a repeated `clientId`, applies
 *    the edit to the stored `sets` as the app's `editedSets` does, checks the result with the shared
 *    schema, writes it through the Document Service (so `updatedAt` moves and phones pull it) and
 *    writes the change row (`type: workout_set`, the sets before as its snapshot).
 * Unlikely numbers, and every remove, answer `needs_confirmation` and write nothing.
 * §7 (#1195): `change_past_lift` and `add_past_lift` make one exercise another lift, or add a lift
 * with its sets, under the same rules.
 */

const SESSION = 'api::workout-session.workout-session';
const CHANGE = 'api::mcp-change.mcp-change';
const CHANGE_TYPE = 'workout_set';

export const NO_SUCH_SESSION = 'No such session.';
/**
 * A fingerprint of a session's sets with each set's `hr` left out (mcp-past-sets.md §4): the same
 * sets, in the same order with the same fields, give the same string, whatever key order they were
 * stored in, and a field set to null reads as absent. A heart-rate read never changes it.
 */
export function setsFingerprint(sets: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as object)
          .filter((k) => k !== 'hr' && (v as Record<string, unknown>)[k] !== undefined && (v as Record<string, unknown>)[k] !== null)
          .sort()
          .map((k) => [k, sorted((v as Record<string, unknown>)[k])])
      );
    }
    return v ?? null;
  };
  return createHash('sha256')
    .update(JSON.stringify(sorted(Array.isArray(sets) ? sets : [])))
    .digest('hex');
}

/**
 * §7c (Security on #1197): a fingerprint of a session's `slots` and `supersets` (null when not an
 * array), the same way as the sets'. A lift tool's row is undoable only while it still matches.
 */
export const arraysFingerprint = (slots: unknown, supersets: unknown): string => setsFingerprint([Array.isArray(slots) ? slots : null, Array.isArray(supersets) ? supersets : null]);

/** One user's past-set edits and their undo take this lock (before the session's arrays lock). */
export const pastSetUserLock = (userId: number) => `mcp-write:${CHANGE_TYPE}:${userId}`;
const TAKEN = 'That clientId was already used. Send a new one; nothing was saved.';
const notAllowed = () => new ToolError('Not allowed: this connection can’t change workouts. The user can allow it in the app, under Settings › Claude access.', 'not_allowed');

type Unit = 'lb' | 'kg';
/** A stored set, as the shared schema reads it. */
export type PastSet = WorkoutSet;

export interface PastSetTarget {
  clientId: string;
  sessionId?: string;
  date?: string;
  /** The lift done, as list_workouts shows it: `swapId`, else `exerciseId`. */
  exercise: string;
  confirm?: boolean;
}
export interface AddPastSetInput extends PastSetTarget {
  /** 1-based among the exercise's sets of the same kind; absent: after the last. */
  set?: number;
  warmup?: boolean;
  reps: number;
  weight?: number;
  unit?: Unit;
  /** #950: how it felt, and a drop or to-failure tag (never on a warm-up). */
  effort?: SetEffort;
  tag?: SetTag;
}
export interface UpdatePastSetInput extends PastSetTarget {
  set: number;
  warmup?: boolean;
  reps?: number;
  weight?: number;
  unit?: Unit;
  /** #950: null clears it; left out keeps it. Never on a warm-up. */
  effort?: SetEffort | null;
  tag?: SetTag | null;
}
export interface RemovePastSetInput extends PastSetTarget {
  set: number;
  warmup?: boolean;
}
/** §7a: every set of `exercise` becomes `newExercise`. */
export interface ChangePastLiftInput extends PastSetTarget {
  newExercise: string;
  /** 0.1–10: every set's weight times this, rounded to 0.01. */
  weightFactor?: number;
}
/** §7b: one sent set of an added lift. */
export interface PastLiftSet {
  reps: number;
  weight?: number;
  warmup?: boolean;
  effort?: SetEffort;
  tag?: SetTag;
}
/** §7b: `exercise` is the lift to add. */
export interface AddPastLiftInput extends PastSetTarget {
  sets: PastLiftSet[];
  unit?: Unit;
  /** An exercise of the session (as list_workouts shows it) to group the new lift with. */
  groupWith?: string;
}

/** What each tool answers; the tool turns `sets` into list_workouts' exercise shape. */
export interface PastSetAnswer {
  say: string;
  status: 'saved' | 'needs_confirmation';
  sessionId: string;
  date: string;
  /** The exercise edited (the lift done). */
  exercise: string;
  /** Its sets as stored now (after the edit, or as they are when nothing was written), in order. */
  sets: PastSet[];
}

export interface PastSetWriters {
  addPastSet(input: AddPastSetInput): Promise<PastSetAnswer>;
  updatePastSet(input: UpdatePastSetInput): Promise<PastSetAnswer>;
  removePastSet(input: RemovePastSetInput): Promise<PastSetAnswer>;
  changePastLift(input: ChangePastLiftInput): Promise<PastSetAnswer>;
  addPastLift(input: AddPastLiftInput): Promise<PastSetAnswer>;
}

/** Which writer each tool gets: only its own. */
export const PAST_SET_TOOL_WRITERS = {
  add_past_set: 'addPastSet',
  update_past_set: 'updatePastSet',
  remove_past_set: 'removePastSet',
  change_past_lift: 'changePastLift',
  add_past_lift: 'addPastLift',
} as const satisfies Record<string, keyof PastSetWriters>;
type PastSetTool = keyof typeof PAST_SET_TOOL_WRITERS;

// ——— Words: the library's names, never the user's text ———

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const objectName = (id: string) => {
  const name = libraryName(id);
  return name ? lowerFirst(name) : 'this exercise';
};
const unitWord = (unit: Unit, n: number) => (unit === 'lb' ? (n === 1 ? 'pound' : 'pounds') : n === 1 ? 'kilogram' : 'kilograms');
const numText = (n: number) => String(Math.round(n * 100) / 100);
/** "8 at 60 pounds", or on an assisted lift (#1125: the weight is help) "8 with 40 pounds of help". */
const setPhrase = (reps: number | null, weight: number, unit: Unit, help = false) => {
  const r = reps === null ? 'not done' : `${reps}`;
  return weight > 0 ? `${r} ${help ? 'with' : 'at'} ${numText(weight)} ${unitWord(unit, weight)}${help ? ' of help' : ''}` : reps === null ? r : `${reps} ${reps === 1 ? 'rep' : 'reps'}`;
};
/** #1125: the set's lift (its swap when there is one) is assisted. */
const helpOf = (s: { exerciseId: string; swapId?: string | null }) => exerciseLoad(s.swapId ?? s.exerciseId) === 'assisted';
const setName = (warmup: boolean, n: number) => (warmup ? `warm-up ${n}` : `set ${n}`);

// ——— The edit, on the stored array (the app's editedSets) ———

const doneIdOf = (s: PastSet) => s.swapId ?? s.exerciseId;
const toUnit = (weight: number, from: Unit, to: Unit) => (from === to ? weight : from === 'kg' ? weight / 0.45359237 : weight * 0.45359237);

/** The exercise's sets of one kind (working, or warm-ups), in the order list_workouts lists them. */
const ofKind = (sets: readonly PastSet[], exercise: string, warmup: boolean) =>
  sets.filter((s) => doneIdOf(s) === exercise && s.warmup === warmup).sort((a, b) => a.setIndex - b.setIndex);
const exerciseSets = (sets: readonly PastSet[], exercise: string) => sets.filter((s) => doneIdOf(s) === exercise).sort((a, b) => a.setIndex - b.setIndex);

/**
 * The nearest other set of the same kind (above, else below): the weight an entry is checked
 * against. A drop-tagged set is never the reference (QA 3 on #1045, as rules.ts `working()` leaves
 * it out), so the sets after a drop set are still checked against the working weight.
 */
const referenceOf = (kind: readonly PastSet[], at: number): PastSet | null => {
  for (let i = at - 1; i >= 0; i--) if (kind[i]?.tag !== 'drop') return kind[i];
  for (let i = at; i < kind.length; i++) if (kind[i]?.tag !== 'drop') return kind[i];
  return null;
};

/** `log_set`'s check (mcp-past-sets.md §3), against `ref` converted to `unit`; reps only without one. */
const unlikely = (reps: number, weight: number, unit: Unit, ref: PastSet | null, drop = false, assisted = false) =>
  implausibleSet({ reps, weight, plannedWeight: ref ? toUnit(ref.weight, ref.unit, unit) : 0, drop, assisted }) !== null;

/** Parses the stored sets; a row whose sets don't all parse can't be edited safely (SEC-035). */
function storedSets(raw: unknown): PastSet[] {
  if (!Array.isArray(raw)) return [];
  const out: PastSet[] = [];
  for (const item of raw) {
    const parsed = WorkoutSet.safeParse(item);
    if (!parsed.success) throw new ToolError('This session can’t be edited here. Edit it in the app. Nothing was saved.');
    // Keep the stored object as it is (a key the schema doesn't know stays), with the parsed fields
    out.push({ ...(item as object), ...parsed.data } as PastSet);
  }
  return out;
}

/** The whole new array, checked as the app's PUT is (WorkoutSet, at most MAX_SETS). */
function checked(sets: PastSet[]): PastSet[] {
  if (sets.length > MAX_SETS) throw new ToolError(`A session holds at most ${MAX_SETS} sets. Nothing was saved.`);
  for (const s of sets) if (!WorkoutSet.safeParse(s).success) throw new ToolError('That set isn’t valid. Nothing was saved.');
  return sets;
}

type Session = { id: number; documentId: string; localDate: string; endedAt: string | Date | null; sets: unknown; updatedAt: string | Date; setsRev?: number | null; supersets?: unknown; slots?: unknown };

/**
 * What an edit touched, for "Recent changes by Claude" (mcp-past-sets.md §4): ids only, never a
 * number. `exerciseId` is the stored set's own (the slot, or an added lift's id), `setIndex` the
 * set's own after an add or update, and its old one for a remove.
 */
export interface PastSetTouched {
  action: 'add' | 'update' | 'remove';
  exerciseId: string;
  setIndex: number;
  warmup: boolean;
}

/** §7c: what a lift tool did, ids only (library lift ids; `from` null for an add). */
export interface PastLiftTouched {
  action: 'change' | 'add';
  from: string | null;
  to: string;
}

type Plan =
  | { kind: 'ask'; say: string }
  | {
      kind: 'write';
      sets: PastSet[];
      say: string;
      /** The set a set tool touched; a lift tool records `lift` instead. */
      touched?: PastSetTouched;
      lift?: PastLiftTouched;
      /** §7: the session's new `slots` and `supersets`, when the edit changes them. */
      slots?: unknown[];
      supersets?: SessionSuperset[];
      /** The exercise the answer shows, when not the input's (a changed lift). */
      exercise?: string;
    }
  | { kind: 'refuse'; message: string };

function planAdd(sets: PastSet[], input: AddPastSetInput, endedAt: string): Plan {
  const warmup = input.warmup === true;
  const all = exerciseSets(sets, input.exercise);
  if (all.length === 0) return { kind: 'refuse', message: 'That session has no such exercise. Nothing was saved.' };
  const kind = ofKind(sets, input.exercise, warmup);
  const position = input.set ?? kind.length + 1;
  if (!Number.isInteger(position) || position < 1 || position > kind.length + 1) return { kind: 'refuse', message: `There’s no ${setName(warmup, position)} to add before. Nothing was saved.` };
  const before = kind[position - 1] ?? null;
  // The neighbouring set: its slot, swap, unit and weight are the new set's defaults
  const near = before ?? kind[kind.length - 1] ?? all[all.length - 1];
  const unit = input.unit ?? near.unit;
  const weight = input.weight ?? toUnit(near.weight, near.unit, unit);
  // #1033: a drop set below its neighbour is expected, not asked about
  if (input.confirm !== true && unlikely(input.reps, weight, unit, referenceOf(kind, position - 1), !warmup && input.tag === 'drop', helpOf(near))) {
    return { kind: 'ask', say: `Add ${setName(warmup, position)} to ${objectName(input.exercise)}${helpOf(near) ? ':' : ' with'} ${setPhrase(input.reps, weight, unit, helpOf(near))}? Ask the user, then call again with confirm.` };
  }
  // Where it goes: before the set at `position`; a warm-up added last goes before the working sets
  // that follow the warm-ups (warm-ups come first, as the app lists them); a working set added last
  // goes after everything
  const lastOfKind = kind[kind.length - 1];
  const insertBefore = before ?? (warmup ? (all.find((s) => !s.warmup && s.setIndex > (lastOfKind?.setIndex ?? -1)) ?? null) : null);
  const slot = insertBefore?.exerciseId ?? near.exerciseId;
  let setIndex: number;
  let shifted = sets;
  if (insertBefore) {
    // It takes that set's index, and every set of the slot at or above it moves up one
    setIndex = insertBefore.setIndex;
    shifted = sets.map((s) => (s.exerciseId === slot && s.setIndex >= setIndex ? { ...s, setIndex: s.setIndex + 1 } : s));
  } else {
    setIndex = Math.max(...sets.filter((s) => s.exerciseId === slot).map((s) => s.setIndex)) + 1;
  }
  if (shifted.some((s) => s.setIndex > MAX_SETS - 1) || setIndex > MAX_SETS - 1) return { kind: 'refuse', message: 'That exercise already has as many sets as a session can hold. Nothing was saved.' };
  const made: PastSet = {
    exerciseId: slot,
    ...(near.swapId ? { swapId: near.swapId } : {}),
    setIndex,
    warmup,
    weight: Math.round(weight * 100) / 100,
    unit,
    reps: input.reps,
    done: true,
    doneAt: endedAt,
    hr: null,
    // #950: a warm-up carries neither (the server's set rules clear them too)
    ...(!warmup && input.effort ? { effort: input.effort } : {}),
    ...(!warmup && input.tag ? { tag: input.tag } : {}),
  } as PastSet;
  // In the array where the app would show it: before the set it goes before, else after the exercise's last
  const anchor = insertBefore ? sets.indexOf(insertBefore) : sets.indexOf(all[all.length - 1]) + 1;
  const out = [...shifted.slice(0, anchor), made, ...shifted.slice(anchor)];
  return {
    kind: 'write',
    sets: checked(out),
    say: `Added ${setName(warmup, position)} to ${objectName(input.exercise)}: ${setPhrase(made.reps, made.weight, unit, helpOf(made))}.`,
    touched: { action: 'add', exerciseId: made.exerciseId, setIndex: made.setIndex, warmup },
  };
}

/** The set `n` of its kind, or a refusal. */
function pick(sets: PastSet[], input: { exercise: string; set: number; warmup?: boolean }): { target: PastSet; kind: PastSet[]; at: number } | { message: string } {
  const warmup = input.warmup === true;
  if (exerciseSets(sets, input.exercise).length === 0) return { message: 'That session has no such exercise. Nothing was saved.' };
  const kind = ofKind(sets, input.exercise, warmup);
  const at = input.set - 1;
  if (!Number.isInteger(input.set) || at < 0 || at >= kind.length) return { message: `That exercise has no ${setName(warmup, input.set)} in that session. Nothing was saved.` };
  return { target: kind[at], kind, at };
}

function planUpdate(sets: PastSet[], input: UpdatePastSetInput, endedAt: string): Plan {
  const marks = input.effort !== undefined || input.tag !== undefined;
  if (input.reps === undefined && input.weight === undefined && !marks) return { kind: 'refuse', message: 'Send reps, weight, effort or a tag. Nothing was saved.' };
  const found = pick(sets, input);
  if ('message' in found) return { kind: 'refuse', message: found.message };
  const { target, kind, at } = found;
  const unit = input.unit ?? target.unit;
  const weight = input.weight ?? toUnit(target.weight, target.unit, unit);
  const reps = input.reps ?? target.reps;
  const name = setName(target.warmup, input.set);
  // A new weight is checked against the nearest other set of its kind; without one, only the reps
  const ref = input.weight === undefined ? null : referenceOf(kind.filter((s) => s !== target), at);
  // #1033: the set as it will be (a tag sent, else the stored one): a drop set's lower weight isn't asked about
  const drop = (input.tag !== undefined ? input.tag : target.tag) === 'drop';
  if (input.confirm !== true && reps !== null && unlikely(reps, weight, unit, ref, drop, helpOf(target))) {
    return { kind: 'ask', say: `Change ${name} of ${objectName(input.exercise)} to ${setPhrase(reps, weight, unit, helpOf(target))}? Ask the user, then call again with confirm.` };
  }
  if (marks && target.warmup) return { kind: 'refuse', message: 'A warm-up has no effort or tag. Nothing was saved.' };
  const changed: PastSet = { ...target, weight: Math.round(weight * 100) / 100, unit };
  if (input.reps !== undefined) {
    changed.reps = input.reps;
    // Reps on a set that wasn't done tick it, as the edit's done toggle does
    if (!target.done) Object.assign(changed, { done: true, doneAt: endedAt });
  }
  // #950: null clears; effort needs a done set (the server's rule), so it's refused on one that isn't
  if (input.effort !== undefined && input.effort !== null && !changed.done) return { kind: 'refuse', message: 'Only a done set has an effort. Send its reps too. Nothing was saved.' };
  for (const key of ['effort', 'tag'] as const) {
    if (input[key] === null) delete (changed as Record<string, unknown>)[key];
    else if (input[key] !== undefined) (changed as Record<string, unknown>)[key] = input[key];
  }
  const out = sets.map((s) => (s === target ? changed : s));
  return {
    kind: 'write',
    sets: checked(out),
    say: `Changed ${name} of ${objectName(input.exercise)} to ${setPhrase(changed.reps, changed.weight, unit, helpOf(changed))}.`,
    touched: { action: 'update', exerciseId: changed.exerciseId, setIndex: changed.setIndex, warmup: changed.warmup },
  };
}

function planRemove(sets: PastSet[], input: RemovePastSetInput): Plan {
  const found = pick(sets, input);
  if ('message' in found) return { kind: 'refuse', message: found.message };
  const { target } = found;
  const name = setName(target.warmup, input.set);
  // The app's canRemove: a slot keeps at least one set
  if (sets.filter((s) => s.exerciseId === target.exerciseId).length <= 1) return { kind: 'refuse', message: 'That’s the exercise’s only set, so it stays. The user can change the session in the app. Nothing was saved.' };
  if (input.confirm !== true) return { kind: 'ask', say: `Remove ${name} of ${objectName(input.exercise)} (${setPhrase(target.reps, target.weight, target.unit, helpOf(target))})? Ask the user, then call again with confirm.` };
  return {
    kind: 'write',
    sets: checked(sets.filter((s) => s !== target)),
    say: `Removed ${name} of ${objectName(input.exercise)}.`,
    touched: { action: 'remove', exerciseId: target.exerciseId, setIndex: target.setIndex, warmup: target.warmup },
  };
}

// ——— §7: changing or adding a lift ———

const setsWord = (n: number) => (n === 1 ? '1 set' : `${n} sets`);
type SlotLike = { exerciseId?: unknown; added?: unknown; order?: unknown };
const slotsOf = (session: Session): SlotLike[] | null => (Array.isArray(session.slots) ? (session.slots as SlotLike[]) : null);
const isPlanSlotId = (id: string) => (SLOTS as readonly string[]).includes(id);
const NOT_HERE = 'This session can’t be edited here. Edit it in the app. Nothing was saved.';

/** §7a: every set of the exercise becomes the new lift (a plan slot's swap, or an added lift renamed). */
function planChangeLift(sets: PastSet[], input: ChangePastLiftInput, session: Session): Plan {
  const all = exerciseSets(sets, input.exercise);
  if (all.length === 0) return { kind: 'refuse', message: 'That session has no such exercise. Nothing was saved.' };
  const to = input.newExercise;
  if (!isPlanLift(to)) return { kind: 'refuse', message: 'newExercise must be a lift in the Nokaru library. Nothing was saved.' };
  if (to === input.exercise) return { kind: 'refuse', message: 'That exercise is already that lift. Nothing was saved.' };
  if (sets.some((s) => doneIdOf(s) === to)) return { kind: 'refuse', message: 'That session already has that lift. Change its sets with update_past_set instead. Nothing was saved.' };
  const slot = all[0].exerciseId;
  if (all.some((s) => s.exerciseId !== slot)) return { kind: 'refuse', message: 'Change this session in the app. Nothing was saved.' };
  const slots = slotsOf(session);
  const added = all.every((s) => !s.swapId) && (slots?.some((e) => e?.exerciseId === slot && e?.added === true) ?? false);
  if (added && (!isCatalogLift(to) || isPlanSlotId(to) || slots!.some((e) => e?.exerciseId === to))) {
    return { kind: 'refuse', message: 'A lift added to a session can only become a library lift that isn’t one of the plan’s lifts and isn’t in the session yet. Nothing was saved.' };
  }
  const factor = input.weightFactor;
  const loadsDiffer = exerciseLoad(input.exercise) !== exerciseLoad(to);
  const weighted = all.some((s) => s.weight > 0);
  const oddFactor = factor !== undefined && (factor < 0.4 || factor > 2.5);
  // QA 3 on #1197: a weight the cap can't hold is refused before any question
  if (factor !== undefined && all.some((s) => Math.round(s.weight * factor * 100) / 100 > 2000)) return { kind: 'refuse', message: 'With that factor a weight would be over 2000. Nothing was saved.' };
  const from = objectName(input.exercise);
  const toName = objectName(to);
  if (input.confirm !== true && ((loadsDiffer && weighted) || oddFactor)) {
    const times = factor !== undefined ? ` with every weight times ${numText(factor)}` : '';
    const meaning = loadsDiffer && weighted ? ` The weights mean something different on ${toName}${exerciseLoad(to) === 'assisted' ? ' (there the weight is help)' : exerciseLoad(input.exercise) === 'assisted' ? ' (on the old lift the weight was help)' : ''}.` : '';
    return { kind: 'ask', say: `Change ${from} to ${toName} (${setsWord(all.length)})${times}?${meaning} Ask the user, then call again with confirm.` };
  }
  const touched = new Set(all);
  const out = sets.map((s) => {
    if (!touched.has(s)) return s;
    const next: PastSet = { ...s, ...(factor !== undefined ? { weight: Math.round(s.weight * factor * 100) / 100 } : {}) };
    if (added) next.exerciseId = to;
    else if (to === slot) delete (next as { swapId?: string | null }).swapId;
    else next.swapId = to;
    return next;
  });
  const rename = (id: unknown) => (id === slot ? to : id);
  return {
    kind: 'write',
    sets: checked(out),
    say: `Changed ${from} to ${toName} (${setsWord(all.length)}).`,
    lift: { action: 'change', from: input.exercise, to },
    exercise: to,
    ...(added
      ? {
          slots: slots!.map((e) => (e?.exerciseId === slot ? { ...e, exerciseId: to } : e)),
          supersets: Array.isArray(session.supersets) ? pruneSupersets((session.supersets as Array<{ exerciseIds?: unknown[] }>).map((g) => ({ ...g, exerciseIds: Array.isArray(g?.exerciseIds) ? g.exerciseIds.map(rename) : g?.exerciseIds })), out) : undefined,
        }
      : {}),
  };
}

/** §7b: a catalogue lift the session doesn't have, with its sets, its slots entry and an optional group. */
function planAddLift(sets: PastSet[], input: AddPastLiftInput, endedAt: string, session: Session): Plan {
  const id = input.exercise;
  if (!isCatalogLift(id) || isPlanSlotId(id)) return { kind: 'refuse', message: 'Add a lift from the Nokaru library that isn’t one of the plan’s lifts. Nothing was saved.' };
  const slots = slotsOf(session);
  if (sets.some((s) => s.exerciseId === id || s.swapId === id) || slots?.some((e) => e?.exerciseId === id)) {
    return { kind: 'refuse', message: 'That session already has that lift. Add sets with add_past_set instead. Nothing was saved.' };
  }
  if (!input.sets.some((x) => x.warmup !== true)) return { kind: 'refuse', message: 'Send at least one working set. Nothing was saved.' };
  if (input.sets.some((x) => x.warmup === true && (x.effort !== undefined || x.tag !== undefined))) return { kind: 'refuse', message: 'A warm-up has no effort or tag. Nothing was saved.' };
  const unit: Unit | undefined = input.unit ?? sets[sets.length - 1]?.unit;
  if (!unit && input.sets.some((x) => (x.weight ?? 0) > 0)) return { kind: 'refuse', message: 'Send unit (lb or kg). Nothing was saved.' };
  const u: Unit = unit ?? 'lb';
  const help = exerciseLoad(id) === 'assisted';
  // Warm-ups first, then the working sets, each in the order sent; setIndex from 0
  const ordered = [...input.sets.filter((x) => x.warmup === true), ...input.sets.filter((x) => x.warmup !== true)];
  const made: PastSet[] = ordered.map(
    (x, i) =>
      ({
        exerciseId: id,
        setIndex: i,
        warmup: x.warmup === true,
        weight: Math.round((x.weight ?? 0) * 100) / 100,
        unit: u,
        reps: x.reps,
        done: true,
        doneAt: endedAt,
        hr: null,
        ...(x.effort ? { effort: x.effort } : {}),
        ...(x.tag ? { tag: x.tag } : {}),
      }) as PastSet
  );
  // §3: each set against the nearest earlier one of its kind that isn't a drop set; the first only on reps
  if (input.confirm !== true) {
    const odd = made.some((m, i) => {
      const kind = made.slice(0, i).filter((p) => p.warmup === m.warmup);
      return unlikely(m.reps!, m.weight, u, referenceOf(kind, kind.length), !m.warmup && m.tag === 'drop', help);
    });
    if (odd) return { kind: 'ask', say: `Add ${objectName(id)} with ${setsWord(made.length)}: ${made.map((m) => setPhrase(m.reps, m.weight, u, help)).join(', ')}? Ask the user, then call again with confirm.` };
  }
  const out = checked([...sets, ...made]);
  let supersets: SessionSuperset[] | undefined;
  let groupedWith = '';
  if (input.groupWith !== undefined) {
    const theirs = exerciseSets(sets, input.groupWith);
    if (theirs.length === 0) return { kind: 'refuse', message: 'That session has no such exercise to group with. Nothing was saved.' };
    const other = theirs[0].exerciseId;
    if (!sets.some((s) => s.exerciseId === other && s.done && !s.warmup)) return { kind: 'refuse', message: 'That exercise has no done working set to group with. Nothing was saved.' };
    const groups = pruneSupersets(session.supersets, out);
    const g = groups.find((x) => x.exerciseIds.includes(other));
    if (g && g.exerciseIds.length >= 3) return { kind: 'refuse', message: 'That group already has three lifts. Nothing was saved.' };
    if (!g && groups.length >= SESSION_SUPERSETS_MAX) return { kind: 'refuse', message: `A session holds at most ${SESSION_SUPERSETS_MAX} groups. Nothing was saved.` };
    supersets = g ? groups.map((x) => (x === g ? { exerciseIds: [...x.exerciseIds, id] } : x)) : [...groups, { exerciseIds: [other, id] }];
    groupedWith = `, grouped with ${objectName(input.groupWith)}`;
  }
  let nextSlots: unknown[] | undefined;
  if (slots) {
    const order = Math.max(0, ...slots.map((e) => (typeof e?.order === 'number' ? e.order : 0))) + 1;
    nextSlots = [...slots, { exerciseId: id, added: true, outcome: 'done', order }];
    if (!SlotOutcomes.safeParse(nextSlots).success) return { kind: 'refuse', message: slots.length >= 20 || order > 20 ? 'That session already has as many lifts as it can hold. Nothing was saved.' : NOT_HERE };
  }
  return {
    kind: 'write',
    sets: out,
    say: `Added ${objectName(id)} with ${setsWord(made.length)}${groupedWith}.`,
    lift: { action: 'add', from: null, to: id },
    ...(nextSlots ? { slots: nextSlots } : {}),
    ...(supersets ? { supersets } : {}),
  };
}

// ——— The writers ———

const shiftDate = (localDate: string, days: number): string => new Date(Date.parse(`${localDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
const SESSION_SELECT = ['id', 'documentId', 'localDate', 'endedAt', 'sets', 'updatedAt', 'setsRev', 'supersets', 'slots'];

function writersOf(strapi: Core.Strapi, grant: AccessGrant, areas: Areas, now: () => Date): PastSetWriters {
  const must = () => {
    if (!allows(areas, 'gym', 'write')) throw notAllowed();
  };
  const ownWhere = (extra: Record<string, unknown>) => ({ $and: [{ owner: { id: grant.userId } }, { deletedAt: null }, extra] });
  /** Health Connect numbers only with that area, as every connector read (lib/owned.ts). */
  const shown = (sets: PastSet[]): PastSet[] => (allows(areas, 'health_connect', 'read') ? sets : sets.map((s) => ({ ...s, hr: null })));

  /** The session the call names: the caller's own, live, finished, at most 30 days back; else NO_SUCH_SESSION. */
  async function find(input: PastSetTarget): Promise<Session> {
    const byId = typeof input.sessionId === 'string';
    const byDate = typeof input.date === 'string';
    if (byId === byDate) throw new ToolError('Send either sessionId (from list_workouts) or date. Nothing was saved.');
    const timezone = await timezoneOf(strapi, grant);
    const oldest = shiftDate(localDateOf(now(), timezone), -MAX_DAYS_BACK);
    let rows: Session[];
    if (byId) {
      if (input.sessionId!.length < 1 || input.sessionId!.length > 64) throw new ToolError(NO_SUCH_SESSION, 'not_found');
      rows = (await strapi.db.query(SESSION).findMany({ select: SESSION_SELECT, where: ownWhere({ documentId: input.sessionId }), limit: 1 })) as Session[];
    } else {
      if (!LocalDate.safeParse(input.date).success) throw new ToolError('The date must be a real date as YYYY-MM-DD.');
      rows = (await strapi.db.query(SESSION).findMany({ select: SESSION_SELECT, where: ownWhere({ localDate: input.date, endedAt: { $notNull: true } }), limit: 2 })) as Session[];
      if (rows.length > 1) throw new ToolError(`There’s more than one session on ${input.date}. Call list_workouts and send that session’s sessionId. Nothing was saved.`);
    }
    const row = rows[0];
    // One answer for missing, someone else's, tombstoned, unfinished and too old: no oracle
    if (!row || !row.endedAt || String(row.localDate) < oldest) throw new ToolError(NO_SUCH_SESSION, 'not_found');
    return row;
  }

  /**
   * Runs one edit: finds the session unlocked (only the caller's own row is ever locked), then under
   * the user's edit lock and the session's arrays lock, in one transaction, re-reads it and applies `plan`.
   */
  async function edit(tool: PastSetTool, input: PastSetTarget, plan: (sets: PastSet[], endedAt: string, session: Session) => Plan, shownAfter: string = input.exercise): Promise<PastSetAnswer> {
    must();
    const found = await find(input);
    const userKey = pastSetUserLock(grant.userId);
    const rowKey = rowLockKey(SESSION, 'arrays', found.documentId);
    const releaseUser = await acquireLocalLock(userKey);
    let releaseRow: (() => void) | null = null;
    const release = () => {
      releaseRow?.();
      releaseUser();
    };
    try {
      releaseRow = await acquireLocalLock(rowKey);
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        // Across instances (Postgres) too, in the order every other holder takes them
        await sharedLockInTransaction(strapi, trx, userKey);
        await sharedLockInTransaction(strapi, trx, rowKey);
        onCommit(release);
        onRollback(release);
        const answer = (session: Session, status: PastSetAnswer['status'], say: string, exercise: string = input.exercise): PastSetAnswer => ({
          say,
          status,
          sessionId: session.documentId,
          date: String(session.localDate),
          exercise,
          sets: shown(exerciseSets(storedSets(session.sets), exercise)),
        });
        // Read again inside the locks: a phone's update may have landed since
        const rows = (await strapi.db.query(SESSION).findMany({ select: SESSION_SELECT, where: ownWhere({ documentId: found.documentId }), limit: 1 })) as Session[];
        const session = rows[0];
        if (!session?.endedAt) throw new ToolError(NO_SUCH_SESSION, 'not_found');

        // §4: a clientId seen before answers the first result, for this user, grant and session only
        const seen = (await strapi.db.query(CHANGE).findOne({ where: { type: CHANGE_TYPE, entryClientId: input.clientId }, select: ['id', 'entryDocumentId', 'grantId'], populate: { owner: { select: ['id'] } } })) as {
          entryDocumentId: string;
          grantId: number | null;
          owner?: { id: number } | null;
        } | null;
        if (seen) {
          if (seen.owner?.id !== grant.userId || Number(seen.grantId) !== grant.grantId || seen.entryDocumentId !== session.documentId) throw new ToolError(TAKEN, 'conflict');
          return answer(session, 'saved', 'Already saved.', shownAfter);
        }

        const before = storedSets(session.sets);
        const result = plan(before, iso(session.endedAt), session);
        if (result.kind === 'refuse') throw new ToolError(result.message);
        if (result.kind === 'ask') return answer(session, 'needs_confirmation', result.say);

        // The Document Service, as the app's PUT ends up: `updatedAt` moves, so every phone pulls it
        // gym.md `setsRev`: a write that changes the sets moves it, so a phone's stale save is refused
        // supersets.md §3 (QA 3 on #1056): the stored groups are pruned against the edited sets, never refused
        // §7: a lift tool may set the groups and slots itself
        const grouped = Array.isArray(session.supersets);
        const groups = result.supersets ?? (grouped ? pruneSupersets(session.supersets, result.sets) : undefined);
        const updated = (await strapi.documents(SESSION as never).update({
          documentId: session.documentId,
          data: { sets: result.sets, setsRev: (Number(session.setsRev) || 0) + 1, ...(groups !== undefined ? { supersets: groups } : {}), ...(result.slots ? { slots: result.slots } : {}) } as never,
        })) as unknown as Session | null;
        if (!updated) throw new ToolError(NO_SUCH_SESSION, 'not_found');
        await strapi.db.query(CHANGE).create({
          data: {
            owner: grant.userId,
            grantId: grant.grantId,
            tool,
            type: CHANGE_TYPE,
            entryDocumentId: session.documentId,
            entryClientId: input.clientId,
            byClient: grant.clientHost || null,
            // §4: the sets before (what undo restores) and what the edit touched (ids only, for the list)
            // `after`: the sets' fingerprint right after the edit, heart rate left out; undo is allowed
            // while the session still holds those sets (§4)
            // §7c: a lift tool records `pastLift` instead of `pastSet`, and the slots it replaced
            snapshot: {
              sets: session.sets,
              ...(result.touched ? { pastSet: result.touched } : {}),
              ...(result.lift ? { pastLift: result.lift } : {}),
              after: setsFingerprint(result.sets),
              // §7c: a lift tool keeps the slots and groups from before whenever they're arrays, and their
              // fingerprint after, so a later slots-only change blocks its undo (Security on #1197); a
              // session that had no groups keeps null, so undo puts back "none", not [] (QA 3 on #1204)
              ...(grouped || result.supersets ? { supersets: grouped ? session.supersets : null } : {}),
              ...(result.lift && Array.isArray(session.slots) ? { slots: session.slots } : {}),
              ...(result.lift ? { afterArrays: arraysFingerprint(result.slots ?? session.slots, groups ?? session.supersets) } : {}),
            },
            entryUpdatedAt: updated.updatedAt,
          },
        });
        return answer({ ...session, sets: result.sets }, 'saved', result.say, result.exercise ?? input.exercise);
      });
    } catch (error) {
      release();
      throw error;
    }
  }

  return {
    addPastSet: (input) => edit('add_past_set', input, (sets, endedAt) => planAdd(sets, input, endedAt)),
    updatePastSet: (input) => edit('update_past_set', input, (sets, endedAt) => planUpdate(sets, input, endedAt)),
    removePastSet: (input) => edit('remove_past_set', input, (sets) => planRemove(sets, input)),
    changePastLift: (input) => edit('change_past_lift', input, (sets, _endedAt, session) => planChangeLift(sets, input, session), input.newExercise),
    addPastLift: (input) => edit('add_past_lift', input, (sets, endedAt, session) => planAddLift(sets, input, endedAt, session)),
  };
}

/** The registry's writer factory for these tools: only the called tool's operation, bound to the grant. */
export const pastSetWriters =
  (strapi: Core.Strapi, now: () => Date = () => new Date()) =>
  (grant: AccessGrant, tool: string): Partial<PastSetWriters> => {
    if (!Object.prototype.hasOwnProperty.call(PAST_SET_TOOL_WRITERS, tool)) return Object.freeze({});
    const method = PAST_SET_TOOL_WRITERS[tool as PastSetTool];
    const all = writersOf(strapi, grant, effectiveAreas(grant.areas, grant.includeHealthConnect, connectorOf(grant.connector)), now);
    return Object.freeze({ [method]: all[method] });
  };
