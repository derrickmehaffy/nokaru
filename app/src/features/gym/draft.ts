/**
 * The in-progress gym session. Persisted to the SQLite kv-store on every
 * change so it survives an app kill and the fold/unfold remount.
 * Timers store their end timestamp, never a tick count.
 */
import Storage from 'expo-sqlite/kv-store';

import { isoWithOffset } from '@/data/clock';
import {
  PRESETS,
  SLOTS,
  selectExercise,
  setsFor,
  weekOf,
  type PresetId,
  type Selection,
  type WeightUnit,
} from '@nokaru/shared';

import type { EquipmentProfileValue, GymRow } from '@/features/gyms/schema';
import { doneWorkingSets } from './setCount';
import type { LastWeight, SessionDraftInput } from './data';
import { copy } from './copy';
import { exerciseInfo, FINISHER_MINUTES, WARMUP_MINUTES, type SlotId } from './library';
import { defaultReps, MAX_WEIGHT } from './plan';
import type { PlateSetup } from './plates';
import { suggestedWarmupWeight, WARMUP_1_REPS } from './warmup';
import { startWeightText } from './progress';
import type { WorkoutCardio, WorkoutSet } from './schema';

export const DRAFT_KEY = 'gym.draft';

export interface DraftSet {
  setIndex: number;
  warmup: boolean;
  reps: number;
  done: boolean;
  /**
   * Epoch ms (the app clock) the set was last ticked done; absent while not done, and in
   * drafts from before it. For per-set heart rate from Health Connect later (spec §6).
   */
  doneAt?: number;
  /**
   * A warm-up row only: which warm-up it is. 2 is the ramp (warmup.ts); absent is warm-up 1 (and
   * every warm-up row in drafts from before the ramp).
   */
  step?: 2;
  /**
   * A warm-up row only: its own weight, in the lift's unit. Kept once it is adjusted in the warm-up
   * sheet (`adjusted`) or ticked done (what was lifted); absent, the row shows and saves the
   * suggestion worked out from the lift's weight (warmupPlan). Working sets never have one: they
   * keep the lift's weight.
   */
  weight?: number;
  /** A warm-up row only: changed in the warm-up sheet, so it keeps its own weight and reps. */
  adjusted?: true;
}

/**
 * The sets with set `index` ticked or unticked. Ticking records when (`at`, re-ticking
 * records a new time); unticking drops it. Every other set, and the set's reps, are kept.
 */
export function toggleSetDone(sets: DraftSet[], index: number, at: number): DraftSet[] {
  return sets.map((s, i) => {
    if (i !== index) return s;
    if (!s.done) return { ...s, done: true, doneAt: at };
    const { doneAt: _dropped, ...rest } = s;
    return { ...rest, done: false };
  });
}

export interface DraftExercise {
  /** Kept as typed so "92.5" shows exactly as entered (see sanitizeWeightText). */
  weightText: string;
  unit: WeightUnit;
  sets: DraftSet[];
}

/**
 * One slot of the session. `exercise` is what is done for the slot (the slot's main
 * exercise, or a swap); null when nothing is possible here (`skip`) or everything is
 * busy (`allBusy`), and then it has no sets. `skippedForSession` is "Not here" (H1): the
 * slot is left out for this session only.
 */
export interface SlotDraft extends DraftExercise {
  exercise: string | null;
  status: 'main' | 'swap' | 'lastUsed' | 'skip' | 'allBusy';
  skippedForSession?: boolean;
}

export interface CardioTimer {
  /** Epoch ms the running countdown ends at, or null when not running. */
  endAt: number | null;
  /**
   * Epoch ms the countdown was started (for "stopped early" minutes). Kept once the block is
   * done (cardioDone), so the session says when it started; null when ticked without the timer.
   */
  startedAt: number | null;
  /** Minutes credited once marked done; null while not done. */
  doneMinutes: number | null;
}

