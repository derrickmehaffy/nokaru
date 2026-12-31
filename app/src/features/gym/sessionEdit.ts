/**
 * Fixing a saved gym session's sets (spec 2026-12-02-per-set-weight-and-edit-design.md §4): from the
 * session review, any finished session. Each set's weight, reps and done, warm-up ⇄ working, adding
 * a set to a lift and removing one. From mcp-past-sets.md §7 (sessions in the last 30 days): changing
 * a lift to another (a swap on a plan slot, a new id on an added lift) and adding a lift, optionally
 * grouped as a superset. Never the times, cardio, or the plan fields (startedAt, endedAt, sequenceNo,
 * planWeek, repeatOf, effort). A session's `slots` aren't on this phone, so they're never sent: the
 * server keeps its own (an added lift added here has no `slots` entry, as before the lift library).
 *
 * The edit is held as changes against the sets it opened with, and applied on Save to the row as it
 * is then (a heart-rate read that landed meanwhile is kept). Save is one outbox `update` carrying
 * the whole `sets` array (a PUT replaces it whole), offline too, as hrRereads.ts's fallback:
 *  - `setIndex` stays stable: a removed set leaves a gap and an added set takes the next free index,
 *    because the server's heart-rate patch (`setHeartRates`) addresses a set by exerciseId and
 *    setIndex. The shared WorkoutSet allows gaps (0 to MAX_SETS − 1, no uniqueness rule).
 *  - A set the edit didn't change goes back exactly as it came. A changed set keeps every field it
 *    had (unknown ones too: a later `eased` must reach the server as it was), and says `doneAt` and
 *    `hr` outright, because the server keeps a per-set field a PUT leaves out: a set newly ticked
 *    done takes the session's endedAt as its doneAt; unticked, its doneAt, hr and reps are null.
 */
import { dumbbellBasis, exerciseLoad, isCatalogLift, isPlanLift, LIVE_MAX_ADDED, MAX_SETS, pruneSupersets, SESSION_SUPERSETS_MAX, SLOTS, type SessionSuperset } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { serverHasSetsPrecondition, serverHasSupersets } from '@/features/appConfig/appConfig';
import { notifySessionsChanged } from './data';
import { exerciseInfo, liftName } from './library';
import { MAX_WEIGHT } from './plan';
import { sessionById } from './reviewData';
import type { WorkoutSessionRow, WorkoutSet } from './schema';

/** One set row in the edit. */
export interface EditSet {
  /** Stable for the edit: `o{n}` for the nth saved set, `a{n}` for one added here. */
  key: string;
  exerciseId: string;
  swapId: string | null;
  setIndex: number;
  unit: WorkoutSet['unit'];
  weight: number;
  /** What the reps stepper shows; saved only while done (an undone set's reps are null). */
  reps: number;
  done: boolean;
  warmup: boolean;
}

export interface SessionEdit {
  sets: EditSet[];
  /** The saved sets the edit opened with, by key (`o{n}`). */
  orig: Record<string, WorkoutSet>;
  /** Saved sets removed (their keys). */
  removed: string[];
  /** Added sets so far (for their keys). */
  added: number;
  /**
   * The server's revision of the sets the edit opened on (the row's `setsRev`), sent with the save
   * as `ifSetsRev` so a save on sets that changed since is refused, not written over them (gym.md
   * workout-sessions). Null: the phone hasn't read one: sent as 0, the server's value for a session
   * not written since it kept revisions. Without the server's flag nothing is sent.
   */
  baseSetsRev?: number | null;
  /**
   * The session's superset groups (supersets.md §3, by the sets' exerciseIds) as the edit opened on
   * them, and as they are now: "Change lift" renames an added lift in its group, "Add a lift" can
   * join one. Saved only when they changed, and only to a server that announces `supersets`.
   */
  origGroups?: SessionSuperset[];
  groups?: SessionSuperset[];
}

