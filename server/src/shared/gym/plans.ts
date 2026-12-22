import { z } from 'zod';

import { ClientId, MAX_SETS, UNSAFE_TEXT } from '../schemas';
import { EXERCISE_LIBRARY, exerciseLoad, isCatalogLift } from './library';
import { PLAN_TEMPLATE_IDS } from './plan-templates';
import { MAX_SETS_PER_LIFT, type SetsPrescription } from './rules';

/**
 * Training plans (docs/contracts/training-plans.md): per-user plans the web builds and the phone
 * runs. The shapes here are the contract's §2; `setsInWeek` is §2a and `nextPlanDay` §5. Shared by
 * the server, the app and the web.
 */

/** At most this many live plans per owner (§3). */
export const MAX_PLANS = 20;
/** A plan's longest length, in weeks. */
export const MAX_PLAN_WEEKS = 24;
export const MAX_PLAN_DAYS = 7;
export const MAX_DAY_LIFTS = 14;
export const MAX_OPTIONAL_SETS = 3;
export const PLAN_NAME_MAX = 60;
export const PLAN_DAY_NAME_MAX = 40;
export const PLAN_NOTE_MAX = 200;

/**
 * The most warm-up rows the phone gives one lift (app warmupSync.ts): warm-up 1 and the ramp,
 * warm-up 2. It gives them to every `warmup: true` lift and to the session's first lift, whatever its
 * flag, so the day cap counts this many per flagged lift, plus this many once when any lift isn't
 * flagged (it may be the one started first).
 */
export const PLAN_WARMUP_SETS = 2;

const LIBRARY_IDS: ReadonlySet<string> = new Set(
  (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((w) => w.id)])
);

/**
 * §2: a lift a plan may name: one of the library's mains or swaps, or a catalogue lift. A closed set,
 * checked by the server on every write and again on every connector read (SEC-036).
 */
export const isPlanLift = (id: unknown): id is string => typeof id === 'string' && (LIBRARY_IDS.has(id) || isCatalogLift(id));

/** A day's or a lift's key: stable across edits, so sessions keep pointing at the right one. */
export const PlanKey = z.string().regex(/^[a-z0-9-]{1,16}$/, 'Lowercase letters, digits and hyphens, 1–16');

/** User-written text: trimmed, with no control characters, bidi overrides or line separators. */
const planText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !UNSAFE_TEXT.test(v), { message: 'No control characters' });

const Week = z.int().min(1).max(MAX_PLAN_WEEKS);

/** §2: a lift's own sets from a week on, replacing its base and the plan's `weekSets` (§2a). */
export const PlanLiftWeek = z
  .object({
    fromWeek: Week,
    sets: z.int().min(1).max(MAX_SETS_PER_LIFT),
    optionalSets: z.int().min(0).max(MAX_OPTIONAL_SETS),
  })
  .refine((w) => w.sets + w.optionalSets <= MAX_SETS_PER_LIFT, { path: ['optionalSets'], message: `At most ${MAX_SETS_PER_LIFT} sets together` });

/** Unique values of `key` in a list, or an issue on the repeat. */
const uniqueBy =
  <T>(key: (item: T) => unknown, message: string) =>
  (items: readonly T[], ctx: z.RefinementCtx) => {
    const seen = new Set<unknown>();
    items.forEach((item, i) => {
      const k = key(item);
      if (seen.has(k)) ctx.addIssue({ code: 'custom', path: [i], message });
      seen.add(k);
    });
  };

/** plan-week-values.md §1 (#1003): a lift's rep range from a week on. */
export const PlanLiftReps = z
  .object({ fromWeek: Week, repMin: z.int().min(1).max(50), repMax: z.int().min(1).max(50) })
  .refine((r) => r.repMax >= r.repMin, { path: ['repMax'], message: 'At least repMin' });
/** plan-week-values.md §2: a scheduled lighter week's load, as a whole percent of the working weight. */
export const LighterLoadPct = z.int().min(50).max(95);