export interface RestState {
  endAt: number;
  durationMs: number;
  /** Name of what comes next (exercise or finisher), for the panel and notification. */
  nextLabel: string;
  /**
   * The slot whose set started this rest, and its place in the day's order then (absent in
   * rests stored before them). "Next" is recomputed from them (nextSlotAfter), so a swap,
   * Skip, Do later or Not here during the rest renames it.
   */
  afterSlot?: SlotId;
  afterIndex?: number;
}

/**
 * Draft v2. The gym's equipment is frozen in at start (`equipment`, a copy): editing the
 * gym later never changes an open session; only "Not here" (H1) edits it live. With no
 * gym the snapshot is PRESETS['big-box'] (the phase 1 plan). `gymClientId` is the
 * session's gym (its clientId; flush sends the documentId) and is what the delete
 * "in use" check reads (openSessionGymRef).
 */
export interface GymDraft {
  v: 2;
  clientId: string;
  sequenceNo: number;
  localDate: string;
  startedAt: string;
  gymClientId: string | null;
  equipment: EquipmentProfileValue;
  busy: string[];
  exercises: Record<SlotId, SlotDraft>;
  /** The day's order of the slots after "Do later" (H3); absent: program order. Saving keeps program order. */
  order?: SlotId[];
  warmup: CardioTimer;
  finisher: CardioTimer;
  rest: RestState | null;
  /**
   * Set at start when the readiness result says start light (holdsIncrease): no weight is
   * pre-filled higher than last time's this session (a swap's included). Absent: false.
   */
  holdIncrease?: true;
  /**
   * The weights were pre-filled from the progression's suggestion (startWeight), so the card
   * explains today's number. Absent in a draft started before that (it pre-filled last time's
   * weight): the card keeps the "Next time" hint.
   */
  suggested?: true;
  /**
   * "Start now" (owner feedback on 1.2.1: machines were busy): the exercise the user chose to do
   * now, out of the day's order. Local to this device and this draft: toSessionInput never sends
   * it, so it is cleared with the draft on save or discard. It counts only while that slot is still
   * done this session as that exercise (a swap, a skip or Do later drops it) and has a required
   * set left; then the day's order (currentSlot) takes over again. See startedNow.
   */
  startNow?: StartNow;
}

export interface StartNow {
  slot: SlotId;
  /** The slot's exercise when it was chosen: a swap to another one since makes the choice stale. */
  exercise: string | null;
}

/** What the slot is done as this session: its swap's name when swapped, else the machine's. */
export function slotName(d: GymDraft, slot: SlotId): string {
  const pick = d.exercises[slot]?.exercise;
  return (pick ? exerciseInfo(pick)?.name : undefined) ?? exerciseInfo(slot)!.name;
}

const hasUnticked = (d: GymDraft, slot: SlotId) => d.exercises[slot].sets.some((s) => !s.done);

/**
 * What comes after a set of `afterSlot` (null: the finisher), for the draft as it is now.
 * Only a slot with a set still to do is ever named (skipped ones, and ones whose sets are
 * all done, are passed over):
 *  - `afterSlot` itself while it is still done this session and has a set to do;
 *  - else the next such slot in the day's order;
 *  - else, with nothing left after it, the first such slot before it (a slot left
 *    behind while working out of order).
 * `afterIndex` is its place in the order when the rest started: a Do later of it since then
 * (the card's "Busy, do later" or ⋯ › Do later) closes its card, so when the rest ends the
 * current exercise opens (activeSlot), and that is what "Next" names.
 */
export function nextSlotAfter(d: GymDraft, afterSlot: SlotId, afterIndex?: number): SlotId | null {
  const open = possibleSlots(d);
  const order = slotOrder(d);
  const at = order.indexOf(afterSlot);
  const toDo = (s: SlotId) => s !== afterSlot && open.includes(s) && hasUnticked(d, s);
  const stillHere = open.includes(afterSlot) && hasUnticked(d, afterSlot);
  const deferred = afterIndex !== undefined && at > afterIndex;
  // Put off mid-rest: the bar names what the advance will open.
  if (deferred) return activeSlot(d);
  // Start now: the chosen exercise is what comes next, from any other card; after its own set it
  // stays while it has a set to do, and once it is finished the day's order takes over again.
  const c = d.startNow;
  if (c && c.slot === afterSlot && choiceHolds(d, c)) {
    return stillHere ? afterSlot : currentSlot(d);
  }
  const chosen = startedNow(d);
  if (chosen && chosen !== afterSlot) return chosen;
  if (stillHere) return afterSlot;
  const from = at + 1;
  const later = order.slice(from).find(toDo);
  if (later) return later;
  return order.slice(0, from).find(toDo) ?? null;
}

