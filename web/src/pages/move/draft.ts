/**
 * The in-progress gym session on the web: pure TypeScript, kept in localStorage on every change so a
 * reload never loses it. Ported from app/src/features/gym/draft.ts (the draft's shape, sets, warm-up
 * rows, per-set weights and variants, Do later, added lifts and toSessionInput), cut to what the web
 * does: no voice, no notifications, no repeats, no plate maths.
 */
import { GYM_DRAFT_PREFIX } from '../../data/localData';
import { canDo, isCatalogLift, MAX_SETS_PER_LIFT, PRESETS, selectExercise, setsFor, weekOf, type EquipmentProfileValue, type WeightUnit } from '@nokaru/shared/gym';
import { SLOTS } from '@nokaru/shared/gym/equipment';
import { EQUIPMENT_DATA } from '@nokaru/shared/gym/equipment-data';
import type { SlotOutcome, WorkoutSessionInput } from '@nokaru/shared/schemas';
import { setsInWeek, type PlanDay, type PlanLift } from '@nokaru/shared/gym/plans';
import { liftInfo } from '../../data/gym';
import type { SkipReasonValue } from './copy';
import {
  formatWeight,
  MAX_WEIGHT,
  REST_SECONDS,
  startWeightText,
  suggestedWarmupWeight,
  WARMUP_1_REPS,
  WARMUP_1_REST_SECONDS,
  WARMUP_2_REPS,
  WARMUP_2_REST_SECONDS,
  warmupSteps,
  type GymRow,
  type LastWeight,
  type SlotId,
} from './rules';

const SLOT_IDS = SLOTS as readonly SlotId[];

/** At most this many added lifts in one session (draft.ts MAX_ADDED_LIFTS). */
export const MAX_ADDED_LIFTS = 8;
/** `slots` holds at most 20 entries (MAX_SLOTS): on a plan day the plan's lifts come first. */
const MAX_SLOT_ENTRIES = 20;
export const maxAddedLifts = (d: Pick<GymDraft, 'plan'>) => Math.min(MAX_ADDED_LIFTS, MAX_SLOT_ENTRIES - (d.plan?.lifts.length ?? 0));
/** At most this many sets in one session (MAX_SETS in @nokaru/shared/schemas). */
export const MAX_SESSION_SETS = 60;
export const WARMUP_MINUTES = 5;
export const FINISHER_MINUTES = 10;

export interface DraftSet {
  setIndex: number;
  warmup: boolean;
  reps: number;
  done: boolean;
  doneAt?: number;
  /** A warm-up row: 2 is the ramp; absent is warm-up 1. */
  step?: 2;
  /** The set's own weight; absent, it follows its default (warm-up: the suggestion; working: the lift's weight). */
  weight?: number;
  adjusted?: true;
  /** A plan slot's set done as another of the slot's variants: its exercise id (saved as the set's swapId). */
  variant?: string;
}

export interface DraftExercise {
  /** The lift's weight as typed; every working set without its own weight uses it. */
  weightText: string;
  unit: WeightUnit;
  sets: DraftSet[];
  /** A warm-up was removed: warm-up rows no longer follow the weight. */
  warmupsFixed?: true;
}

export interface SlotDraft extends DraftExercise {
  exercise: string | null;
  status: 'main' | 'swap' | 'lastUsed' | 'skip' | 'allBusy';
  skippedForSession?: true;
}

export interface AddedLift extends DraftExercise {
  id: string;
  kept?: true;
  notSetUp?: true;
  skipped?: true;
  /** Why it was skipped today (sent as the slot's `reason`). */
  skipReason?: SkipReasonValue;
}

/**
 * One lift of a custom plan's day (training-plans.md §5). Its draft key is `plan:<lift key>`, so it
 * can't collide with a slot id or an added lift's exercise id.
 */
export interface PlanLiftDraft extends DraftExercise {
  key: string;
  exerciseId: string;
  /** Done as another lift (saved as the sets' `swapId`, the slot's outcome `swapped`). */
  doneAs?: string;
  required: number;
  optional: number;
  repMin: number;
  repMax: number;
  restSec: number;
  progression: PlanLift['progression'];
  note?: string | null;
  skipped?: true;
  skipReason?: SkipReasonValue;
  /** This gym can't do it (as an added lift's): skipped with equipment_missing unless done anyway. */
  notSetUp?: true;
}

/** The custom plan a session is done on: the four saved fields, and what the screen shows. */
export interface PlanSessionDraft {
  planId: string;
  planDay: string;
  planRevision: number;
  planWeekNo: number;
  planName: string;
  dayName: string;
  beyondPlan: boolean;
  lifts: PlanLiftDraft[];
}

export interface CardioTimer {
  endAt: number | null;
  startedAt: number | null;
  doneMinutes: number | null;
}

export interface RestState {
  endAt: number;
  durationMs: number;
  /** The lift whose set started it. */
  after: string;
}

export interface GymDraft {
  v: 'web1';
  clientId: string;
  sequenceNo: number;
  localDate: string;
  startedAt: string;
  /** The gym's documentId (what the server stores), or null with no gym. */
  gymId: string | null;
  gymName: string | null;
  /** The gym's equipment, frozen at start (no gym: the big-box preset, as the app). */
  equipment: EquipmentProfileValue;
  exercises: Record<SlotId, SlotDraft>;
  order?: SlotId[];
  added?: AddedLift[];
  warmup: CardioTimer;
  finisher: CardioTimer;
  rest: RestState | null;
  /** The lift picked to do now (a click on its card): it stays current while it has a set left. */
  focus?: string;
  effort: number | null;
  notes: string;
  /** Set when the session is a day of the user's active custom plan (frozen at Start, §7). */
  plan?: PlanSessionDraft;
  /** A plan session's `planWeek`: the highest built-in session's (§5), not derived from the number. */
  planWeek?: number;
}

