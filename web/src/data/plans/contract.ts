/**
 * Training plans: the contract in docs/contracts/training-plans.md (Server's #830, which supersedes
 * web/docs/server-proposal.md §4), written as the zod schema the server validates with. This is a mock until Server builds it: the web stores plans in
 * localStorage through mockApi.ts, behind the same functions the real API will have
 * (`/api/training-plans`, a per-user collection under sync.md).
 *
 * When Server ships it, this file moves to `server/src/shared/gym/plans.ts` and the web imports it
 * from `@nokaru/shared`.
 */
import { z } from 'zod';
import { EXERCISE_LIBRARY, isCatalogLift } from '@nokaru/shared/gym/library';
import { UNSAFE_TEXT } from '@nokaru/shared/schemas';
import { PLAN_TEMPLATES } from './templates';

/** A short stable key for a day or a lift inside one plan (kept across edits, so sessions can point at it). */
export const PlanKey = z.string().regex(/^[a-z0-9-]{1,16}$/, 'A key: 1–16 of a-z, 0-9 and -');

const MAIN_AND_SWAPS = new Set<string>(EXERCISE_LIBRARY.exercises.flatMap((e) => [e.id, ...e.swaps.map((s) => s.id)]));

/** Any lift the library defines: a main exercise, a swap or a catalogue lift. Never free text. */
export const isPlanLift = (id: string): boolean => MAIN_AND_SWAPS.has(id) || isCatalogLift(id);

/** User text (plan, day and lift note): trimmed, no control or bidi characters, as user recipes (#830 §2). */
const userText = (max: number, min = 0) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !UNSAFE_TEXT.test(v), { message: 'No control characters' });

export const MAX_PLANS = 20;
export const MAX_DAYS = 7;
export const MAX_LIFTS_PER_DAY = 14;
export const MAX_SETS_PER_LIFT = 10;
export const MAX_SETS_PER_DAY = 60;
export const MAX_WEEKS = 24;

export const Progression = z.enum(['double', 'reps', 'none']);
export type Progression = z.infer<typeof Progression>;

export const StartWeight = z.object({
  /** In the lift's own weight basis: one dumbbell for two-dumbbell lifts, the bar included, the pin on a stack, the sled included when known. */
  weight: z.number().min(0).max(2000),
  unit: z.enum(['kg', 'lb']),
});

/** A lift's own sets from a week on (#830 §2a); replaces the base and skips the plan's ramp. */
export const LiftWeekSets = z.object({ fromWeek: z.int().min(1).max(MAX_WEEKS), sets: z.int().min(1).max(MAX_SETS_PER_LIFT), optionalSets: z.int().min(0).max(3) })
  .refine((w) => w.sets + w.optionalSets <= MAX_SETS_PER_LIFT, { message: `At most ${MAX_SETS_PER_LIFT} sets`, path: ['optionalSets'] });

export const PlanLift = z
  .object({
    key: PlanKey,
    exerciseId: z.string().trim().min(1).max(64).refine(isPlanLift, 'Not a lift in the library'),
    sets: z.int().min(1).max(MAX_SETS_PER_LIFT),
    /** Extra sets offered after the required ones ("a 3rd if you feel good"). */
    optionalSets: z.int().min(0).max(3),
    repMin: z.int().min(1).max(50),
    repMax: z.int().min(1).max(50),
    restSec: z.int().min(15).max(600),
    warmup: z.boolean(),
    progression: Progression,
    startWeight: StartWeight.nullable(),
    note: userText(200).nullable(),
    byWeek: z.array(LiftWeekSets).max(MAX_WEEKS).optional(),
  })
  .refine((l) => l.repMax >= l.repMin, { message: 'The top of the rep range is below the bottom', path: ['repMax'] })
  .refine((l) => l.sets + l.optionalSets <= MAX_SETS_PER_LIFT, { message: `At most ${MAX_SETS_PER_LIFT} sets`, path: ['optionalSets'] })
  .refine((l) => !l.byWeek || new Set(l.byWeek.map((w) => w.fromWeek)).size === l.byWeek.length, { message: 'Two changes start the same week', path: ['byWeek'] });