/**
 * Whether a slot still has a required set to tick: its warm-up set or one of the plan
 * week's required sets (an optional "+ 2nd set" never keeps a slot current).
 */
export function requiredSetLeft(d: GymDraft, slot: SlotId): boolean {
  const { requiredSets } = setsFor({ planWeek: weekOf(d.sequenceNo).planWeek, exercise: slot, lighterWeek: false });
  return d.exercises[slot].sets.some((s) => !s.done && (s.warmup || s.setIndex <= requiredSets));
}

/**
 * The exercise the gym day shows expanded (gym density A): the first slot in the day's
 * order that is done this session and has a required set left; null when every one is done.
 * Derived, never stored: Do later reorders `slotOrder` and a skip leaves `possibleSlots`,
 * and this follows. The same walk as nextSlotAfter, from the top of the list.
 */
export function currentSlot(d: GymDraft): SlotId | null {
  const open = possibleSlots(d);
  return slotOrder(d).find((s) => open.includes(s) && requiredSetLeft(d, s)) ?? null;
}

/** Whether a Start now choice still names this session's slot as the same exercise. */
function choiceHolds(d: GymDraft, c: StartNow): boolean {
  return possibleSlots(d).includes(c.slot) && d.exercises[c.slot].exercise === c.exercise;
}

/**
 * The slot chosen with Start now, while the choice holds: still done this session, as the same
 * exercise (no swap since), with a required set left. Else null: the day's order applies.
 */
export function startedNow(d: GymDraft): SlotId | null {
  const c = d.startNow;
  return c && choiceHolds(d, c) && requiredSetLeft(d, c.slot) ? c.slot : null;
}

/** The exercise that is current: the Start now choice while it holds, else the day's order. */
export function activeSlot(d: GymDraft): SlotId | null {
  return startedNow(d) ?? currentSlot(d);
}

/** Start now: `slot` becomes the current exercise (only one with a required set left can). */
export function startNow(d: GymDraft, slot: SlotId): GymDraft {
  if (!possibleSlots(d).includes(slot) || !requiredSetLeft(d, slot)) return d;
  return { ...d, startNow: { slot, exercise: d.exercises[slot].exercise } };
}

/** The draft without a Start now choice that no longer holds (its exercise is finished, swapped or gone). */
export function dropStaleStartNow(d: GymDraft): GymDraft {
  if (!d.startNow || startedNow(d) !== null) return d;
  const rest = { ...d };
  delete rest.startNow;
  return rest;
}

/** The name of what comes after a set of `afterSlot` (a swapped slot reads as its swap). */
export function nextLabelAfter(d: GymDraft, afterSlot: SlotId, afterIndex?: number): string {
  const next = nextSlotAfter(d, afterSlot, afterIndex);
  return next ? slotName(d, next) : copy['finisher.short'];
}

/** The rest's "next" name for the draft as it is now (recomputed: see nextSlotAfter). */
export function restNextLabel(d: GymDraft, rest: RestState): string {
  return rest.afterSlot ? nextLabelAfter(d, rest.afterSlot, rest.afterIndex) : rest.nextLabel;
}

/** A warm-up or finisher marked done with `minutes`: the timer stops, its start (if it ran) is kept. */
export function cardioDone(timer: CardioTimer, minutes: number): CardioTimer {
  return { endAt: null, startedAt: timer.startedAt, doneMinutes: minutes };
}

const idleTimer = (): CardioTimer => ({ endAt: null, startedAt: null, doneMinutes: null });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const NO_GYM_EQUIPMENT: PresetId = 'big-box';