/* ---------- lookups ---------- */

export const isSlot = (key: string): key is SlotId => (SLOT_IDS as readonly string[]).includes(key);
export const PLAN_KEY_PREFIX = 'plan:';
export const isPlanKey = (key: string) => key.startsWith(PLAN_KEY_PREFIX);
export const planLiftOf = (d: Pick<GymDraft, 'plan'>, key: string): PlanLiftDraft | null =>
  isPlanKey(key) ? (d.plan?.lifts.find((l) => PLAN_KEY_PREFIX + l.key === key) ?? null) : null;
/** Plan lifts done today: not skipped, and not one this gym can't do. */
export const livePlanLifts = (d: Pick<GymDraft, 'plan'>): PlanLiftDraft[] => (d.plan?.lifts ?? []).filter((l) => !l.skipped && !l.notSetUp);
export const planWeekOf = (d: Pick<GymDraft, 'sequenceNo'>) => weekOf(d.sequenceNo).planWeek;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const idle = (): CardioTimer => ({ endAt: null, startedAt: null, doneMinutes: null });

/** The exercise a lift is done as: the slot's pick, or the added lift's own id. */
export function exerciseOf(d: GymDraft, key: string): string | null {
  if (isSlot(key)) return d.exercises[key].exercise;
  if (isPlanKey(key)) {
    const l = planLiftOf(d, key);
    return l ? (l.doneAs ?? l.exerciseId) : null;
  }
  return d.added?.find((a) => a.id === key)?.id ?? null;
}

export function exOf(d: GymDraft, key: string): DraftExercise | null {
  if (isSlot(key)) return d.exercises[key];
  if (isPlanKey(key)) return planLiftOf(d, key);
  return d.added?.find((a) => a.id === key) ?? null;
}

export function withEx(d: GymDraft, key: string, f: (x: DraftExercise) => DraftExercise): GymDraft {
  if (isSlot(key)) return { ...d, exercises: { ...d.exercises, [key]: f(d.exercises[key]) as SlotDraft } };
  if (isPlanKey(key)) {
    if (!d.plan || !planLiftOf(d, key)) return d;
    return { ...d, plan: { ...d.plan, lifts: d.plan.lifts.map((l) => (PLAN_KEY_PREFIX + l.key === key ? (f(l) as PlanLiftDraft) : l)) } };
  }
  if (!d.added?.some((a) => a.id === key)) return d;
  return { ...d, added: d.added.map((a) => (a.id === key ? (f(a) as AddedLift) : a)) };
}

/** The plan's sets for a lift this week (setsFor: a slot by its slot, an added lift by its id). */
export function prescription(d: GymDraft, key: string) {
  const l = planLiftOf(d, key);
  if (l) return { requiredSets: l.required, optionalSets: l.optional, maxSets: l.required + l.optional };
  return setsFor({ planWeek: planWeekOf(d), exercise: key, lighterWeek: false });
}

export function liftLabel(d: GymDraft, key: string): string {
  const ex = exerciseOf(d, key) ?? key;
  return liftInfo(ex)?.name ?? liftInfo(key)?.name ?? ex;
}

/** The slots in the day's order: program order, unless Do later moved one. */
export const slotOrder = (d: GymDraft): SlotId[] => (d.order ? [...d.order] : [...SLOT_IDS]);

/** Slots with something to do this session. */
export const possibleSlots = (d: GymDraft): SlotId[] => SLOT_IDS.filter((s) => d.exercises[s].exercise !== null && !d.exercises[s].skippedForSession);

/** Added lifts done today: not skipped, and not a kept lift this gym can't do. */
export const liveAdded = (d: Pick<GymDraft, 'added'>): AddedLift[] => (d.added ?? []).filter((a) => !a.skipped && !a.notSetUp);

/** Every lift the day can work on, in order: the plan's slots, then the added lifts. */
export function liveKeys(d: GymDraft): string[] {
  const open = possibleSlots(d);
  const plan = livePlanLifts(d).map((l) => PLAN_KEY_PREFIX + l.key);
  return [...slotOrder(d).filter((s) => open.includes(s)), ...plan, ...liveAdded(d).map((a) => a.id)];
}

const requiredLeft = (x: DraftExercise, required: number) => x.sets.some((s) => !s.done && !s.warmup && s.setIndex <= required);
const anyLeft = (x: DraftExercise) => x.sets.some((s) => !s.done && !s.warmup);

/** The lift to do now: the one picked (while it has a set left), else the first with a required set left, else any set left. */
export function currentKey(d: GymDraft): string | null {
  const keys = liveKeys(d);
  if (d.focus && keys.includes(d.focus)) {
    const x = exOf(d, d.focus);
    if (x && anyLeft(x)) return d.focus;
  }
  return (
    keys.find((k) => requiredLeft(exOf(d, k)!, prescription(d, k).requiredSets)) ?? keys.find((k) => anyLeft(exOf(d, k)!)) ?? null
  );
}

/* ---------- weights ---------- */