/** A lift in the edit: its sets in setIndex order (warm-ups and working sets as saved). */
export interface EditLift {
  exerciseId: string;
  /** The exercise done: the swap when swapped (its name, load and rep range). */
  variant: string;
  name: string;
  sets: EditSet[];
}

const clampReps = (r: number) => Math.max(0, Math.min(50, Math.round(r)));
const clampWeight = (w: number) => (Number.isFinite(w) ? Math.max(0, Math.min(MAX_WEIGHT, Math.round(w * 100) / 100)) : 0);
const variantOf = (s: Pick<WorkoutSet, 'exerciseId' | 'swapId'>) => s.swapId ?? s.exerciseId;
/** A new set's reps when nothing above it says: the bottom of the exercise's range (the gym day's default). */
const defaultRepsOf = (variant: string) => exerciseInfo(variant)?.repRange[0] ?? 10;

/** The edit of a saved session's sets, nothing changed yet. */
export function startEdit(row: Pick<WorkoutSessionRow, 'sets'> & Partial<Pick<WorkoutSessionRow, 'setsRev' | 'supersets'>>): SessionEdit {
  const saved = row.sets ?? [];
  const orig: Record<string, WorkoutSet> = {};
  const sets = saved.map((s, i): EditSet => {
    const key = `o${i}`;
    orig[key] = s;
    // An undone set has no reps saved: it shows the reps of the done set before it, else the default
    const before = saved.slice(0, i).reverse().find((p) => p.exerciseId === s.exerciseId && p.reps != null);
    return {
      key,
      exerciseId: s.exerciseId,
      swapId: s.swapId ?? null,
      setIndex: s.setIndex,
      unit: s.unit,
      weight: s.weight,
      reps: s.reps ?? before?.reps ?? defaultRepsOf(variantOf(s)),
      done: s.done,
      warmup: s.warmup,
    };
  });
  const groups = (row.supersets ?? []).map((g) => ({ exerciseIds: [...g.exerciseIds] }));
  return { sets, orig, removed: [], added: 0, baseSetsRev: row.setsRev ?? null, origGroups: groups, groups };
}

/** The lifts in program order (then any this app doesn't know), as the review lists them. */
export function editLifts(edit: SessionEdit, nameOf: (id: string) => string = liftName): EditLift[] {
  const known = new Set<string>(SLOTS);
  const ids = [...SLOTS, ...[...new Set(edit.sets.map((s) => s.exerciseId))].filter((id) => !known.has(id))];
  const out: EditLift[] = [];
  for (const id of ids) {
    const sets = edit.sets.filter((s) => s.exerciseId === id).sort((a, b) => a.setIndex - b.setIndex);
    if (sets.length === 0) continue;
    const variant = sets.find((s) => s.swapId)?.swapId ?? id;
    out.push({ exerciseId: id, variant, name: nameOf(variant), sets });
  }
  return out;
}

/** Whether a lift's weight is edited on its rows (as on the gym day: not for bodyweight or band moves). */
export function weightedLift(variant: string): boolean {
  const load = exerciseLoad(variant);
  return load !== 'bodyweight' && load !== 'band';
}

const patch = (edit: SessionEdit, key: string, f: (s: EditSet) => EditSet): SessionEdit => ({
  ...edit,
  sets: edit.sets.map((s) => (s.key === key ? f(s) : s)),
});

export const setEditWeight = (edit: SessionEdit, key: string, weight: number): SessionEdit =>
  patch(edit, key, (s) => ({ ...s, weight: clampWeight(weight) }));

export const stepEditReps = (edit: SessionEdit, key: string, dir: 1 | -1): SessionEdit =>
  patch(edit, key, (s) => ({ ...s, reps: clampReps(s.reps + dir) }));

export const toggleEditDone = (edit: SessionEdit, key: string): SessionEdit => patch(edit, key, (s) => ({ ...s, done: !s.done }));

export const toggleEditWarmup = (edit: SessionEdit, key: string): SessionEdit => patch(edit, key, (s) => ({ ...s, warmup: !s.warmup }));