/** A slot's sets for the plan week: the warm-up set where the slot has one, then the required sets. */
function freshSets(slot: SlotId, planWeek: number): DraftSet[] {
  const main = exerciseInfo(slot)!;
  const { requiredSets } = setsFor({ planWeek, exercise: slot, lighterWeek: false });
  const sets: DraftSet[] = [];
  // Warm-up 1 (warmup.ts); the ramp and the first lift's warm-up are added by syncWarmups.
  if (main.warmupSet) sets.push({ setIndex: 0, warmup: true, reps: WARMUP_1_REPS, done: false });
  for (let i = 1; i <= requiredSets; i++) sets.push({ setIndex: i, warmup: false, reps: defaultReps(main), done: false });
  return sets;
}

/**
 * The weight pre-fill for `exercise` from `last` (nearestLast: same gym first, then anywhere):
 * the progression's suggestion (startWeight), the same one the card's hint shows.
 */
export function prefill(
  last: Record<string, LastWeight>,
  exercise: string,
  holdIncrease = false,
): { weightText: string; unit: WeightUnit | null } {
  return startWeightText(last[exercise], exercise, holdIncrease);
}

/** A slot as selected: sets from setsFor (a swap follows its slot), weight from that pick's own history. */
function slotFor(slot: SlotId, sel: Selection, planWeek: number, last: Record<string, LastWeight>, holdIncrease = false): SlotDraft {
  if (sel.exercise === null) return { exercise: null, status: sel.status, weightText: '', unit: 'lb', sets: [] };
  const w = prefill(last, sel.exercise, holdIncrease);
  return {
    exercise: sel.exercise,
    status: sel.status,
    weightText: w.weightText,
    unit: w.unit ?? 'lb',
    sets: freshSets(slot, planWeek),
  };
}

export function createDraft(args: {
  clientId: string;
  sequenceNo: number;
  localDate: string;
  now: number;
  gym: GymRow | null;
  /** Per slot, last time's choice at this gym (lastUsedBySlot). */
  lastUsed: Record<SlotId, string | null>;
  last: Record<string, LastWeight>;
  /** The readiness result says start light (holdsIncrease): never pre-fill an increase. */
  holdIncrease?: boolean;
}): GymDraft {
  const { planWeek } = weekOf(args.sequenceNo);
  const hold = args.holdIncrease === true;
  const equipment = clone(args.gym ? args.gym.equipment : PRESETS[NO_GYM_EQUIPMENT]);
  const busy: string[] = [];
  const ex = {} as Record<SlotId, SlotDraft>;
  for (const slot of SLOTS as readonly SlotId[]) {
    const sel = selectExercise({ equipment, slot, busy, lastUsed: args.lastUsed[slot] ?? null });
    ex[slot] = slotFor(slot, sel, planWeek, args.last, hold);
  }
  return {
    v: 2,
    clientId: args.clientId,
    sequenceNo: args.sequenceNo,
    localDate: args.localDate,
    startedAt: new Date(args.now).toISOString(),
    gymClientId: args.gym?.clientId ?? null,
    equipment,
    busy,
    exercises: ex,
    warmup: idleTimer(),
    finisher: idleTimer(),
    rest: null,
    suggested: true,
    ...(hold ? { holdIncrease: true as const } : {}),
  };
}

/** Whether a slot has a set ticked done: it then never changes exercise, loses sets or re-picks. */
export function hasDoneSet(e: Pick<SlotDraft, 'sets'>): boolean {
  return e.sets.some((s) => s.done);
}

/**
 * Re-runs selectExercise for every slot from the draft's own snapshot and busy list.
 * The current pick is passed as lastUsed, so it stays while still possible. A slot whose
 * pick changes starts fresh (its sets, and its weight from `last` when given). Slots
 * skipped for this session keep that, and a slot with a done set is always kept: logged
 * sets are never lost or re-labelled.
 */