export const PlanLift = z
  .object({
    key: PlanKey,
    exerciseId: z.string().refine(isPlanLift, { message: 'A lift from the Nokaru library' }),
    sets: z.int().min(1).max(MAX_SETS_PER_LIFT),
    optionalSets: z.int().min(0).max(MAX_OPTIONAL_SETS),
    byWeek: z.array(PlanLiftWeek).max(MAX_PLAN_WEEKS).superRefine(uniqueBy((w) => w.fromWeek, 'Each fromWeek once')).optional(),
    repMin: z.int().min(1).max(50),
    repMax: z.int().min(1).max(50),
    restSec: z.int().min(15).max(600),
    warmup: z.boolean(),
    progression: z.enum(['double', 'reps', 'none']),
    startWeight: z.object({ weight: z.number().min(0).max(2000), unit: z.enum(['lb', 'kg']) }).nullable().optional(),
    note: planText(PLAN_NOTE_MAX).nullable().optional(),
    /** plan-week-values.md §1, additive: reps per week; the lift's own range before the first entry. */
    repsByWeek: z.array(PlanLiftReps).max(MAX_PLAN_WEEKS).superRefine(uniqueBy((w) => w.fromWeek, 'Each fromWeek once')).optional(),
    /** plan-week-values.md §2, additive: this lift's lighter-week load, overriding the plan's. */
    lighterLoadPct: LighterLoadPct.nullable().optional(),
  })
  .superRefine((lift, ctx) => {
    if (lift.sets + lift.optionalSets > MAX_SETS_PER_LIFT) ctx.addIssue({ code: 'custom', path: ['optionalSets'], message: `At most ${MAX_SETS_PER_LIFT} sets together` });
    if (lift.repMax < lift.repMin) ctx.addIssue({ code: 'custom', path: ['repMax'], message: 'At least repMin' });
  });
export type PlanLift = z.infer<typeof PlanLift>;

/**
 * supersets.md §1 (#956): lifts done in alternating rounds. 2–3 of the day's lift keys, adjacent in
 * `lifts` and listed in that order; `restBetweenSec` between them in a round, `restAfterSec` after
 * each round. The cross-field rules are `planIssues`, each at `days[i].supersets[j].keys`.
 */
export const PLAN_SUPERSETS_MAX = Math.floor(MAX_DAY_LIFTS / 2);
export const PlanSuperset = z.object({
  keys: z.array(PlanKey).min(2).max(3),
  restBetweenSec: z.int().min(0).max(120),
  restAfterSec: z.int().min(15).max(600),
});
export type PlanSuperset = z.infer<typeof PlanSuperset>;

/**
 * supersets.md §5: each grouped lift key's 1-based group number, for reads. Only groups that pass
 * §1's rules on this day (keys distinct, the day's own, one group per lift, adjacent, in order)
 * count, so a stored plan read after its lifts were filtered never names a lift outside its day.
 */
export function planGroupOf(day: { lifts: ReadonlyArray<{ key: string }>; supersets?: ReadonlyArray<{ keys: readonly string[] }> }): Map<string, number> {
  const at = new Map(day.lifts.map((lift, l) => [lift.key, l]));
  const out = new Map<string, number>();
  let n = 0;
  for (const group of (day.supersets ?? []).slice(0, PLAN_SUPERSETS_MAX)) {
    const keys = group.keys;
    if (keys.length < 2 || keys.length > 3 || new Set(keys).size !== keys.length) continue;
    if (keys.some((k) => !at.has(k) || out.has(k))) continue;
    const first = at.get(keys[0])!;
    if (keys.some((k, i) => at.get(k) !== first + i)) continue;
    n += 1;
    keys.forEach((k) => out.set(k, n));
  }
  return out;
}

export const PlanDay = z
  .object({
    key: PlanKey,
    name: planText(PLAN_DAY_NAME_MAX),
    lifts: z.array(PlanLift).min(1).max(MAX_DAY_LIFTS),
    warmupMin: z.int().min(0).max(30),
    finisherMin: z.int().min(0).max(60),
    /** supersets.md §1, additive: absent or [] is no groups. Plan content through `days`. */
    supersets: z.array(PlanSuperset).max(PLAN_SUPERSETS_MAX).optional(),
  })
  .superRefine((day, ctx) => {
    const seen = new Set<string>();
    day.lifts.forEach((lift, i) => {
      if (seen.has(lift.exerciseId)) ctx.addIssue({ code: 'custom', path: ['lifts', i, 'exerciseId'], message: 'A lift once a day' });
      seen.add(lift.exerciseId);
    });
  });