/** Whether a set can be removed: never a lift's last one (that would remove the exercise, not in v1). */
export function canRemove(edit: SessionEdit, key: string): boolean {
  const s = edit.sets.find((x) => x.key === key);
  return !!s && edit.sets.filter((x) => x.exerciseId === s.exerciseId).length > 1;
}

/** Removes a set; a saved one leaves its setIndex unused. */
export function removeEditSet(edit: SessionEdit, key: string): SessionEdit {
  if (!canRemove(edit, key)) return edit;
  return { ...edit, sets: edit.sets.filter((s) => s.key !== key), removed: key in edit.orig ? [...edit.removed, key] : edit.removed };
}

/**
 * The setIndex an added set takes: one past the highest the lift has had (removed sets included, so
 * a removed set's index is never given to another in the same edit), or null past the cap.
 */
export function nextSetIndex(edit: SessionEdit, exerciseId: string): number | null {
  const all = [...Object.values(edit.orig), ...edit.sets].filter((s) => s.exerciseId === exerciseId).map((s) => s.setIndex);
  const next = all.length ? Math.max(...all) + 1 : 0;
  return next <= MAX_SETS - 1 ? next : null;
}

/** Whether "Add a set" can add to a lift (the next index and the session's set count within the caps). */
export function canAddSet(edit: SessionEdit, exerciseId: string): boolean {
  return edit.sets.length < MAX_SETS && nextSetIndex(edit, exerciseId) !== null && edit.sets.some((s) => s.exerciseId === exerciseId);
}

/** "Add a set": a working set after the lift's last, not done, with the weight and reps of the set above. */
export function addEditSet(edit: SessionEdit, exerciseId: string): SessionEdit {
  if (!canAddSet(edit, exerciseId)) return edit;
  const mine = edit.sets.filter((s) => s.exerciseId === exerciseId).sort((a, b) => a.setIndex - b.setIndex);
  const above = mine[mine.length - 1];
  const made: EditSet = {
    key: `a${edit.added + 1}`,
    exerciseId,
    swapId: above.swapId,
    setIndex: nextSetIndex(edit, exerciseId)!,
    unit: above.unit,
    weight: above.weight,
    reps: above.reps,
    done: false,
    warmup: false,
  };
  // In the array right after the lift's last set, so a lift's sets stay together
  const at = edit.sets.indexOf(above) + 1;
  return { ...edit, added: edit.added + 1, sets: [...edit.sets.slice(0, at), made, ...edit.sets.slice(at)] };
}

// ── Change lift and Add a lift (mcp-past-sets.md §7, the app's side of change_past_lift / add_past_lift)

/** How far back "Change lift" and "Add a lift" reach, as the connector's tools (§7: 30 days). */
export const LIFT_EDIT_DAYS = 30;