export function reselect(d: GymDraft, opts: { last?: Record<string, LastWeight> } = {}): GymDraft {
  const { planWeek } = weekOf(d.sequenceNo);
  const ex = { ...d.exercises };
  let changed = false;
  for (const slot of SLOTS as readonly SlotId[]) {
    const cur = d.exercises[slot];
    if (cur.skippedForSession) continue;
    if (hasDoneSet(cur)) continue;
    const sel = selectExercise({ equipment: d.equipment, slot, busy: d.busy, lastUsed: cur.exercise });
    if (sel.exercise !== null && sel.exercise === cur.exercise) continue;
    if (sel.exercise === null && cur.exercise === null && sel.status === cur.status) continue;
    ex[slot] = slotFor(slot, sel, planWeek, opts.last ?? {}, d.holdIncrease);
    changed = true;
  }
  return changed ? { ...d, exercises: ex } : d;
}

/** Whether a set (a warm-up set included) has been ticked done: the session's gym is then fixed (brief §3.1). */
export function hasLoggedSet(d: GymDraft): boolean {
  return (SLOTS as readonly SlotId[]).some((s) => d.exercises[s].sets.some((x) => x.done));
}

/**
 * The session moves to another gym before its first set (brief §3.1): that gym's
 * equipment is frozen in instead (big-box for no gym), the busy list starts again, and
 * every slot re-runs selectExercise with that gym's lastUsed. A slot whose pick changes
 * starts fresh (weight from `last`). A slot whose pick is unchanged keeps its sets, and its
 * weight too when it was typed; a weight still equal to the old gym's pre-fill (`prevLast`)
 * is re-filled from `last`, so it agrees with "Last time" and the hint at the new gym.
 * The clientId, sequence, start time and cardio timers are kept.
 */
export function changeGym(
  d: GymDraft,
  a: {
    gym: GymRow | null;
    lastUsed: Record<SlotId, string | null>;
    last: Record<string, LastWeight>;
    /** The pre-fill source at the gym being left (nearestLast there); absent: keep every weight. */
    prevLast?: Record<string, LastWeight>;
  },
): GymDraft {
  const { planWeek } = weekOf(d.sequenceNo);
  const equipment = clone(a.gym ? a.gym.equipment : PRESETS[NO_GYM_EQUIPMENT]);
  const ex = {} as Record<SlotId, SlotDraft>;
  for (const slot of SLOTS as readonly SlotId[]) {
    const cur = d.exercises[slot];
    // A slot with a done set is never re-picked (the chip locks after the first set anyway).
    if (hasDoneSet(cur)) {
      ex[slot] = cur;
      continue;
    }
    const sel = selectExercise({ equipment, slot, busy: [], lastUsed: a.lastUsed[slot] ?? null });
    if (sel.exercise === null || sel.exercise !== cur.exercise) {
      ex[slot] = slotFor(slot, sel, planWeek, a.last, d.holdIncrease);
      continue;
    }
    const untouched = a.prevLast !== undefined && cur.weightText === prefill(a.prevLast, cur.exercise, d.holdIncrease).weightText;
    const fresh = prefill(a.last, cur.exercise, d.holdIncrease);
    ex[slot] = untouched
      ? { exercise: cur.exercise, status: sel.status, weightText: fresh.weightText, unit: fresh.unit ?? cur.unit, sets: cur.sets }
      : { exercise: cur.exercise, status: sel.status, weightText: cur.weightText, unit: cur.unit, sets: cur.sets };
  }
  return { ...d, gymClientId: a.gym?.clientId ?? null, equipment, busy: [], exercises: ex };
}

/** The slots in the order the day shows them: program order, unless "Do later" moved one. */
export function slotOrder(d: GymDraft): SlotId[] {
  return d.order ? [...d.order] : [...(SLOTS as readonly SlotId[])];
}

/**
 * Do later (brief §3.3, D12): a busy slot moves after the last slot that still has a set
 * to do (to the end when none has), keeping its pick and its sets.
 */
export function doLater(d: GymDraft, slot: SlotId): GymDraft {
  const open = new Set(possibleSlots(d).filter((s) => s !== slot && d.exercises[s].sets.some((x) => !x.done)));
  const rest = slotOrder(d).filter((s) => s !== slot);
  let at = rest.length;
  while (at > 0 && !open.has(rest[at - 1])) at--;
  if (at === 0) at = rest.length;
  const moved: GymDraft = { ...d, order: [...rest.slice(0, at), slot, ...rest.slice(at)] };
  // A slot chosen with Start now that is put off is no longer the one to do now.
  if (d.startNow?.slot === slot) delete moved.startNow;
  return moved;
}