export type PlanDay = z.infer<typeof PlanDay>;

export const WeekSets = z.object({ fromWeek: Week, setsDelta: z.int().min(-3).max(3) });

/** What makes the plan's content (§3 `revision`): every field but the name, weekdays and the flags. */
export const PLAN_CONTENT_FIELDS = ['weeks', 'days', 'lighterWeeks', 'weekSets', 'lighterLoadPct'] as const;

const PlanFields = z.object({
  clientId: ClientId,
  name: planText(PLAN_NAME_MAX),
  source: z.enum(['scratch', 'template', 'copy']),
  templateId: z.string().max(64).nullable(),
  weeks: Week,
  days: z.array(PlanDay).min(1).max(MAX_PLAN_DAYS),
  weekdays: z.array(z.int().min(0).max(6)).max(MAX_PLAN_DAYS).nullable().optional(),
  lighterWeeks: z.array(Week).max(MAX_PLAN_WEEKS).superRefine(uniqueBy((w) => w, 'Each week once')),
  weekSets: z.array(WeekSets).max(MAX_PLAN_WEEKS).superRefine(uniqueBy((w) => w.fromWeek, 'Each fromWeek once')),
  /** plan-week-values.md §2, additive: the plan's lighter-week load; null or absent is sets-only. */
  lighterLoadPct: LighterLoadPct.nullable().optional(),
  active: z.boolean(),
});
/**
 * A create's fields: the three a client may leave out get their defaults. zod 4's `.partial()` still
 * fills a default in for an absent key, which would turn a rename into "not active, no lighter weeks"
 * (QA 3 on #833). So `TrainingPlanPatch` (the shared PUT schema) is built from `PlanFields`, with no
 * defaults. The server's validate-input builds its update from this schema's `.partial()` and keeps
 * only the keys the client sent, which drops those defaults the same way (pinned by the rename test).
 */
const PlanCreateFields = PlanFields.extend({
  lighterWeeks: PlanFields.shape.lighterWeeks.default([]),
  weekSets: PlanFields.shape.weekSets.default([]),
  active: PlanFields.shape.active.default(false),
});

type PlanShape = Pick<z.infer<typeof PlanCreateFields>, 'weeks' | 'days' | 'lighterWeeks' | 'weekSets' | 'lighterLoadPct'> & { source: string; templateId: string | null; weekdays?: number[] | null };

/**
 * The rules across fields (§2), for a whole plan: a create, or a PUT merged with the stored row.
 * Keys unique across the plan; `weekdays` one per day; `lighterWeeks` within `weeks`; the template
 * pair; and the day cap in every week (§2a).
 */
