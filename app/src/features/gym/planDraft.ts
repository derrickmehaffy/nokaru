/**
 * A custom training plan's day as the gym day runs it (docs/contracts/training-plans.md §5, §7).
 *
 * At Start the active plan's next day is copied into the draft (`GymDraft.plan`, a DraftPlan): its
 * lifts, each one's sets for the week (and the lighter version), reps, rest and warm-up flag. The
 * open session reads only that copy, so editing or switching the plan never changes it (§7); the
 * next Start reads the plan again.
 *
 * The draft's `exercises` are then keyed by each plan lift's `exerciseId` (unique in a day, §2)
 * instead of the six built-in slots: every per-slot rule (swap, Do later, Start now, rest, voice,
 * save) works on them as on a slot. `draftSlots` is the list of keys either way. This module never
 * imports draft.ts, which builds on it.
 */
import { z } from 'zod';
import {
  EQUIPMENT_DATA,
  MAX_DAY_LIFTS,
  MAX_PLAN_WEEKS,
  PLAN_DAY_NAME_MAX,
  PLAN_NAME_MAX,
  PLATE_FAMILIES,
  PlanKey,
  SLOTS,
  canDo,
  dropsOnLighterWeek,
  isPlanLift,
  lighterLoadOf,
  repsInWeek,
  setsInWeek,
  type PlanDay, type PlanPosition, type SetsPrescription, type WeightUnit } from '@nokaru/shared';

import { exerciseInfo, liftAsExercise, type ExerciseInfo, type SlotId } from './library';
import type { HintOpts } from './progress';
import type { RunnablePlan } from './trainingPlans';
import type { Sleds } from './weightBasis';

/** One plan lift as the session holds it: copied at Start, never re-read from the plan. */
export interface DraftPlanLift {
  /** The plan lift's stable key (§2): what the session's slots and history keep pointing at. */
  key: string;
  /** The lift the plan names (a library main or swap, or a catalogue lift): the draft's key for it. */
  exerciseId: string;
  /** Its sets this week (setsInWeek, §2a), and the lighter version (the user's choice on the day). */
  full: SetsPrescription;
  lighter: SetsPrescription;
  repMin: number;
  repMax: number;
  restSec: number;
  /** Warm-up rows for this lift (the first lift started gets them whatever its flag; warmupSync). */
  warmup: boolean;
  progression: 'double' | 'reps' | 'none';
  /** The weight to start from when the lift has no history (§6), in the plan's unit. */
  startWeight: { weight: number; unit: WeightUnit } | null;
  /**
   * plan-week-values.md §2 (#1003): on a scheduled lighter week, the load its weight drops to (50–95 %
   * of the working weight, in whole steps), for an external-load lift on double progression with a
   * load set on it or its plan. Absent: the week changes sets only, as before.
   */
  lighterPct?: number;
  /**
   * plan-week-values.md §2a (#1003): at a block change, the range the last full session was done under
   * (`repsInWeek` at its `planWeekNo`) when its top is above this week's. The hint then adds a step only
   * if that session reached the top of its old range. Absent: today's rule.
   */
  previousRange?: { min: number; max: number };
}

/** The plan day a session runs, as written on the session (§5) and shown on the gym day. */
export interface DraftPlan {
  /** The plan's documentId: the session's `planId`. */
  planId: string;
  /** User-written: shown as text only. */
  planName: string;
  revision: number;
  /** The day's key (`planDay`) and its user-written name. */
  dayKey: string;
  dayName: string;
  /** The plan week this session is in (`planWeekNo`), 1–weeks, and the plan's length. */
  weekNo: number;
  weeks: number;
  /** Past the plan's last week: it stays on that week (§5). */
  beyondPlan: boolean;
  /** The day's lifts in the plan's order. */
  lifts: DraftPlanLift[];
  /** The day's warm-up and finisher minutes (0: none). */
  warmupMin: number;
  finisherMin: number;
  /** The gym's known sled weights at Start (#1164), for a lighter week's floor. Absent: none known. */
  sleds?: Sleds;
}

/**
 * The plan's next day as a session copies it at Start: sets for the position's week. With `weekReps`
 * (app-config `planWeekReps`, plan-week-values.md §1) each lift's rep range is the week's
 * (`repsInWeek`); without it, the lift's own range, as an older server's plans have only that.
 */