const isOrder = (v: unknown): v is SlotId[] =>
  Array.isArray(v) && v.length === SLOTS.length && SLOTS.every((s) => v.includes(s));

/** Slots with something to do this session, in program order. */
export function possibleSlots(d: GymDraft): SlotId[] {
  return (SLOTS as readonly SlotId[]).filter((s) => {
    const e = d.exercises[s];
    return e.exercise !== null && !e.skippedForSession;
  });
}

export { MAX_WEIGHT };

export function parseWeight(text: string): number {
  const n = Number.parseFloat(text.replace(',', '.'));
  // Contract cap: 0-2000.
  return Number.isFinite(n) && n >= 0 ? Math.min(MAX_WEIGHT, n) : 0;
}

/**
 * Clean typed weight so what's shown is exactly what's saved: digits, one
 * decimal point (a comma becomes a point), at most 2 decimals, at most 2000.
 * `capped` is true when the input was cut, so the UI can say so.
 */
export function sanitizeWeightText(raw: string): { text: string; capped: boolean } {
  let text = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  let capped = false;
  const dot = text.indexOf('.');
  if (dot !== -1) {
    const whole = text.slice(0, dot);
    let frac = text.slice(dot + 1).replace(/\./g, '');
    if (frac.length > 2) {
      frac = frac.slice(0, 2);
      capped = true;
    }
    text = `${whole}.${frac}`;
  }
  if (Number.parseFloat(text) > MAX_WEIGHT) return { text: String(MAX_WEIGHT), capped: true };
  return { text, capped };
}

/** Working sets shown but not ticked done, in slots done this session (skipped ones don't count). */
export function setsLeft(draft: GymDraft): number {
  let n = 0;
  for (const slot of possibleSlots(draft)) {
    n += draft.exercises[slot].sets.filter((s) => !s.warmup && !s.done).length;
  }
  return n;
}

/** Done working sets (warm-up sets and skipped slots don't count). */
export function doneSetCount(draft: GymDraft): number {
  let n = 0;
  for (const slot of possibleSlots(draft)) n += doneWorkingSets(draft.exercises[slot].sets);
  return n;
}

/**
 * The session to save: `exerciseId` is always the slot, `swapId` the exercise when it
 * isn't the slot's main one; skipped slots send no sets. It carries the gym (`gymId`,
 * the gym's clientId; null for none) and never the equipment snapshot. A done set carries
 * `doneAt` and a timed cardio block `startedAt`, ISO with the device's offset; absent otherwise.
 */
export function toSessionInput(
  draft: GymDraft,
  now: number,
  /** The lift's plate setup, for a warm-up with no weight of its own (the suggestion snaps to the plates). */
  platesOf?: (slot: SlotId) => PlateSetup | null,
): SessionDraftInput {
  const sets: WorkoutSet[] = [];
  for (const slot of possibleSlots(draft)) {
    const d = draft.exercises[slot];
    const weight = parseWeight(d.weightText);
    // Two warm-ups take positions 0 and 1, so the working sets move up one: every set of an
    // exercise keeps its own setIndex (the server matches doneAt and heart rate by it).
    const warmups = d.sets.filter((s) => s.warmup).length;
    const shift = Math.max(0, warmups - 1);
    let w = 0;
    for (const s of d.sets) {
      sets.push({
        exerciseId: slot,
        ...(d.exercise && d.exercise !== slot ? { swapId: d.exercise } : {}),
        setIndex: s.warmup ? w++ : s.setIndex + shift,
        warmup: s.warmup,
        weight: s.warmup ? warmupSetWeight(s, weight, d.unit, platesOf?.(slot) ?? null) : weight,
        unit: d.unit,
        reps: s.done ? Math.max(0, Math.min(50, Math.round(s.reps))) : null,
        done: s.done,
        ...(s.done && Number.isFinite(s.doneAt) ? { doneAt: isoWithOffset(s.doneAt!) } : {}),
      });
    }
  }
  const cardio: WorkoutCardio[] = [];
  for (const kind of ['warmup', 'finisher'] as const) {
    const t = draft[kind];
    if (t.doneMinutes === null) continue;
    cardio.push({
      kind,
      minutes: Math.min(90, t.doneMinutes),
      // Only when its timer ran: a block ticked without it has no known start.
      ...(Number.isFinite(t.startedAt) ? { startedAt: isoWithOffset(t.startedAt!) } : {}),
    });
  }
  return {
    clientId: draft.clientId,
    localDate: draft.localDate,
    startedAt: draft.startedAt,
    endedAt: new Date(now).toISOString(),
    sequenceNo: draft.sequenceNo,
    sets: sets.slice(0, 60),
    cardio,
    gymId: draft.gymClientId,
  };
}