/** Whether a session (its localDate) is recent enough for Change lift and Add a lift. */
export function liftEditsOpen(localDate: string, today: string): boolean {
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${localDate}T00:00:00Z`)) / 86_400_000;
  return days >= 0 && days <= LIFT_EDIT_DAYS;
}

const isSlot = (id: string) => (SLOTS as readonly string[]).includes(id);

/** Every lift id the edit holds: its sets' exerciseIds and swapIds (a picker hides these). */
export function idsInEdit(edit: SessionEdit): Set<string> {
  const out = new Set<string>();
  for (const s of edit.sets) {
    out.add(s.exerciseId);
    if (s.swapId) out.add(s.swapId);
  }
  return out;
}

/**
 * What a lift can be changed to (§7a): a Nokaru lift that isn't what it is now and isn't already
 * in the session. A plan slot can go back to its own lift (its swap is removed). An added lift
 * (not a slot id) stays an added lift: a catalogue lift that isn't one of the six slot ids.
 */
export function canChangeLift(edit: SessionEdit, lift: Pick<EditLift, 'exerciseId' | 'variant'>, to: string): boolean {
  if (!isPlanLift(to) || to === lift.variant) return false;
  if (isSlot(lift.exerciseId)) {
    if (to === lift.exerciseId) return true;
    return !idsInEdit(edit).has(to);
  }
  return isCatalogLift(to) && !isSlot(to) && !idsInEdit(edit).has(to);
}

/** The lifts' loads differ and a set has weight: the same number means something else (§7a, #1125). */
export function liftChangeAsks(lift: Pick<EditLift, 'variant' | 'sets'>, to: string): boolean {
  return exerciseLoad(lift.variant) !== exerciseLoad(to) && lift.sets.some((s) => s.weight > 0);
}

/**
 * The weight conversion "Change lift" offers, or null. A two-dumbbell lift is logged as one
 * dumbbell's weight (1.9.1) and other weighted lifts as the total: a two-dumbbell lift changed to one
 * that isn't a dumbbell lift is ×2, and the other way ×½ (QA 2 on #1201). A one-dumbbell lift's
 * weight is that dumbbell, so it converts as neither; nor does an assisted lift. The user can still fix any set's weight on its
 * row after.
 */
export function liftChangeFactor(lift: Pick<EditLift, 'variant' | 'sets'>, to: string): number | null {
  // Only between two lifts loaded with weights: an assisted lift's number is the help, not the load
  if (!lift.sets.some((s) => s.weight > 0) || exerciseLoad(lift.variant) !== 'external' || exerciseLoad(to) !== 'external') return null;
  const from = dumbbellBasis(lift.variant);
  const into = dumbbellBasis(to);
  if (from === 'per_dumbbell' && into === null) return 2;
  if (from === null && into === 'per_dumbbell') return 0.5;
  return null;
}

const renameIn = (groups: readonly SessionSuperset[], from: string, to: string): SessionSuperset[] =>
  groups.map((g) => ({ exerciseIds: g.exerciseIds.map((id) => (id === from ? to : id)) }));

/**
 * "Change lift" (§7a): every set of the lift, warm-ups too, becomes `to`, everything else kept. A plan
 * slot records it as a swap (`swapId`), or loses its swap going back to its own lift; its groups are
 * unchanged (they name the slot). An added lift's sets take the new id, and so does its group.
 * `factor` multiplies every weight (rounded to 0.01).
 */
export function changeEditLift(edit: SessionEdit, lift: Pick<EditLift, 'exerciseId' | 'variant'>, to: string, factor = 1): SessionEdit {
  if (!canChangeLift(edit, lift, to)) return edit;
  const slot = isSlot(lift.exerciseId);
  const sets = edit.sets.map((s) => {
    if (s.exerciseId !== lift.exerciseId) return s;
    const weight = factor === 1 ? s.weight : clampWeight(s.weight * factor);
    return slot ? { ...s, swapId: to === lift.exerciseId ? null : to, weight } : { ...s, exerciseId: to, swapId: null, weight };
  });
  return { ...edit, sets, groups: slot ? edit.groups : renameIn(edit.groups ?? [], lift.exerciseId, to) };
}

/** The lifts the edit added or the session had added (not a plan slot), for the cap. */
const addedLiftCount = (edit: SessionEdit) => new Set(edit.sets.filter((s) => !isSlot(s.exerciseId)).map((s) => s.exerciseId)).size;

/** Whether "Add a lift" can add one: under the set cap and the added-lift cap. */
export const canAddLift = (edit: SessionEdit): boolean => edit.sets.length < MAX_SETS && addedLiftCount(edit) < LIVE_MAX_ADDED;

/** Whether `id` can be added (§7b): a catalogue lift, not a plan slot id, not in the session. */
export const canAddLiftId = (edit: SessionEdit, id: string): boolean => canAddLift(edit) && isCatalogLift(id) && !isSlot(id) && !idsInEdit(edit).has(id);

const doneWorking = (edit: SessionEdit, id: string) => edit.sets.some((s) => s.exerciseId === id && s.done && !s.warmup);

/**
 * The lifts a new lift can be grouped with as a superset (§7b `groupWith`): ones with a done working
 * set whose group has room (2 lifts), or ungrouped while there's room for another group.
 */
export function groupWithOptions(edit: SessionEdit, lifts: readonly EditLift[]): EditLift[] {
  // A server that doesn't take supersets keeps its own groups, so a choice here would be dropped on Save
  if (!serverHasSupersets()) return [];
  const groups = edit.groups ?? [];
  return lifts.filter((l) => {
    if (!doneWorking(edit, l.exerciseId)) return false;
    const g = groups.find((x) => x.exerciseIds.includes(l.exerciseId));
    return g ? g.exerciseIds.length === 2 : groups.length < SESSION_SUPERSETS_MAX;
  });
}

/**
 * "Add a lift" (§7b): the lift with one working set, done (it was done in that session), at the
 * bottom of the reps range and no weight, in the session's unit; more sets with "Add a set". With
 * `groupWith` it joins that lift's group of 2, or makes a new group of the two.
 */
export function addEditLift(edit: SessionEdit, id: string, unit: WorkoutSet['unit'], groupWith?: string): SessionEdit {
  if (!canAddLiftId(edit, id)) return edit;
  const made: EditSet = {
    key: `a${edit.added + 1}`,
    exerciseId: id,
    swapId: null,
    setIndex: 0,
    unit: edit.sets[edit.sets.length - 1]?.unit ?? unit,
    weight: 0,
    reps: defaultRepsOf(id),
    done: true,
    warmup: false,
  };
  let groups = edit.groups ?? [];
  if (groupWith && doneWorking(edit, groupWith)) {
    const g = groups.find((x) => x.exerciseIds.includes(groupWith));
    if (g && g.exerciseIds.length === 2) groups = groups.map((x) => (x === g ? { exerciseIds: [...x.exerciseIds, id] } : x));
    else if (!g && groups.length < SESSION_SUPERSETS_MAX) groups = [...groups, { exerciseIds: [groupWith, id] }];
  }
  return { ...edit, added: edit.added + 1, sets: [...edit.sets, made], groups };
}

const sameGroups = (a: readonly SessionSuperset[] = [], b: readonly SessionSuperset[] = []) => JSON.stringify(a) === JSON.stringify(b);

/** What the edit changes on saved set `key`, as fields to set; empty when nothing (it goes back as it came). */
function changesOf(e: EditSet, o: WorkoutSet, base: WorkoutSet, endedAt: string): Partial<WorkoutSet> {
  const out: Partial<WorkoutSet> = {};
  // Change lift (§7a): an added lift's new id, or a slot's swap (null removes it)
  if (e.exerciseId !== o.exerciseId) out.exerciseId = e.exerciseId;
  if (e.swapId !== (o.swapId ?? null)) out.swapId = e.swapId;
  if (e.weight !== o.weight) out.weight = e.weight;
  if (e.warmup !== o.warmup) out.warmup = e.warmup;
  if (e.done !== o.done) {
    out.done = e.done;
    if (e.done) {
      out.reps = e.reps;
      out.doneAt = endedAt;
      out.hr = base.hr ?? null;
    } else {
      out.reps = null;
      out.doneAt = null;
      out.hr = null;
    }
  } else if (e.done && e.reps !== o.reps) {
    out.reps = e.reps;
  }
  if (Object.keys(out).length === 0) return out;
  // A changed set says its doneAt and hr outright: the server keeps one a PUT leaves out
  return { doneAt: base.doneAt ?? null, hr: base.hr ?? null, ...out };
}

const keyOf = (s: Pick<WorkoutSet, 'exerciseId' | 'setIndex'>) => `${s.exerciseId}#${s.setIndex}`;

/**
 * The whole `sets` array to save: `current` (the row's sets now) with the edit applied. A set the
 * edit didn't touch is the very object it was; a removed one is left out; an added one goes after
 * its lift's last set.
 */
export function editedSets(edit: SessionEdit, current: readonly WorkoutSet[], endedAt: string): WorkoutSet[] {
  const byKey = new Map<string, { e: EditSet; o: WorkoutSet }>();
  for (const e of edit.sets) {
    const o = edit.orig[e.key];
    if (o) byKey.set(keyOf(o), { e, o });
  }
  const removed = new Set(edit.removed.map((k) => keyOf(edit.orig[k])));
  const out: WorkoutSet[] = [];
  for (const c of current) {
    const k = keyOf(c);
    if (removed.has(k)) continue;
    const hit = byKey.get(k);
    const changes = hit ? changesOf(hit.e, hit.o, c, endedAt) : {};
    out.push(Object.keys(changes).length ? { ...c, ...changes } : c);
  }
  for (const e of edit.sets) {
    if (e.key in edit.orig) continue;
    const made: WorkoutSet = {
      exerciseId: e.exerciseId,
      ...(e.swapId ? { swapId: e.swapId } : {}),
      setIndex: e.setIndex,
      warmup: e.warmup,
      weight: e.weight,
      unit: e.unit,
      reps: e.done ? e.reps : null,
      done: e.done,
      doneAt: e.done ? endedAt : null,
      hr: null,
    };
    let at = -1;
    out.forEach((s, i) => {
      if (s.exerciseId === e.exerciseId) at = i;
    });
    if (at < 0) out.push(made);
    else out.splice(at + 1, 0, made);
  }
  return out;
}

/** Whether the edit changes anything (Cancel then asks before dropping it; Save with none writes nothing). */
export function editChanged(edit: SessionEdit): boolean {
  if (edit.removed.length > 0 || edit.sets.some((s) => !(s.key in edit.orig))) return true;
  if (!sameGroups(edit.origGroups, edit.groups)) return true;
  const fake = '1970-01-01T00:00:00.000Z';
  return edit.sets.some((e) => Object.keys(changesOf(e, edit.orig[e.key], edit.orig[e.key], fake)).length > 0);
}

/**
 * Saves the edit: the local row and one `workout_sessions` update with the whole `sets`, in the
 * outbox (offline too). Nothing else on the session is sent. Returns false (writing nothing) when the
 * edit changes nothing or the session is gone or unfinished; throws when the outbox refuses it.
 */
export async function saveSessionEdit(db: Db, clientId: string, edit: SessionEdit): Promise<boolean> {
  // The row as it is now: a heart-rate read that landed while editing is kept
  const row = sessionById(db, clientId);
  if (!row?.endedAt || !editChanged(edit)) return false;
  const sets = editedSets(edit, row.sets ?? [], row.endedAt);
  // The groups (supersets.md §3), only when the edit changed them and the server keeps them: pruned
  // to lifts with a done working set, as the server refuses a sent group with one that has none.
  // Without them the server keeps its stored groups, pruned to the new sets.
  const groups = !sameGroups(edit.origGroups, edit.groups) && serverHasSupersets() ? { supersets: pruneSupersets(edit.groups ?? [], sets) } : {};
  // The precondition (gym.md workout-sessions `setsRev`): only to a server that checks it, for a
  // session it already has, and with a revision this phone read. Without it: the last save wins.
  // A revision the phone hasn't read (null) is the server's 0 (a session not written since the server
  // kept revisions reads 0, QA 2 on #845): sent as 0, so even the first save on it is checked. At worst
  // a session written since but not pulled yet is refused and offered back; never overwritten.
  const ifSetsRev = serverHasSetsPrecondition() && row.documentId ? { ifSetsRev: edit.baseSetsRev ?? 0 } : {};
  await enqueue(db, { entity: 'workout_sessions', clientId: row.clientId, op: 'update', payload: { sets, ...groups, ...ifSetsRev } });
  // Move's summary and the gym day's "last time" read sessions on this signal (saveSession sends it too)
  notifySessionsChanged();
  return true;
}