export type PlanLift = z.infer<typeof PlanLift>;

export const PlanDay = z
  .object({
    key: PlanKey,
    name: userText(40, 1),
    lifts: z.array(PlanLift).min(1).max(MAX_LIFTS_PER_DAY),
    warmupMin: z.int().min(0).max(30),
    finisherMin: z.int().min(0).max(60),
  })
  .refine((d) => new Set(d.lifts.map((l) => l.exerciseId)).size === d.lifts.length, { message: 'A lift appears twice in this day', path: ['lifts'] });
export type PlanDay = z.infer<typeof PlanDay>;

/** A change to every lift's set count from a week on: the built-in plan's ramp is week 1 at −1. */
export const WeekSets = z.object({ fromWeek: z.int().min(1).max(MAX_WEEKS), setsDelta: z.int().min(-3).max(3) });

export const PlanSource = z.enum(['scratch', 'template', 'copy']);

export const TrainingPlanInput = z
  .object({
    clientId: z.uuid({ version: 'v4' }),
    name: userText(60, 1),
    source: PlanSource,
    /** The template it started from (`source: "template"`), else null. */
    templateId: z.string().max(64).nullable(),
    weeks: z.int().min(1).max(MAX_WEEKS),
    /** The days in the order they're done; a week is one pass through them. */
    days: z.array(PlanDay).min(1).max(MAX_DAYS),
    /** Suggested weekdays (0 = Sunday), one per day, or null for "whenever". Never enforced. */
    weekdays: z.array(z.int().min(0).max(6)).max(MAX_DAYS).nullable(),
    /** Weeks with one set fewer per lift and no optional sets. */
    lighterWeeks: z.array(z.int().min(1).max(MAX_WEEKS)).max(MAX_WEEKS),
    weekSets: z.array(WeekSets).max(MAX_WEEKS),
    /** The plan the phone runs (from the app version that supports plans). At most one per user. */
    active: z.boolean(),
  })
  .refine((p) => new Set(p.days.map((d) => d.key)).size === p.days.length, { message: 'Two days share a key', path: ['days'] })
  .refine((p) => new Set(p.days.flatMap((d) => d.lifts.map((l) => l.key))).size === p.days.flatMap((d) => d.lifts).length, { message: 'Two lifts share a key', path: ['days'] })
  .refine((p) => p.weekdays === null || p.weekdays.length === p.days.length, { message: 'One weekday per day', path: ['weekdays'] })
  .refine((p) => p.lighterWeeks.every((w) => w <= p.weeks), { message: 'A lighter week is past the end of the plan', path: ['lighterWeeks'] })
  .refine((p) => new Set(p.lighterWeeks).size === p.lighterWeeks.length, { message: 'A lighter week is listed twice', path: ['lighterWeeks'] })
  .refine((p) => new Set(p.weekSets.map((w) => w.fromWeek)).size === p.weekSets.length, { message: 'Two ramp steps start the same week', path: ['weekSets'] })
  .superRefine((p, ctx) => {
    // #830 §2: the day cap in every week, after setsInWeek, warm-ups included.
    p.days.forEach((d, i) => {
      for (let w = 1; w <= p.weeks; w++) {
        const n = daySetsInWeek(p, d, w);
        if (n > MAX_SETS_PER_DAY) {
          ctx.addIssue({ code: 'custom', path: ['days', i], message: `Over ${MAX_SETS_PER_DAY} sets in week ${w} (warm-ups included)` });
          break;
        }
      }
    });
  })
  .refine((p) => (p.source === 'template' ? PLAN_TEMPLATES.some((t) => t.id === p.templateId) : p.templateId === null), {
    message: 'A template plan names its template; other plans have none',
    path: ['templateId'],
  });