/**
 * A warm-up row's weight: its own (adjusted, or what was lifted when ticked), else the suggestion
 * from the lift's weight (a draft from before the ramp has none: it is worked out here).
 */
export function warmupSetWeight(s: DraftSet, working: number, unit: WeightUnit, plates: PlateSetup | null = null): number {
  if (typeof s.weight === 'number' && Number.isFinite(s.weight)) return Math.max(0, Math.min(MAX_WEIGHT, s.weight));
  return suggestedWarmupWeight(s.step === 2 ? 2 : 1, working, unit, plates);
}

export const PLANNED_MINUTES = { warmup: WARMUP_MINUTES, finisher: FINISHER_MINUTES } as const;

// --- persistence -----------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTimer = (v: unknown): v is CardioTimer =>
  isObj(v) && ['endAt', 'startedAt', 'doneMinutes'].every((k) => v[k] === null || typeof v[k] === 'number');
const isRest = (v: unknown): v is RestState =>
  isObj(v) && typeof v.endAt === 'number' && typeof v.durationMs === 'number' && typeof v.nextLabel === 'string';
const isSets = (v: unknown): v is DraftSet[] => Array.isArray(v) && v.every((s) => isObj(s) && typeof s.setIndex === 'number');
const STATUSES = new Set(['main', 'swap', 'lastUsed', 'skip', 'allBusy']);
const isStartNow = (v: unknown): v is StartNow =>
  isObj(v) && (SLOTS as readonly string[]).includes(v.slot as string) && (v.exercise === null || typeof v.exercise === 'string');

/**
 * A stored draft as v2, or null when it isn't one (it is then dropped: the screen starts
 * a fresh session). The checks are the ones the screen relies on: a clientId, a
 * sequenceNo shared weekOf accepts (an integer of at least 1: drop, never clamp, a
 * clamped number could mis-number the session), the dates, and every slot's sets.
 *
 * A v1 draft (the phase 1 APK's, mid-workout) resumes as v2 at no gym with big-box
 * equipment, keeping every set, weight, swap and timer: each slot's exercise is its v1
 * swap (when the library has it, for that slot) else the slot's main exercise. A slot a
 * v1 draft lacks starts fresh.
 */