export function draftPlanOf(
  plan: RunnablePlan,
  position: Pick<PlanPosition, 'day' | 'week' | 'beyondPlan'>,
  /** `lastWeekOf`: a lift's last full session's plan week (LastWeight.planWeekNo), for the block change. */
  opts: { weekReps?: boolean; lastWeekOf?: (exerciseId: string) => number | null | undefined } = {},
): DraftPlan {
  const day: PlanDay = position.day;
  const reps = (l: PlanDay['lifts'][number]) => (opts.weekReps ? repsInWeek(plan, l, position.week) : { repMin: l.repMin, repMax: l.repMax });
  // §2: a scheduled lighter week (never one the user picks) drops the weight, with planWeekReps only
  const lighterWeek = plan.lighterWeeks.includes(Math.min(Math.max(1, position.week), plan.weeks));
  const lighterPct = (l: PlanDay['lifts'][number]): { lighterPct?: number } => {
    if (!opts.weekReps || !lighterWeek || !dropsOnLighterWeek(l)) return {};
    const pct = lighterLoadOf(plan, l);
    return pct === null ? {} : { lighterPct: pct };
  };
  // §2a: a block change is a lower top than the range the last full session was done under. A session
  // without a plan week (built-in, a repeat, an import) passes none: today's rule.
  const previousRange = (l: PlanDay['lifts'][number]): { previousRange?: { min: number; max: number } } => {
    const was = opts.weekReps ? opts.lastWeekOf?.(l.exerciseId) : null;
    if (!was) return {};
    const prev = repsInWeek(plan, l, was);
    return prev.repMax > reps(l).repMax ? { previousRange: { min: prev.repMin, max: prev.repMax } } : {};
  };
  return {
    planId: plan.documentId,
    planName: plan.name,
    revision: plan.revision,
    dayKey: day.key,
    dayName: day.name,
    weekNo: position.week,
    weeks: plan.weeks,
    beyondPlan: position.beyondPlan,
    warmupMin: day.warmupMin,
    finisherMin: day.finisherMin,
    lifts: day.lifts.map((l) => ({
      key: l.key,
      exerciseId: l.exerciseId,
      full: setsInWeek(plan, l, position.week, { lighter: false }),
      lighter: setsInWeek(plan, l, position.week, { lighter: true }),
      ...reps(l),
      restSec: l.restSec,
      warmup: l.warmup,
      progression: l.progression,
      startWeight: l.startWeight ?? null,
      ...lighterPct(l),
      ...previousRange(l),
    })),
  };
}

/** The draft's lift keys in plan order: a plan day's lifts, else the six built-in slots. */
export function draftSlots(d: { plan?: DraftPlan }): SlotId[] {
  return d.plan ? (d.plan.lifts.map((l) => l.exerciseId) as SlotId[]) : [...(SLOTS as readonly SlotId[])];
}

/** The plan lift a key names in a plan draft, else undefined (a built-in slot). */
export function planLiftOf(d: { plan?: DraftPlan }, key: string): DraftPlanLift | undefined {
  return d.plan?.lifts.find((l) => l.exerciseId === key);
}

/** A key's sets this session: the plan lift's (lighter or not), else undefined (the built-in rule applies). */
export function planSets(d: { plan?: DraftPlan; lighter?: true }, key: string): SetsPrescription | undefined {
  const l = planLiftOf(d, key);
  if (!l) return undefined;
  return d.lighter ? l.lighter : l.full;
}

/**
 * What the gym day shows for a lift key: the library's info for a built-in slot; for a plan lift its
 * library or catalogue info with the plan's rep range and warm-up flag, keyed (`slot`) by the plan
 * lift so every per-slot lookup finds it. Null for an id neither knows (never in a runnable plan).
 */
export function dayExercise(d: { plan?: DraftPlan }, key: string): ExerciseInfo | null {
  const l = planLiftOf(d, key);
  if (!l) return exerciseInfo(key);
  const base = exerciseInfo(key) ?? liftAsExercise(key);
  if (!base) return null;
  return { ...base, slot: key as SlotId, repRange: [l.repMin, l.repMax] as const, warmupSet: l.warmup };
}

/** The day's lifts in plan order, as dayExercise shows them (a built-in draft: the six slots). */
export function dayExercises(d: { plan?: DraftPlan }): ExerciseInfo[] {
  return draftSlots(d)
    .map((k) => dayExercise(d, k))
    .filter((e): e is ExerciseInfo => e !== null);
}

const CANDIDATES = EQUIPMENT_DATA.slotCandidates as Record<string, readonly string[]>;

/**
 * What a plan lift can be done as, in order (§7: a lift this gym doesn't have offers its slot's
 * swaps): the lift itself, then its library slot's other lifts (main, then swaps). A catalogue-only
 * lift has only itself. Another lift of the same day is never offered (a lift once a day, §2).
 */