export function planIssues(plan: PlanShape, templateIds: ReadonlySet<string> = PLAN_TEMPLATE_IDS): Array<{ path: Array<string | number>; message: string }> {
  const out: Array<{ path: Array<string | number>; message: string }> = [];
  const dayKeys = new Set<string>();
  const liftKeys = new Set<string>();
  plan.days.forEach((day, d) => {
    if (dayKeys.has(day.key)) out.push({ path: ['days', d, 'key'], message: 'Each day key once' });
    dayKeys.add(day.key);
    day.lifts.forEach((lift, l) => {
      if (liftKeys.has(lift.key)) out.push({ path: ['days', d, 'lifts', l, 'key'], message: 'Each lift key once in the plan' });
      liftKeys.add(lift.key);
      // plan-week-values.md §1: a rep range from a week the plan has
      (lift.repsByWeek ?? []).forEach((r, k) => {
        if (r.fromWeek > plan.weeks) out.push({ path: ['days', d, 'lifts', l, 'repsByWeek', k, 'fromWeek'], message: 'Within the plan’s weeks' });
      });
    });
  });
  // supersets.md §1: each group's keys distinct, the day's own, one group per lift, adjacent and in order
  plan.days.forEach((day, d) => {
    const at = new Map(day.lifts.map((lift, l) => [lift.key, l]));
    const grouped = new Set<string>();
    (day.supersets ?? []).forEach((group, j) => {
      const path = ['days', d, 'supersets', j, 'keys'];
      if (new Set(group.keys).size !== group.keys.length) return void out.push({ path, message: 'Each lift once in a group' });
      if (group.keys.some((k) => !at.has(k))) return void out.push({ path, message: 'A lift of this day' });
      if (group.keys.some((k) => grouped.has(k))) out.push({ path, message: 'A lift in one group only' });
      group.keys.forEach((k) => grouped.add(k));
      const first = at.get(group.keys[0])!;
      if (group.keys.some((k, n) => at.get(k) !== first + n)) out.push({ path, message: 'Adjacent lifts, in the day’s order' });
    });
  });
  if (plan.weekdays != null && plan.weekdays.length !== plan.days.length) out.push({ path: ['weekdays'], message: 'One per day' });
  plan.lighterWeeks.forEach((w, i) => {
    if (w > plan.weeks) out.push({ path: ['lighterWeeks', i], message: 'Within the plan’s weeks' });
  });
  if (plan.source === 'template' ? plan.templateId === null || !templateIds.has(plan.templateId) : plan.templateId !== null) {
    out.push({ path: ['templateId'], message: 'A template id when the source is a template, else null' });
  }
  plan.days.forEach((day, d) => {
    for (let week = 1; week <= plan.weeks; week += 1) {
      if (daySets(plan, day, week) > MAX_SETS) {
        out.push({ path: ['days', d], message: `At most ${MAX_SETS} sets a day, warm-ups included, in every week` });
        break;
      }
    }
  });
  return out;
}

/**
 * A day's sets in a week, at its most (not lighter), warm-ups included: what the day cap checks. Two
 * per `warmup: true` lift, and two more when any lift isn't flagged (the phone warms up the first
 * lift started, whatever its flag; PLAN_WARMUP_SETS).
 */
export const daySets = (plan: Pick<PlanShape, 'weeks' | 'weekSets' | 'lighterWeeks'>, day: Pick<PlanDay, 'lifts'>, week: number): number =>
  day.lifts.reduce((n, lift) => {
    const s = setsInWeek({ ...plan, lighterWeeks: [] }, lift, week, { lighter: false });
    return n + s.requiredSets + s.optionalSets + (lift.warmup ? PLAN_WARMUP_SETS : 0);
  }, day.lifts.some((l) => !l.warmup) ? PLAN_WARMUP_SETS : 0);

/**
 * `TrainingPlanInput`: what a client sends on create. The template pair, the keys and the day cap
 * need the whole plan, so they're `planIssues` (which the server also runs on a PUT, on the merged
 * plan). `TrainingPlanPatch` is a PUT's own fields, each checked alone.
 */
export const TrainingPlanInput = PlanCreateFields.superRefine((plan, ctx) => {
  for (const issue of planIssues(plan)) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
});
export type TrainingPlanInput = z.input<typeof TrainingPlanInput>;
export const TrainingPlanPatch = PlanFields.omit({ clientId: true }).partial();
/**
 * The plan's fields as one plain object schema, with no whole-plan rules: what the server's input
 * check takes (its update is `.partial()`, which a refined schema can't do), running `planIssues`
 * itself on a create and on a PUT merged with the stored row.
 */
export const TrainingPlanFieldsSchema = PlanCreateFields;

/** A stored plan, as the server answers it. */
export const TrainingPlan = PlanCreateFields.extend({
  documentId: z.string(),
  revision: z.int().min(1),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});
export type TrainingPlan = z.infer<typeof TrainingPlan>;
export type TrainingPlanFields = z.infer<typeof PlanCreateFields>;

// --- §2a: the sets of one lift in one week -------------------------------------------------------

/**
 * §2a: the sets one lift gets in a week.
 * 0. `week` past `weeks` is the last week (§5), so a lighter last week stays lighter past it.
 * 1. The base: the lift's latest `byWeek` entry from `week` or earlier, replacing its sets and the
 *    plan's `weekSets`; else its `sets`/`optionalSets` with the plan's latest `weekSets` entry from
 *    `week` or earlier (entries replace each other) added to the required sets.
 * 2. Clamp: required 1–10, optional 0–3, then optional cut first to 10 together.
 * 3. Lighter (a `lighterWeeks` week, or the user's choice on the day): one required set fewer (at
 *    least 1) and no optional ones, as `setsFor` (A3, A4). Sets only, never weight.
 */