export function upgradeDraft(raw: unknown): GymDraft | null {
  if (!isObj(raw) || (raw.v !== 1 && raw.v !== 2)) return null;
  if (typeof raw.clientId !== 'string' || !raw.clientId) return null;
  const seq = raw.sequenceNo;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) return null;
  if (typeof raw.localDate !== 'string' || typeof raw.startedAt !== 'string') return null;
  if (!isObj(raw.exercises)) return null;
  const stored = raw.exercises;
  const { planWeek } = weekOf(seq);
  const exercises = {} as Record<SlotId, SlotDraft>;

  if (raw.v === 2) {
    if (raw.gymClientId !== null && typeof raw.gymClientId !== 'string') return null;
    if (!isObj(raw.equipment)) return null;
    for (const slot of SLOTS as readonly SlotId[]) {
      const e = stored[slot];
      if (!isObj(e) || !isSets(e.sets) || typeof e.weightText !== 'string') return null;
      if (!(e.exercise === null || typeof e.exercise === 'string') || !STATUSES.has(e.status as string)) return null;
      exercises[slot] = e as unknown as SlotDraft;
    }
    const { startNow: storedChoice, ...v2 } = raw;
    return {
      ...(v2 as unknown as GymDraft),
      ...(isStartNow(storedChoice) ? { startNow: { slot: storedChoice.slot, exercise: storedChoice.exercise } } : {}),
      busy: Array.isArray(raw.busy) ? raw.busy.filter((b): b is string => typeof b === 'string') : [],
      exercises,
      order: isOrder(raw.order) ? raw.order : undefined,
      warmup: isTimer(raw.warmup) ? raw.warmup : idleTimer(),
      finisher: isTimer(raw.finisher) ? raw.finisher : idleTimer(),
      rest: isRest(raw.rest) ? raw.rest : null,
      holdIncrease: raw.holdIncrease === true ? true : undefined,
      suggested: raw.suggested === true ? true : undefined,
    };
  }

  for (const slot of SLOTS as readonly SlotId[]) {
    const e = stored[slot];
    if (e === undefined) {
      exercises[slot] = slotFor(slot, { exercise: slot, status: 'main' }, planWeek, {});
      continue;
    }
    if (!isObj(e) || !isSets(e.sets)) return null;
    const swap = typeof e.swapId === 'string' ? exerciseInfo(e.swapId) : null;
    const isSwap = swap !== null && !swap.isMain && swap.slot === slot;
    exercises[slot] = {
      exercise: isSwap ? swap.id : slot,
      status: isSwap ? 'swap' : 'main',
      weightText: typeof e.weightText === 'string' ? e.weightText : '',
      unit: e.unit === 'kg' ? 'kg' : 'lb',
      sets: e.sets,
    };
  }
  return {
    v: 2,
    clientId: raw.clientId,
    sequenceNo: seq,
    localDate: raw.localDate,
    startedAt: raw.startedAt,
    gymClientId: null,
    equipment: clone(PRESETS[NO_GYM_EQUIPMENT]),
    busy: [],
    exercises,
    warmup: isTimer(raw.warmup) ? raw.warmup : idleTimer(),
    finisher: isTimer(raw.finisher) ? raw.finisher : idleTimer(),
    rest: isRest(raw.rest) ? raw.rest : null,
  };
}

export function loadDraft(): GymDraft | null {
  try {
    const raw = Storage.getItemSync(DRAFT_KEY);
    if (!raw) return null;
    return upgradeDraft(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveDraft(draft: GymDraft): void {
  try {
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage failure must never break logging; the in-memory draft still works.
  }
}

export function clearDraft(): void {
  try {
    Storage.removeItemSync(DRAFT_KEY);
  } catch {
    // ignore
  }
}

const gymRekeyListeners = new Set<(from: string, to: string) => void>();

/**
 * The open gym day follows a re-key of its gym (see rekeyDraftGym). Returns unsubscribe.
 * The screen holds the draft in memory and saves it on every edit, so it must patch its
 * own copy too, or its next edit would write the old clientId back.
 */
export function onDraftGymRekeyed(listener: (from: string, to: string) => void): () => void {
  gymRekeyListeners.add(listener);
  return () => void gymRekeyListeners.delete(listener);
}

/**
 * A foreign 409 re-keyed gym `from` to `to` (sync onRekey): the stored draft at that gym
 * names the new clientId, so the session saves at the gym (an unknown uuid would go out
 * as null) and the delete in-use check keeps matching. The open screen is told too.
 */
export function rekeyDraftGym(from: string, to: string): void {
  const d = loadDraft();
  if (d?.gymClientId === from) saveDraft({ ...d, gymClientId: to });
  for (const l of [...gymRekeyListeners]) l(from, to);
}

/** The gym the open session is at (its clientId), or null when no session is open or it has no gym. */
export function openSessionGymRef(): string | null {
  const gym = loadDraft()?.gymClientId;
  return typeof gym === 'string' && gym.length > 0 ? gym : null;
}