export type TrainingPlanInput = z.infer<typeof TrainingPlanInput>;

/** The fields whose change bumps `revision` (#830 §3): what a session holds. Name, weekdays and active don't. */
export const REVISION_FIELDS = ['weeks', 'days', 'lighterWeeks', 'weekSets'] as const;

/** As stored: the input plus the synced fields and the server's revision counter. */
export interface TrainingPlan extends TrainingPlanInput {
  documentId: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Bumped by the server on every content change; a session records the revision it was done on. */
  revision: number;
}

/** Proposed additions to a workout session done on a plan (all optional and nullable). */
export interface SessionPlanFields {
  planId: string | null;
  planDay: string | null;
  planRevision: number | null;
  /** The week in that plan, 1–24 (`planWeek` stays the built-in plan's 1–12 for older apps). */
  planWeekNo: number | null;
}

/**
 * The sets one lift gets in a week (#830 §2a), in order:
 * 1. base: the lift's latest `byWeek` entry with fromWeek ≤ week (and then no plan ramp), else its
 *    sets and optional sets plus the plan's latest `weekSets` entry (required sets only);
 * 2. clamp required 1–10 and optional 0–3, optional cut first to a total of 10;
 * 3. lighter (a scheduled lighter week, or the user's choice): one required set fewer (at least 1)
 *    and no optional sets;
 * 4. a week past `weeks` counts as the last week.
 */
export function setsInWeek(
  plan: Pick<TrainingPlanInput, 'weekSets' | 'lighterWeeks'> & { weeks?: number },
  lift: Pick<PlanLift, 'sets' | 'optionalSets' | 'byWeek'>,
  week: number,
  opts: { lighter?: boolean } = {},
): { requiredSets: number; optionalSets: number; maxSets: number } {
  const w = plan.weeks ? Math.min(week, plan.weeks) : week;
  const own = [...(lift.byWeek ?? [])].sort((a, b) => a.fromWeek - b.fromWeek).filter((x) => x.fromWeek <= w).at(-1);
  let required: number;
  let optional: number;
  if (own) {
    required = own.sets;
    optional = own.optionalSets;
  } else {
    const delta = [...plan.weekSets].sort((a, b) => a.fromWeek - b.fromWeek).filter((x) => x.fromWeek <= w).at(-1)?.setsDelta ?? 0;
    required = lift.sets + delta;
    optional = lift.optionalSets;
  }
  required = Math.max(1, Math.min(MAX_SETS_PER_LIFT, required));
  optional = Math.max(0, Math.min(3, optional, MAX_SETS_PER_LIFT - required));
  if (opts.lighter || plan.lighterWeeks.includes(w)) {
    required = Math.max(1, required - 1);
    optional = 0;
  }
  return { requiredSets: required, optionalSets: optional, maxSets: required + optional };
}

/** The day's sets in a week, warm-ups included (one per `warmup: true` lift): the day cap counts this. */
export const daySetsInWeek = (plan: Pick<TrainingPlanInput, 'weekSets' | 'lighterWeeks'> & { weeks?: number }, day: Pick<PlanDay, 'lifts'>, week: number): number =>
  day.lifts.reduce((n, l) => {
    const s = setsInWeek(plan, l, week);
    return n + s.requiredSets + s.optionalSets + (l.warmup ? 1 : 0);
  }, 0);

/**
 * Which day and week come next: one pass through `days` is a week. `doneOnPlan` counts this plan's
 * live sessions that have at least one done working set (#830 §5: empty sessions don't advance it).
 */
export function nextPlanDay(plan: Pick<TrainingPlanInput, 'days' | 'weeks'>, doneOnPlan: number): { week: number; dayIndex: number; beyondPlan: boolean } {
  const per = plan.days.length;
  const week = Math.floor(doneOnPlan / per) + 1;
  return { week: Math.min(week, plan.weeks), dayIndex: doneOnPlan % per, beyondPlan: week > plan.weeks };
}