export function setsInWeek(
  plan: Pick<PlanShape, 'weeks' | 'weekSets' | 'lighterWeeks'>,
  lift: Pick<PlanLift, 'sets' | 'optionalSets' | 'byWeek'>,
  week: number,
  opts: { lighter?: boolean } = {}
): SetsPrescription {
  const w = Math.min(Math.max(1, Math.floor(week)), plan.weeks);
  const latest = <T extends { fromWeek: number }>(list: readonly T[] | undefined): T | undefined =>
    (list ?? []).filter((e) => e.fromWeek <= w).reduce<T | undefined>((best, e) => (!best || e.fromWeek > best.fromWeek ? e : best), undefined);
  const own = latest(lift.byWeek);
  let required = own ? own.sets : lift.sets + (latest(plan.weekSets)?.setsDelta ?? 0);
  let optional = own ? own.optionalSets : lift.optionalSets;
  required = Math.min(MAX_SETS_PER_LIFT, Math.max(1, required));
  optional = Math.min(MAX_OPTIONAL_SETS, Math.max(0, optional));
  optional = Math.min(optional, MAX_SETS_PER_LIFT - required);
  if (opts.lighter === true || plan.lighterWeeks.includes(w)) {
    required = Math.max(1, required - 1);
    optional = 0;
  }
  return { requiredSets: required, optionalSets: optional, maxSets: required + optional };
}

// --- §5: the plan's position ---------------------------------------------------------------------

export interface PlanPosition {
  /** The day to do next. */
  day: PlanDay;
  /** Its 0-based place in `days`. */
  dayIndex: number;
  /** The plan's week, 1–`weeks` (clamped). */
  week: number;
  /** Past the plan's weeks: it stays on its last week. */
  beyondPlan: boolean;
}

/**
 * §5: where the plan is after `n` sessions done on it (finished, with a done working set, the
 * owner's own): `days[n % days.length]`, week `floor(n / days.length) + 1`, clamped to `weeks`.
 */
export function nextPlanDay(plan: Pick<PlanShape, 'days' | 'weeks'>, n: number): PlanPosition {
  const done = Math.max(0, Math.floor(n));
  const dayIndex = done % plan.days.length;
  const raw = Math.floor(done / plan.days.length) + 1;
  return { day: plan.days[dayIndex], dayIndex, week: Math.min(raw, plan.weeks), beyondPlan: raw > plan.weeks };
}

/**
 * plan-week-values.md §1 (#1003): a lift's rep range in a week: its latest `repsByWeek` entry with
 * `fromWeek ≤ week`, else its own `repMin`/`repMax`. A week past the plan's end reads as its last.
 */
export function repsInWeek(plan: Pick<PlanShape, 'weeks'>, lift: Pick<PlanLift, 'repMin' | 'repMax' | 'repsByWeek'>, week: number): { repMin: number; repMax: number } {
  const w = Math.min(Math.max(1, week), plan.weeks);
  const entry = [...(lift.repsByWeek ?? [])].filter((r) => r.fromWeek <= w).sort((a, b) => b.fromWeek - a.fromWeek)[0];
  return entry ? { repMin: entry.repMin, repMax: entry.repMax } : { repMin: lift.repMin, repMax: lift.repMax };
}

/** plan-week-values.md §2: the lighter-week load for a lift: its own, else the plan's, else null. */
export const lighterLoadOf = (plan: { lighterLoadPct?: number | null }, lift: { lighterLoadPct?: number | null }): number | null =>
  lift.lighterLoadPct ?? plan.lighterLoadPct ?? null;

/**
 * plan-week-values.md §2 (App 1): whether a lift's weight drops on a scheduled lighter week: an
 * external-load lift on double progression. Assisted lifts (their weight is help), `reps` and
 * `none` keep the sets-only lighter week.
 */
export const dropsOnLighterWeek = (lift: Pick<PlanLift, 'exerciseId' | 'progression'>): boolean =>
  lift.progression === 'double' && exerciseLoad(lift.exerciseId) === 'external';