export function parseWeight(text: string): number {
  const n = Number.parseFloat(text.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.min(MAX_WEIGHT, n) : 0;
}
const clampWeight = (w: number) => (Number.isFinite(w) ? Math.max(0, Math.min(MAX_WEIGHT, Math.round(w * 100) / 100)) : 0);

/** Set `i`'s weight as shown and saved: its own, else a warm-up's suggestion or the lift's weight. */
export function setWeight(x: DraftExercise, i: number): number {
  const s = x.sets[i];
  if (!s) return 0;
  if (typeof s.weight === 'number' && Number.isFinite(s.weight)) return clampWeight(s.weight);
  const lift = parseWeight(x.weightText);
  return s.warmup ? suggestedWarmupWeight(s.step === 2 ? 2 : 1, lift, x.unit) : lift;
}

/**
 * The ramp (warm-up 2) follows the lift's weight until a working set is done or a warm-up was
 * removed (warmupSync.ts): added when the weight allows, taken away only while untouched.
 */
function syncRamp(x: DraftExercise): DraftExercise {
  if (x.warmupsFixed || x.sets.some((s) => s.done && !s.warmup)) return x;
  const first = x.sets.findIndex((s) => s.warmup && s.step !== 2);
  if (first < 0) return x;
  const wantRamp = warmupSteps(parseWeight(x.weightText), x.unit).includes(2);
  const ramp = x.sets.findIndex((s) => s.warmup && s.step === 2);
  if (wantRamp && ramp < 0) {
    const sets = [...x.sets];
    sets.splice(first + 1, 0, { setIndex: 0, warmup: true, reps: WARMUP_2_REPS, done: false, step: 2 });
    return { ...x, sets };
  }
  if (!wantRamp && ramp >= 0) {
    const r = x.sets[ramp];
    if (!r.done && r.weight === undefined) return { ...x, sets: x.sets.filter((_, i) => i !== ramp) };
  }
  return x;
}

/** The lift's weight typed: what every working set without its own weight uses. */
export function setLiftWeight(x: DraftExercise, text: string): DraftExercise {
  return syncRamp({ ...x, weightText: text });
}

/**
 * Set `i`'s weight changed in place. A warm-up or a done set keeps it as its own. A set not done yet:
 * the first working set before any is done sets the lift's weight (the rest follow it); a later one
 * takes it, and so do the sets after it that aren't done (draft.ts applyToSetsAfter).
 */
export function editSetWeight(x: DraftExercise, i: number, weight: number): DraftExercise {
  const s = x.sets[i];
  if (!s) return x;
  const w = clampWeight(weight);
  if (s.warmup || s.done) return { ...x, sets: x.sets.map((p, j) => (j === i ? { ...p, weight: w, adjusted: true as const } : p)) };
  const working = x.sets.filter((p) => !p.warmup);
  const firstWorking = x.sets.findIndex((p) => !p.warmup);
  if (i === firstWorking && !working.some((p) => p.done)) {
    const sets = x.sets.map((p) => {
      if (p.warmup || p.done) return p;
      const { weight: _w, adjusted: _a, ...rest } = p;
      return rest;
    });
    return syncRamp({ ...x, sets, weightText: formatWeight(w) });
  }
  return { ...x, sets: x.sets.map((p, j) => (j === i || (j > i && !p.done && !p.warmup) ? { ...p, weight: w, adjusted: true as const } : p)) };
}

export function editSetReps(x: DraftExercise, i: number, reps: number): DraftExercise {
  const r = Math.max(0, Math.min(50, Math.round(Number.isFinite(reps) ? reps : 0)));
  return { ...x, sets: x.sets.map((p, j) => (j === i ? { ...p, reps: r } : p)) };
}

/** Set `i` ticked or unticked; ticked, it keeps the weight its row showed (draft.ts tickSet). */
export function tickSet(x: DraftExercise, i: number, at: number): DraftExercise {
  const s = x.sets[i];
  if (!s) return x;
  const shown = setWeight(x, i);
  const sets = x.sets.map((p, j) => {
    if (j !== i) return p;
    if (!p.done) return { ...p, done: true, doneAt: at, ...(p.adjusted ? {} : p.warmup || shown > 0 ? { weight: shown } : {}) };
    const { doneAt: _d, ...rest } = p;
    const back = { ...rest, done: false };
    if (back.adjusted) return back;
    const { weight: _w, ...plain } = back;
    return plain;
  });
  return { ...x, sets };
}

/** "Add a set" at the end, up to MAX_SETS_PER_LIFT: the plan's reps, and the weight above when that was its own. */
export function addWorkingSet(x: DraftExercise, reps: number): DraftExercise {
  const working = x.sets.filter((s) => !s.warmup);
  if (working.length >= MAX_SETS_PER_LIFT) return x;
  const above = working[working.length - 1];
  const own = above?.adjusted && typeof above.weight === 'number' ? { weight: above.weight, adjusted: true as const } : {};
  return { ...x, sets: [...x.sets, { setIndex: working.length + 1, warmup: false, reps: above?.reps ?? reps, done: false, ...own }] };
}

/** The last working set taken away again, while it isn't done and is past the plan's required sets. */
export function removeLastSet(x: DraftExercise, required: number): DraftExercise {
  const last = x.sets.length - 1;
  const s = x.sets[last];
  if (!s || s.warmup || s.done || s.setIndex <= required) return x;
  return { ...x, sets: x.sets.slice(0, last) };
}

/** A warm-up row removed; no warm-up comes back for the lift. */
export function removeWarmup(x: DraftExercise, i: number): DraftExercise {
  if (!x.sets[i]?.warmup || x.sets[i].done) return x;
  return { ...x, warmupsFixed: true, sets: x.sets.filter((_, j) => j !== i) };
}

/* ---------- variants ("Done as", draft.ts slotVariants / chooseVariant) ---------- */

export function slotVariants(d: GymDraft, slot: SlotId): string[] {
  const cur = d.exercises[slot].exercise;
  const candidates = (PRESET_CANDIDATES[slot] ?? []).filter((id) => canDo(d.equipment, id) || id === cur);
  if (cur && !candidates.includes(cur)) candidates.push(cur);
  return candidates;
}
const PRESET_CANDIDATES = EQUIPMENT_DATA.slotCandidates as unknown as Record<string, string[]>;
/** A slot's candidates in library order (main, then swaps). */
export const candidatesFor = (slot: SlotId): string[] => [...(PRESET_CANDIDATES[slot] ?? [])];

function lastDoneVariant(x: SlotDraft): string | null {
  const done = x.sets.filter((s) => s.done && !s.warmup);
  const l = done[done.length - 1];
  return l ? (l.variant ?? x.exercise) : null;
}

/** What set `i` is (or will be) done as. */
export function variantOfSet(x: SlotDraft, i: number): string | null {
  const s = x.sets[i];
  if (!s) return x.exercise;
  if (s.variant) return s.variant;
  if (!s.done && !s.warmup) return lastDoneVariant(x) ?? x.exercise;
  return x.exercise;
}

/** Set `i` done as `id`; its weight follows that variant (this session's, else its history). */
export function chooseVariant(x: SlotDraft, i: number, id: string, last: Record<string, LastWeight>): SlotDraft {
  const s = x.sets[i];
  if (!s || s.done || s.warmup) return x;
  const { variant: _v, weight: _w, adjusted: _a, ...base } = s;
  const isLift = id === x.exercise;
  const earlier = [...x.sets.slice(0, i)].reverse().find((p) => p.done && !p.warmup && (p.variant ?? x.exercise) === id && typeof p.weight === 'number');
  const explicit = !isLift || (lastDoneVariant(x) ?? x.exercise) !== id;
  let next: DraftSet = explicit ? { ...base, variant: id } : base;
  if (earlier) next = { ...next, weight: earlier.weight!, adjusted: true };
  else if (!isLift) {
    const w = parseWeight(startWeightText(last[id], id).weightText);
    if (w > 0) next = { ...next, weight: w, adjusted: true };
  }
  return { ...x, sets: x.sets.map((p, j) => (j === i ? next : p)) };
}

/* ---------- building a session ---------- */

function freshSets(exercise: string, required: number, withWarmup: boolean, weight: number, unit: WeightUnit, repsPrefill?: number): DraftSet[] {
  const info = liftInfo(exercise);
  const reps = repsPrefill ?? info?.repRange[0] ?? 10;
  const sets: DraftSet[] = [];
  if (withWarmup) {
    for (const step of warmupSteps(weight, unit)) sets.push(step === 2 ? { setIndex: 0, warmup: true, reps: WARMUP_2_REPS, done: false, step: 2 } : { setIndex: 0, warmup: true, reps: WARMUP_1_REPS, done: false });
  }
  for (let i = 1; i <= required; i++) sets.push({ setIndex: i, warmup: false, reps, done: false });
  return sets;
}

export function createDraft(args: {
  clientId: string;
  sequenceNo: number;
  localDate: string;
  now: number;
  gym: GymRow | null;
  lastUsed: Record<SlotId, string | null>;
  last: Record<string, LastWeight>;
  kept: readonly string[];
  defaultUnit: WeightUnit;
}): GymDraft {
  const planWeek = weekOf(args.sequenceNo).planWeek;
  const equipment = clone((args.gym?.equipment ?? PRESETS['big-box']) as EquipmentProfileValue);
  const exercises = {} as Record<SlotId, SlotDraft>;
  let first = true;
  for (const slot of SLOT_IDS) {
    const sel = selectExercise({ equipment, slot, busy: [], lastUsed: args.lastUsed[slot] ?? null });
    if (sel.exercise === null) {
      exercises[slot] = { exercise: null, status: sel.status, weightText: '', unit: args.defaultUnit, sets: [] };
      continue;
    }
    const w = startWeightText(args.last[sel.exercise], sel.exercise);
    const unit = w.unit ?? args.defaultUnit;
    const required = setsFor({ planWeek, exercise: slot, lighterWeek: false }).requiredSets;
    // Warm-up rows: the lifts the library marks, plus the session's first lift (warmupSync.ts)
    const warm = Boolean(liftInfo(slot)?.warmupSet) || first;
    first = false;
    exercises[slot] = { exercise: sel.exercise, status: sel.status, weightText: w.weightText, unit, sets: freshSets(slot, required, warm, Number.parseFloat(w.weightText) || 0, unit) };
  }
  let d: GymDraft = {
    v: 'web1',
    clientId: args.clientId,
    sequenceNo: args.sequenceNo,
    localDate: args.localDate,
    startedAt: new Date(args.now).toISOString(),
    gymId: args.gym?.documentId ?? null,
    gymName: args.gym?.name ?? null,
    equipment,
    exercises,
    warmup: idle(),
    finisher: idle(),
    rest: null,
    effort: null,
    notes: '',
  };
  for (const id of args.kept) d = addLift(d, id, { kept: true, notSetUp: !canDo(equipment, id), last: args.last, defaultUnit: args.defaultUnit });
  return d;
}

/**
 * A day of the user's active custom plan (training-plans.md §5, §7): the six built-in slots are off,
 * and the day's lifts take their sets from `setsInWeek`, reps from the plan's range and rest from the
 * lift. The plan is frozen here; later edits apply from the next Start.
 *
 * App-side calls kept in one place (agreed with App 1, #855): reps pre-fill at `repMin`; warm-up rows on
 * a lift marked `warmup`, and on the day's first lift in plan order. The phone warms up the lift started
 * first; the web has no such moment when the draft is built, and App 1 agreed plan order is fine.
 */
export function createPlanDraft(args: {
  clientId: string;
  sequenceNo: number;
  planWeek: number;
  localDate: string;
  now: number;
  gym: GymRow | null;
  last: Record<string, LastWeight>;
  kept: readonly string[];
  defaultUnit: WeightUnit;
  plan: { documentId: string; name: string; revision: number; weeks: number; weekSets: { fromWeek: number; setsDelta: number }[]; lighterWeeks: number[] };
  day: PlanDay;
  week: number;
  beyondPlan: boolean;
}): GymDraft {
  const equipment = clone((args.gym?.equipment ?? PRESETS['big-box']) as EquipmentProfileValue);
  const exercises = {} as Record<SlotId, SlotDraft>;
  for (const slot of SLOT_IDS) exercises[slot] = { exercise: null, status: 'skip', weightText: '', unit: args.defaultUnit, sets: [] };
  const lifts = args.day.lifts.map((lift, i): PlanLiftDraft => {
    const p = setsInWeek(args.plan, lift, args.week);
    const hist = args.last[lift.exerciseId];
    // 'reps' and 'none' never suggest more weight (§6): they start at last time's.
    const w = hist
      ? lift.progression === 'double'
        ? startWeightText(hist, lift.exerciseId, { min: lift.repMin, max: lift.repMax })
        : { weightText: formatWeight(hist.weight), unit: hist.unit }
      : lift.startWeight ? { weightText: formatWeight(lift.startWeight.weight), unit: lift.startWeight.unit } : { weightText: '', unit: null };
    const unit = w.unit ?? args.defaultUnit;
    const warm = lift.warmup || i === 0;
    return {
      key: lift.key,
      exerciseId: lift.exerciseId,
      required: p.requiredSets,
      optional: p.optionalSets,
      repMin: lift.repMin,
      repMax: lift.repMax,
      restSec: lift.restSec,
      progression: lift.progression,
      note: lift.note ?? null,
      weightText: w.weightText,
      unit,
      sets: freshSets(lift.exerciseId, p.requiredSets, warm, Number.parseFloat(w.weightText) || 0, unit, lift.repMin),
      ...(canDo(equipment, lift.exerciseId) ? {} : { notSetUp: true as const }),
    };
  });
  let d: GymDraft = {
    v: 'web1',
    clientId: args.clientId,
    sequenceNo: args.sequenceNo,
    localDate: args.localDate,
    startedAt: new Date(args.now).toISOString(),
    gymId: args.gym?.documentId ?? null,
    gymName: args.gym?.name ?? null,
    equipment,
    exercises,
    warmup: idle(),
    finisher: idle(),
    rest: null,
    effort: null,
    notes: '',
    planWeek: args.planWeek,
    plan: {
      planId: args.plan.documentId,
      planDay: args.day.key,
      planRevision: args.plan.revision,
      planWeekNo: args.week,
      planName: args.plan.name,
      dayName: args.day.name,
      beyondPlan: args.beyondPlan,
      lifts,
    },
  };
  for (const id of args.kept) d = addLift(d, id, { kept: true, notSetUp: !canDo(equipment, id), last: args.last, defaultUnit: args.defaultUnit });
  return d;
}

/** Skip a plan lift for today with a reason, or bring it back (null). Only before any set is ticked. */
export function skipPlanLift(d: GymDraft, key: string, reason: SkipReasonValue | null): GymDraft {
  const l = planLiftOf(d, key);
  if (!l || (reason && hasDoneSet(l))) return d;
  return withEx(d, key, (x) => {
    const { skipped: _s, skipReason: _r, ...rest } = x as PlanLiftDraft;
    return reason ? { ...rest, skipped: true as const, skipReason: reason } : rest;
  });
}

/** A plan lift this gym can't do, done anyway. */
export function doPlanLiftAnyway(d: GymDraft, key: string): GymDraft {
  return withEx(d, key, (x) => {
    const { notSetUp: _n, ...rest } = x as PlanLiftDraft;
    return rest;
  });
}

/** Swaps for a plan lift, before any set is ticked: a built-in slot's swaps when the lift is one, else none. */
export function planSwapOptions(d: GymDraft, key: string): string[] {
  const l = planLiftOf(d, key);
  if (!l || hasDoneSet(l) || !isSlot(l.exerciseId)) return [];
  const cur = l.doneAs ?? l.exerciseId;
  return [l.exerciseId, ...candidatesFor(l.exerciseId)].filter((id, i, a) => a.indexOf(id) === i && id !== cur && canDo(d.equipment, id) && !inSessionIds(d).has(id));
}

/** The plan lift is done as `exercise` (back to itself clears the swap); the sets stay, the weight is its own pre-fill. */
export function swapPlanLift(d: GymDraft, key: string, exercise: string, last: Record<string, LastWeight>): GymDraft {
  const l = planLiftOf(d, key);
  if (!l || hasDoneSet(l)) return d;
  const w = startWeightText(last[exercise], exercise, { min: l.repMin, max: l.repMax });
  const sets = l.sets.map((s) => {
    if (s.warmup) return s;
    const { weight: _w, adjusted: _a, ...rest } = s;
    return rest;
  });
  const { doneAs: _d, notSetUp: _n, ...rest } = l;
  return withEx(d, key, () => syncRamp({ ...rest, sets, weightText: w.weightText, unit: w.unit ?? l.unit, ...(exercise !== l.exerciseId ? { doneAs: exercise } : {}) } as PlanLiftDraft));
}

/** Every exercise id in today's session: the picker hides them. */
export function inSessionIds(d: GymDraft): Set<string> {
  const ids = new Set<string>();
  for (const slot of SLOT_IDS) {
    ids.add(slot);
    const pick = d.exercises[slot].exercise;
    if (pick) ids.add(pick);
  }
  for (const l of d.plan?.lifts ?? []) {
    ids.add(l.exerciseId);
    if (l.doneAs) ids.add(l.doneAs);
  }
  for (const a of d.added ?? []) ids.add(a.id);
  return ids;
}

/** "Add a lift": a catalogue lift at the end, with the week's sets, a warm-up when it has one, and its own pre-fill. */
export function addLift(d: GymDraft, id: string, opts: { kept?: boolean; notSetUp?: boolean; last: Record<string, LastWeight>; defaultUnit: WeightUnit }): GymDraft {
  const info = liftInfo(id);
  if (!info || !isCatalogLift(id) || isSlot(id)) return d;
  if (inSessionIds(d).has(id) || (d.added?.length ?? 0) >= maxAddedLifts(d)) return d;
  const { requiredSets } = setsFor({ planWeek: planWeekOf(d), exercise: id, lighterWeek: false });
  const w = startWeightText(opts.last[id], id);
  const unit = w.unit ?? opts.defaultUnit;
  const lift: AddedLift = {
    id,
    weightText: w.weightText,
    unit,
    sets: freshSets(id, requiredSets, info.warmupSet, Number.parseFloat(w.weightText) || 0, unit),
    ...(opts.kept ? { kept: true as const } : {}),
    ...(opts.notSetUp ? { notSetUp: true as const } : {}),
  };
  return { ...d, added: [...(d.added ?? []), lift] };
}

const hasDoneSet = (x: DraftExercise) => x.sets.some((s) => s.done);

/** Before any of its sets is ticked, an added lift can be removed from today; after, it's Skip. */
export function removeAddedLift(d: GymDraft, id: string): GymDraft {
  const a = d.added?.find((x) => x.id === id);
  if (!a || hasDoneSet(a)) return d;
  const added = d.added!.filter((x) => x.id !== id);
  return { ...d, added: added.length > 0 ? added : undefined };
}

export function skipAddedLift(d: GymDraft, id: string, reason: SkipReasonValue | null): GymDraft {
  return withEx(d, id, (x) => {
    const { skipped: _s, skipReason: _r, ...rest } = x as AddedLift;
    return reason ? { ...rest, skipped: true as const, skipReason: reason } : rest;
  });
}

export function doAddedAnyway(d: GymDraft, id: string): GymDraft {
  return withEx(d, id, (x) => {
    const { notSetUp: _n, ...rest } = x as AddedLift;
    return rest;
  });
}

export function markKept(d: GymDraft, id: string, kept: boolean): GymDraft {
  return withEx(d, id, (x) => {
    const { kept: _k, ...rest } = x as AddedLift;
    return kept ? { ...rest, kept: true as const } : rest;
  });
}

/** Do later: the slot moves after the last slot that still has a set to do. */
export function doLater(d: GymDraft, slot: SlotId): GymDraft {
  const open = new Set(possibleSlots(d).filter((s) => s !== slot && d.exercises[s].sets.some((x) => !x.done)));
  const rest = slotOrder(d).filter((s) => s !== slot);
  let at = rest.length;
  while (at > 0 && !open.has(rest[at - 1])) at--;
  if (at === 0) at = rest.length;
  const moved: GymDraft = { ...d, order: [...rest.slice(0, at), slot, ...rest.slice(at)] };
  if (d.focus === slot) delete moved.focus;
  return moved;
}

/** Skip for today (swap.ts skipForSession), or bring it back. Only before any of its sets is ticked. */
export function skipSlot(d: GymDraft, slot: SlotId, on: boolean): GymDraft {
  const x = d.exercises[slot];
  if (on && hasDoneSet(x)) return d;
  const { skippedForSession: _s, ...rest } = x;
  return { ...d, exercises: { ...d.exercises, [slot]: on ? { ...rest, skippedForSession: true as const } : rest } };
}

/** The slot's plan swaps this gym can do (swap.ts swapOptions), before any set is ticked. */
export function swapOptions(d: GymDraft, slot: SlotId): string[] {
  const x = d.exercises[slot];
  if (hasDoneSet(x)) return [];
  return candidatesFor(slot).filter((id) => id !== x.exercise && canDo(d.equipment, id));
}

/** The slot does `exercise` instead: the sets stay, the weight is that exercise's own pre-fill. */
export function swapTo(d: GymDraft, slot: SlotId, exercise: string, last: Record<string, LastWeight>): GymDraft {
  const cur = d.exercises[slot];
  if (hasDoneSet(cur)) return d;
  const w = startWeightText(last[exercise], exercise);
  const sets = cur.sets.map((s) => {
    if (s.warmup) return s;
    const { weight: _w, adjusted: _a, variant: _v, ...rest } = s;
    return rest;
  });
  return withEx(d, slot, () => syncRamp({ ...cur, sets, exercise, status: exercise === slot ? 'main' : 'swap', weightText: w.weightText, unit: w.unit ?? cur.unit } as SlotDraft));
}

/* ---------- ticking and rest ---------- */

/** The rest after set `i` is ticked: a warm-up's own (45 s, 60 s for the ramp), else 90 s. */
export function restSecondsAfter(s: DraftSet): number {
  if (!s.warmup) return REST_SECONDS;
  return s.step === 2 ? WARMUP_2_REST_SECONDS : WARMUP_1_REST_SECONDS;
}

/** Tick (or untick) set `i` of a lift; a tick starts the rest. */
export function tick(d: GymDraft, key: string, i: number, now: number): GymDraft {
  const x = exOf(d, key);
  const s = x?.sets[i];
  if (!x || !s) return d;
  let next = withEx(d, key, (e) => tickSet(e, i, now));
  if (!s.done) {
    const own = !s.warmup ? planLiftOf(d, key)?.restSec : undefined;
    const ms = (own ?? restSecondsAfter(s)) * 1000;
    next = { ...next, rest: { endAt: now + ms, durationMs: ms, after: key } };
    // A slot's next set takes the variant just used, so the card shows what the next tick logs
    if (isSlot(key)) {
      const sx = next.exercises[key];
      const v = variantOfSet(sx, i);
      const nextIdx = sx.sets.findIndex((p, j) => j > i && !p.done && !p.warmup && !p.variant);
      if (v && v !== sx.exercise && nextIdx >= 0) next = withEx(next, key, () => chooseVariant(sx, nextIdx, v, {}));
    }
  } else if (next.rest?.after === key) {
    next = { ...next, rest: null };
  }
  return next;
}

/** The set the keyboard ticks next: the first not-done set of the current lift (warm-ups first). */
export function nextSetOf(d: GymDraft, key: string): number {
  const x = exOf(d, key);
  return x ? x.sets.findIndex((s) => !s.done) : -1;
}

/* ---------- counts ---------- */

export function setsLeft(d: GymDraft): number {
  let n = 0;
  for (const k of liveKeys(d)) n += exOf(d, k)!.sets.filter((s) => !s.warmup && !s.done).length;
  return n;
}
export function doneSetCount(d: GymDraft): number {
  let n = 0;
  for (const k of liveKeys(d)) n += exOf(d, k)!.sets.filter((s) => !s.warmup && s.done).length;
  return n;
}
export function sessionSetCount(d: GymDraft): number {
  let n = 0;
  for (const k of liveKeys(d)) n += exOf(d, k)!.sets.length;
  return n;
}

/* ---------- cardio ---------- */

export function cardioDone(t: CardioTimer, minutes: number): CardioTimer {
  return { endAt: null, startedAt: t.startedAt, doneMinutes: Math.max(0, Math.min(90, Math.round(minutes))) };
}
export const elapsedMinutes = (t: CardioTimer, now: number) => (t.startedAt ? Math.max(0, Math.round((now - t.startedAt) / 60_000)) : 0);

/* ---------- saving: app/src/features/gym/draft.ts toSessionInput, data.ts saveSession ---------- */

/** The added lifts' `slots` entries: done ordered by first done set; else skipped with its reason. */
export function addedSlotOutcomes(d: Pick<GymDraft, 'added'>, orderFrom = 0): SlotOutcome[] {
  const all = d.added ?? [];
  const firstDone = (a: AddedLift) => {
    const times = a.sets.filter((s) => s.done && !s.warmup).map((s) => (Number.isFinite(s.doneAt) ? s.doneAt! : Number.MAX_SAFE_INTEGER));
    return times.length > 0 ? Math.min(...times) : null;
  };
  const done = all
    .filter((a) => !a.skipped && !a.notSetUp && firstDone(a) !== null)
    .map((a, i) => ({ id: a.id, at: firstDone(a)!, i }))
    .sort((x, y) => x.at - y.at || x.i - y.i);
  const order = new Map(done.map((x, k) => [x.id, orderFrom + k + 1]));
  return all.map((a): SlotOutcome => {
    const n = order.get(a.id);
    if (n !== undefined) return { exerciseId: a.id, added: true, outcome: 'done', order: n };
    return { exerciseId: a.id, added: true, outcome: 'skipped', reason: a.notSetUp ? 'equipment_missing' : (a.skipReason ?? 'other') };
  });
}

/**
 * A plan session's `slots` (training-plans.md §5): one per plan lift, `order` its 1-based place in the
 * day, never `added`. Done as itself: `done`; as another lift: `swapped`, with `equipment_missing`
 * when this gym can't do the plan lift and `preference` when it can (as the phone, #855); else
 * `skipped` with the reason given, `equipment_missing` when the gym can't do it, or `other` when left undone.
 */
export function planSlotOutcomes(plan: PlanSessionDraft, equipment: EquipmentProfileValue): SlotOutcome[] {
  return plan.lifts.map((l, i): SlotOutcome => {
    const done = !l.skipped && !l.notSetUp && l.sets.some((s) => s.done && !s.warmup);
    if (done && l.doneAs) {
      const reason = canDo(equipment, l.exerciseId) ? 'preference' : 'equipment_missing';
      return { exerciseId: l.exerciseId, outcome: 'swapped', reason, order: i + 1 };
    }
    if (done) return { exerciseId: l.exerciseId, outcome: 'done', order: i + 1 };
    return { exerciseId: l.exerciseId, outcome: 'skipped', reason: l.notSetUp ? 'equipment_missing' : (l.skipReason ?? 'other') };
  });
}

type OutSet = WorkoutSessionInput['sets'] extends (infer S)[] | undefined ? S : never;

/** Sets past the cap lose their not-done rows first, from the end. */
function capSets(sets: OutSet[], max = MAX_SESSION_SETS): OutSet[] {
  if (sets.length <= max) return sets;
  const out = [...sets];
  for (let i = out.length - 1; i >= 0 && out.length > max; i--) if (!out[i].done) out.splice(i, 1);
  return out.slice(0, max);
}

/** An ISO time with the browser's own offset ("2026-12-16T18:05:00-08:00"), as the app sends. */
export function isoWithOffset(ms: number): string {
  const t = new Date(ms);
  const off = -t.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const local = new Date(ms + off * 60_000).toISOString().slice(0, 19);
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

/**
 * The session to save, as the app's toSessionInput and saveSession build it: `exerciseId` is the
 * slot, `swapId` the exercise (or a set's own variant) when it isn't the slot; added lifts under
 * their own id; skipped slots send no sets; `slots` only when there are added lifts; `planWeek`
 * from the sequence; `gymId` only with a gym; `effort` only when the server announces it.
 */
export function toSessionInput(d: GymDraft, now: number, opts: { effort: boolean }): WorkoutSessionInput {
  const sets: OutSet[] = [];
  const push = (exerciseId: string, swapId: string | null, x: DraftExercise, perSet: boolean) => {
    const warmups = x.sets.filter((s) => s.warmup).length;
    const shift = Math.max(0, warmups - 1);
    let w = 0;
    x.sets.forEach((s, i) => {
      const id = perSet ? (s.variant ?? swapId ?? exerciseId) : swapId;
      sets.push({
        exerciseId,
        ...(id && id !== exerciseId ? { swapId: id } : {}),
        setIndex: s.warmup ? w++ : s.setIndex + shift,
        warmup: s.warmup,
        weight: setWeight(x, i),
        unit: x.unit,
        reps: s.done ? Math.max(0, Math.min(50, Math.round(s.reps))) : null,
        done: s.done,
        ...(s.done && Number.isFinite(s.doneAt) ? { doneAt: isoWithOffset(s.doneAt!) } : {}),
      });
    });
  };
  for (const slot of possibleSlots(d)) {
    const x = d.exercises[slot];
    push(slot, x.exercise && x.exercise !== slot ? x.exercise : null, x, true);
  }
  for (const l of livePlanLifts(d)) push(l.exerciseId, l.doneAs ?? null, l, false);
  for (const a of liveAdded(d)) push(a.id, null, a, false);
  const slots = d.plan ? [...planSlotOutcomes(d.plan, d.equipment), ...addedSlotOutcomes(d, d.plan.lifts.length)] : addedSlotOutcomes(d);
  const cardio: WorkoutSessionInput['cardio'] = [];
  for (const kind of ['warmup', 'finisher'] as const) {
    const t = d[kind];
    if (t.doneMinutes === null) continue;
    cardio.push({ kind, minutes: Math.min(90, t.doneMinutes), ...(Number.isFinite(t.startedAt) && t.startedAt ? { startedAt: isoWithOffset(t.startedAt) } : {}) });
  }
  const notes = d.notes.trim();
  return {
    clientId: d.clientId,
    localDate: d.localDate,
    startedAt: d.startedAt,
    endedAt: new Date(now).toISOString(),
    sequenceNo: d.sequenceNo,
    planWeek: d.planWeek ?? weekOf(d.sequenceNo).planWeek,
    sets: capSets(sets),
    cardio,
    notes: notes === '' ? null : notes.slice(0, 500),
    ...(d.gymId ? { gymId: d.gymId } : {}),
    ...(slots.length > 0 ? { slots } : {}),
    ...(d.plan ? { planId: d.plan.planId, planDay: d.plan.planDay, planRevision: d.plan.planRevision, planWeekNo: d.plan.planWeekNo } : {}),
    ...(opts.effort && d.effort !== null ? { effort: d.effort } : {}),
  };
}

/* ---------- persistence ---------- */

const KEY_PREFIX = GYM_DRAFT_PREFIX;

export function loadDraft(userId: string): GymDraft | null {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + userId);
    if (!raw) return null;
    const d = JSON.parse(raw) as GymDraft;
    if (d?.v !== 'web1' || typeof d.clientId !== 'string' || !d.exercises || !SLOT_IDS.every((s) => d.exercises[s])) return null;
    return d;
  } catch {
    return null;
  }
}

export function saveDraft(userId: string, d: GymDraft): void {
  try {
    localStorage.setItem(KEY_PREFIX + userId, JSON.stringify(d));
  } catch {
    /* storage full or blocked: the session stays in memory */
  }
}

export function clearDraft(userId: string): void {
  try {
    localStorage.removeItem(KEY_PREFIX + userId);
  } catch {
    /* nothing to clear */
  }
}