export function planCandidates(d: { plan?: DraftPlan }, key: string): string[] {
  const slot = exerciseInfo(key)?.slot;
  const others = new Set<string>(draftSlots(d).filter((k) => k !== key));
  const family = slot ? (CANDIDATES[slot] ?? []) : [];
  return [key, ...family.filter((id) => id !== key && !others.has(id))];
}

export type PlanSelection = { exercise: string; status: 'main' | 'swap' | 'lastUsed' } | { exercise: null; status: 'skip' | 'allBusy' };

/**
 * A plan lift at this gym: the lift itself when the gym can do it, else the first candidate it can
 * (a swap); last time's choice for it when still possible. None possible: `skip` ("Not set up").
 * Everything possible busy: `allBusy`.
 */
export function selectPlanLift(args: { d: { plan?: DraftPlan }; key: string; equipment: Parameters<typeof canDo>[0]; busy?: readonly string[]; lastUsed?: string | null }): PlanSelection {
  const possible = planCandidates(args.d, args.key).filter((id) => canDo(args.equipment, id));
  if (possible.length === 0) return { exercise: null, status: 'skip' };
  const free = possible.filter((id) => !(args.busy ?? []).includes(id));
  if (free.length === 0) return { exercise: null, status: 'allBusy' };
  const last = args.lastUsed;
  if (last && free.includes(last)) return { exercise: last, status: last === args.key ? 'main' : 'lastUsed' };
  return { exercise: free[0], status: free[0] === args.key ? 'main' : 'swap' };
}

const Prescription = z.strictObject({ requiredSets: z.int().min(1).max(10), optionalSets: z.int().min(0).max(3), maxSets: z.int().min(1).max(10) });
const StoredPlanLift = z.strictObject({
  key: PlanKey,
  exerciseId: z.string().refine(isPlanLift),
  full: Prescription,
  lighter: Prescription,
  repMin: z.int().min(1).max(50),
  repMax: z.int().min(1).max(50),
  restSec: z.int().min(15).max(600),
  warmup: z.boolean(),
  progression: z.enum(['double', 'reps', 'none']),
  startWeight: z.strictObject({ weight: z.number().min(0).max(2000), unit: z.enum(['lb', 'kg']) }).nullable(),
  lighterPct: z.int().min(50).max(95).optional(),
  previousRange: z.strictObject({ min: z.int().min(1).max(50), max: z.int().min(1).max(50) }).optional(),
});
const StoredDraftPlan = z.strictObject({
  planId: z.string().regex(/^[a-z0-9]{1,64}$/),
  planName: z.string().max(PLAN_NAME_MAX),
  revision: z.int().min(1),
  dayKey: PlanKey,
  dayName: z.string().max(PLAN_DAY_NAME_MAX),
  weekNo: z.int().min(1).max(MAX_PLAN_WEEKS),
  weeks: z.int().min(1).max(MAX_PLAN_WEEKS),
  beyondPlan: z.boolean(),
  lifts: z
    .array(StoredPlanLift)
    .min(1)
    .max(MAX_DAY_LIFTS)
    .refine((ls) => new Set(ls.map((l) => l.exerciseId)).size === ls.length),
  warmupMin: z.int().min(0).max(30),
  finisherMin: z.int().min(0).max(60),
  sleds: z
    .strictObject({
      unit: z.enum(['lb', 'kg']),
      base: z.partialRecord(z.enum(PLATE_FAMILIES), z.number().positive().max(500)),
    })
    .optional(),
});

/** A stored draft's plan day, or null when it isn't one this build wrote (the draft is then dropped). */
export function storedDraftPlan(raw: unknown): DraftPlan | null {
  const r = StoredDraftPlan.safeParse(raw);
  return r.success ? (r.data as DraftPlan) : null;
}

/** A working set's rest for a lift key: the plan lift's `restSec`, else undefined (the built-in 90 s). */
export function planRestSeconds(d: { plan?: DraftPlan }, key: string): number | undefined {
  return planLiftOf(d, key)?.restSec;
}

/**
 * A key's progression options (training-plans.md §6): the plan lift's rep range and progression, for
 * the hint and the weight pre-fill, whatever it is done as (a swap keeps the plan lift's range).
 * Undefined: a built-in slot (8–12, double).
 */
export function planHintOpts(d: { plan?: DraftPlan }, key: string): HintOpts | undefined {
  const l = planLiftOf(d, key);
  return l
    ? {
        repRange: { min: l.repMin, max: l.repMax },
        progression: l.progression,
        ...(l.lighterPct !== undefined ? { lighterPct: l.lighterPct } : {}),
        ...(l.previousRange ? { previousRange: l.previousRange } : {}),
        ...(l.lighterPct !== undefined && d.plan?.sleds ? { sleds: d.plan.sleds } : {}),
      }
    : undefined;
}
