import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import createError from 'http-errors';
import { z } from 'zod';

import { RECORD_DATE_FIELDS, dateWindow, inDateWindow } from '../lib/date-window';
import { GYM_ROW_LOCK, acquireLocalLock, rowLockKey, sharedLockInTransaction } from '../lib/owner-lock';
import { verifiedNotes } from '../lib/food-memory';
import { labelRows, limitAmountGuesses, mergeItems, nutrientsOffLabel, removedAfter, tidyItem, type Item, type PerServing } from '../lib/item-merge';
import { PauseFields } from '../shared/pauses';
import { GymPlates, sortedPlates, UserRecipeInput, ActivitySessionInput, WorkoutSessionPatches, activityIssues, MyFoodInput, CheckInInput, Correction, DailyStepsInput, WaterEntryInput, DayOffInput, DayTagInput, IsoDateTime, MealEntryInput, SavedMealInput, WeightEntryInput, WorkoutSessionInput, GymInput, SleepNightInput, sleepIssues, BodyMeasurementInput, bodyIssues, KeptLiftInput, sessionRepeatIssues, USER_RECIPE_LIMITS, pruneSupersets, supersetLiftsNotDone, type SessionSuperset } from '../shared/schemas';
import { PLAN_CONTENT_FIELDS, TrainingPlanFieldsSchema, planIssues } from '../shared/gym/plans';
import { WarmupTemplateInput } from '../shared/gym/warmup-templates';
import { plainText } from '../services/off';
import { reconcileSlots } from '../lib/slots-reconcile';

/** The shared contract schema of each per-user type's input. */
const INPUTS: Record<string, z.ZodObject> = {
  'api::meal-entry.meal-entry': MealEntryInput,
  'api::weight-entry.weight-entry': WeightEntryInput,
  'api::saved-meal.saved-meal': SavedMealInput,
  'api::day-off.day-off': DayOffInput,
  'api::day-tag.day-tag': DayTagInput,
  // pauses.md §1: the fields; the length, dates, overlap and caps are document/pause-rules.ts
  'api::pause.pause': PauseFields,
  'api::sleep-night.sleep-night': SleepNightInput,
  'api::body-measurement.body-measurement': BodyMeasurementInput,
  'api::kept-lift.kept-lift': KeptLiftInput,
  // warmup-templates.md §1: strict; one live row per lift and the cap are document/lift-row-rules.ts
  'api::warmup-template.warmup-template': WarmupTemplateInput,
  'api::workout-session.workout-session': WorkoutSessionInput,
  'api::gym.gym': GymInput,
  'api::check-in.check-in': CheckInInput,
  'api::daily-step.daily-step': DailyStepsInput,
  'api::water-entry.water-entry': WaterEntryInput,
  'api::my-food.my-food': MyFoodInput,
  'api::activity-session.activity-session': ActivitySessionInput,
  'api::user-recipe.user-recipe': UserRecipeInput,
  // training-plans.md §2: the plain fields; the whole-plan rules are planIssues, below
  'api::training-plan.training-plan': TrainingPlanFieldsSchema,
};

const MY_FOOD = 'api::my-food.my-food';
const USER_RECIPE = 'api::user-recipe.user-recipe';
/**
 * recipe-import.md §1: a recipe's `source` is plain text, like an imported answer's text (security on
 * #455): control, bidi, zero-width and tag characters removed, spaces collapsed, cut to 120; empty is null.
 */
const plainSource = (data: Record<string, unknown>) => {
  if (typeof data.source === 'string') data.source = plainText(data.source, USER_RECIPE_LIMITS.source);
};
const GYM_UID = 'api::gym.gym';
const ACTIVITY = 'api::activity-session.activity-session';
const SLEEP = 'api::sleep-night.sleep-night';
/** The sleep fields its cross-field rules read (sleep.md §1). */
const SLEEP_RULE_FIELDS = ['localDate', 'minutesAsleep', 'minutesInBed', 'sleepStart'] as const;
/** sleep.md §1: the first rule a sleep night breaks, as its 400. Messages name the field only. */
const checkSleep = (row: Record<string, unknown>) => {
  const [issue] = sleepIssues(row);
  if (issue) refuse(issue.code, issue.path[0], issue.message);
};
const DAY_TAG = 'api::day-tag.day-tag';
/** day-tags.md §2: the date and key are fixed at create; untagging is a tombstone. */
const DAY_TAG_FIXED = ['localDate', 'tag'] as const;
const BODY = 'api::body-measurement.body-measurement';
/** The body fields its cross-field rules read (body-measurements.md §1). */
const BODY_RULE_FIELDS = ['localDate', 'measuredAt', 'waistCm', 'hipsCm', 'chestCm', 'armCm', 'thighCm', 'armSide'] as const;
/** body-measurements.md §1: the first rule a measurement breaks, as its 400. Messages name the field only. */
const checkBody = (row: Record<string, unknown>) => {
  const [issue] = bodyIssues(row);
  if (issue) refuse(issue.code, issue.path[0], issue.message);
};
const SESSION = 'api::workout-session.workout-session';
/**
 * A set's marks the server keeps consistent, clearing (never refusing), because older apps send a
 * set back unchanged and their user may make it a warm-up or untick it:
 * - eased-sets.md §1: a warm-up is never eased;
 * - gym.md "Set effort and tags" (#950): a warm-up carries no `effort` or `tag`, and a set that isn't
 *   done carries no `effort`.
 */
export const clearEasedWarmups = (row: Record<string, unknown>) => {
  if (!Array.isArray(row.sets)) return;
  row.sets = (row.sets as Array<Record<string, unknown>>).map((set) => {
    if (!set || typeof set !== 'object') return set;
    const drop = set.warmup === true ? ['eased', 'effort', 'tag'] : set.done !== true ? ['effort'] : [];
    if (!drop.some((k) => k in set)) return set;
    return Object.fromEntries(Object.entries(set).filter(([k]) => !drop.includes(k)));
  });
};
/** The session fields gym-repeats.md §1's rules read; clientId is fixed at create. */
const SESSION_REPEAT_FIELDS = ['clientId', 'repeatOf', 'routineId', 'routineName', 'planId', 'planDay', 'planRevision', 'planWeekNo'] as const;
const PLAN = 'api::training-plan.training-plan';
/** training-plans.md §2: the fields the whole-plan rules read, on a create or a PUT merged with the stored row. */
const PLAN_RULE_FIELDS = ['source', 'templateId', 'weekdays', ...PLAN_CONTENT_FIELDS] as const;
/** training-plans.md §2: the whole-plan rules' 400, naming the fields only. */
const checkPlan = (plan: Record<string, unknown>) => {
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const issues = planIssues({ ...plan, lighterWeeks: list(plan.lighterWeeks), weekSets: list(plan.weekSets), days: list(plan.days), templateId: plan.templateId ?? null } as never);
  if (issues.length > 0) throw new errors.ValidationError('Invalid input', { issues: issues.map((i) => ({ ...i, code: 'custom' })) });
};
/** gym-repeats.md §1: the first rule a session's repeat fields break, as its 400. Messages name the field only. */
const checkSessionRepeat = (row: Record<string, unknown>) => {
  const [issue] = sessionRepeatIssues(row);
  if (issue) refuse(issue.code, issue.path[0], issue.message);
};
/** The activity fields its cross-field rules read (activity.md §1). */
const ACTIVITY_RULE_FIELDS = ['localDate', 'startedAt', 'endedAt', 'movingSeconds', 'pauses', 'source', 'hcRecordId'] as const;
const isEmpty = (n: unknown) => !n || (typeof n === 'object' && Object.keys(n as object).length === 0);

/** Label nutrients only on label rows (my-foods.md §1): 400 `nutrients_not_from_label` otherwise. */
const checkItemNutrients = (items: unknown) => {
  if (!Array.isArray(items)) return;
  const at = nutrientsOffLabel(items as Item[]);
  if (at >= 0) refuse('nutrients_not_from_label', 'items', 'Nutrients only on a label row (fixed: "label")');
};

const MEAL = 'api::meal-entry.meal-entry';
const SAVED = 'api::saved-meal.saved-meal';
/** The types whose totals are their items' sums unless the client sends its own (an update). */
const ITEM_TOTALS = new Set([MEAL, SAVED]);

/** Sums of a meal's items: calories are whole numbers, protein to 0.1 g. */
export const totalsOf = (items: Array<{ calories: number; proteinG: number }>) => ({
  calories: items.reduce((sum, i) => sum + i.calories, 0),
  proteinG: Math.round(items.reduce((sum, i) => sum + i.proteinG, 0) * 10) / 10,
});

type Ctx = {
  params?: { id?: string };
  request: { method: string; body?: { data?: unknown } };
  state?: { user?: { documentId?: string } };
};

/** A refusal with a code the app branches on; never echoes what was sent. */
const refuse = (code: string, path: string, message: string): never => {
  throw new errors.ValidationError('Invalid input', { code, issues: [{ path: [path], message, code: 'custom' }] });
};

/** supersets.md §3: every id of a sent group has a done working set in `sets` (one code for the rule). */
const checkSupersets = (groups: unknown, sets: unknown) => {
  if (!Array.isArray(groups) || groups.length === 0) return;
  const bad = supersetLiftsNotDone(groups as SessionSuperset[], Array.isArray(sets) ? sets : []);
  if (bad.length > 0) refuse('superset_lift_not_done', `supersets.${bad[0]}.exerciseIds`, 'Each lift in a superset has a done working set');
};

/** 400 with the activity rules' issues (they name the field, never the value). */
const failIssues = (issues: ReturnType<typeof activityIssues>) => {
  if (issues.length > 0) throw new errors.ValidationError('Invalid input', { issues });
};

const fail = (error: z.ZodError): never => {
  throw new errors.ValidationError('Invalid input', {
    issues: error.issues.map(({ path, message, code }) => ({ path, message, code })),
  });
};

/**
 * Route middleware on per-user create and update, after strip-owner: `data` must match the shared
 * zod `*Input` schema (create) or its `.partial()` plus `deletedAt` (update, which is also how a
 * tombstone is written). A mismatch is 400 with `error.details.issues[]`, as /api/me/profile
 * answers. The parsed value replaces `data`, so strings arrive trimmed and unknown keys are dropped;
 * on update only the keys the client sent are kept (no defaults fill in what it left out).
 */
export default (config: { uid: string }, { strapi }: { strapi: Core.Strapi }) => {
  const create = INPUTS[config.uid];
  if (!create) throw new Error(`validate-input: no input schema for ${config.uid}`);
  const update = create.partial().extend({
    deletedAt: IsoDateTime.nullable().optional(),
    // meal-finetune.md §C: a correction is sent on an update only
    ...(config.uid === MEAL ? { correction: Correction.nullable().optional() } : {}),
    // activity.md §2: heart-rate patches, write-only, applied to the stored arrays
    ...(config.uid === SESSION ? WorkoutSessionPatches : {}),
    // gym.md `setsRev`: the sets revision the client last saw, write-only, checked with `sets` only
    ...(config.uid === SESSION ? { ifSetsRev: z.int().min(0).max(1_000_000_000).optional() } : {}),
    // user-recipes.md §3: write-only, read by recipe-estimate, never stored
    ...(config.uid === USER_RECIPE ? { reestimate: z.literal(true).optional() } : {}),
  });
  const hasItems = ITEM_TOTALS.has(config.uid);

  /**
   * The record date being **set** must be within a year of today (lib/date-window.ts): on a create,
   * or an update that changes it. Edits and tombstones of existing old rows always pass.
   */
  const checkDates = async (ctx: Ctx, data: Record<string, unknown>, isCreate: boolean) => {
    for (const field of RECORD_DATE_FIELDS) {
      const value = data[field];
      if (typeof value !== 'string' || inDateWindow(value)) continue;
      if (!isCreate) {
        const row = await ownRow(ctx, [field]);
        if (row && row[field] === value) continue;
      }
      const { from, to } = dateWindow();
      refuse('date_out_of_range', field, `Must be between ${from} and ${to}`);
    }
  };

  /** The stored items (and a meal's servings and removed names) of the caller's own row, for the §E merge; none when it isn't theirs. */
  const storedRow = async (ctx: Ctx): Promise<{ items: Item[] | null; servings: number; removedItems?: unknown } | null> => {
    const id = ctx.params?.id;
    const user = ctx.state?.user?.documentId;
    if (!id || typeof user !== 'string') return null;
    const row = (await strapi.db.query(config.uid).findOne({
      where: { documentId: id, owner: { documentId: user } },
      select: config.uid === MEAL ? ['items', 'servings', 'removedItems'] : ['items'],
    })) as { items?: Item[] | null; servings?: number | string | null; removedItems?: unknown } | null;
    return row ? { items: row.items ?? null, servings: Number(row.servings ?? 1) || 1, removedItems: row.removedItems } : null;
  };

  /**
   * The per-serving values of the caller's own live label foods that `items` name (my-foods.md §3):
   * a new label row from a food keeps the food's own values, exactly as printed. One owner-scoped
   * query; any other id (another user's, a deleted one, unknown) is simply not in the map.
   */
  /** food-memory.md §4: a create's `memory` notes, kept only where the match reproduces them. */
  const notesChecked = async (ctx: Ctx, items: Item[]): Promise<Item[]> => {
    const user = ctx.state?.user?.documentId;
    if (!items.some((i) => i.memory) || typeof user !== 'string') return items.map(({ memory: _m, ...rest }) => rest as Item);
    const owner = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: user }, select: ['id'] })) as { id: number } | null;
    if (!owner) return items.map(({ memory: _m, ...rest }) => rest as Item);
    return (await verifiedNotes(strapi, owner.id, items as never)) as unknown as Item[];
  };

  const ownFoods = async (ctx: Ctx, items: Item[]): Promise<Map<string, PerServing>> => {
    const ids = [...new Set(items.filter((i) => i.fixed === 'label' && typeof i.food === 'string').map((i) => i.food as string))];
    const user = ctx.state?.user?.documentId;
    if (ids.length === 0 || typeof user !== 'string') return new Map();
    const rows = (await strapi.db.query(MY_FOOD).findMany({
      where: { documentId: { $in: ids }, owner: { documentId: user }, deletedAt: null, source: 'label' },
      select: ['documentId', 'kcalPerServing', 'proteinPerServing', 'nutrients'],
    })) as Array<{ documentId: string; kcalPerServing: number | string; proteinPerServing: number | string; nutrients?: PerServing['nutrients'] | null }>;
    return new Map(
      rows.map((r) => [r.documentId, { kcal: Number(r.kcalPerServing), proteinG: Number(r.proteinPerServing), ...(r.nutrients && Object.keys(r.nutrients).length > 0 ? { nutrients: r.nutrients } : {}) }])
    );
  };

  /** The caller's own row's `select` fields, or null when it isn't theirs. */
  const ownRow = async (ctx: Ctx, select: string[]): Promise<Record<string, unknown> | null> => {
    const user = ctx.state?.user?.documentId;
    if (!ctx.params?.id || typeof user !== 'string') return null;
    return (await strapi.db.query(config.uid).findOne({ where: { documentId: ctx.params.id, owner: { documentId: user } }, select })) as Record<string, unknown> | null;
  };

  /**
   * activity.md §2 (`totalKcal`, QA 3 on #511): an `enrichment` object that leaves out the
   * `totalKcal` key, with no `activeKcal`, keeps the stored total. Apps 1.4–1.6 don't know the key:
   * their re-read sends a whole new object without it, and nothing would read the total again.
   * Current apps always send the key (`null` when there's none), so their read still replaces it.
   */
  const keepTotalKcal = (next: unknown, stored: unknown): unknown => {
    if (!next || typeof next !== 'object' || 'totalKcal' in next) return next;
    if ((next as { activeKcal?: unknown }).activeKcal != null) return next;
    const total = stored && typeof stored === 'object' ? (stored as { totalKcal?: unknown }).totalKcal : undefined;
    if (typeof total !== 'number') return next;
    const merged = { ...(next as object), totalKcal: total } as { activeKcal?: unknown; totalKcal: number };
    // The never-both rule on the merged object too (security on #511), not only on what was sent
    if (merged.activeKcal != null) refuse('total_and_active_kcal', 'totalKcal', 'totalKcal only when activeKcal is null');
    return merged;
  };
  /** Whether an `enrichment` value would take a stored total (keepTotalKcal). */
  const mayKeepTotal = (next: unknown) =>
    !!next && typeof next === 'object' && !('totalKcal' in next) && (next as { activeKcal?: unknown }).activeKcal == null;

  /**
   * activity.md §2: the v1.4.0 gym-session fields a 1.3.0 app doesn't know. It replaces `sets` and
   * `cardio` whole, so a field it **omits** keeps the stored value, copied only from the caller's own
   * stored session; `null` clears it; with no stored match there is none.
   * - `cardio[].enrichment`, `cardio[].startedAt` and `cardio[].speedUnit`: the block at the same
   *   index with the same `kind`;
   * - `sets[].doneAt` and `sets[].hr`: the set with the same `exerciseId` and `setIndex`, only while
   *   the sent set is still done (an un-tick by an old app drops them).
   */
  /**
   * supersets.md §3, under the session's lock: a sent `supersets` is checked against the sets as they
   * will be stored (the sent ones, else the stored ones), 400 `superset_lift_not_done`. Sets sent
   * without `supersets` keep the stored groups, pruned against the new sets: never refused (QA 3 on
   * #1056), so an older app's PUT always goes through.
   */
  const supersetRules = async (ctx: Ctx, kept: Record<string, unknown>, sent: ReadonlySet<string>) => {
    if (sent.has('supersets')) {
      if (!Array.isArray(kept.supersets)) return;
      const sets = Array.isArray(kept.sets) ? kept.sets : ((await ownRow(ctx, ['sets']))?.sets ?? []);
      checkSupersets(kept.supersets, Array.isArray(sets) ? sets : []);
      return;
    }
    if (!Array.isArray(kept.sets)) return;
    const row = await ownRow(ctx, ['supersets']);
    if (!row || !Array.isArray(row.supersets)) return;
    kept.supersets = pruneSupersets(row.supersets, kept.sets as Array<Record<string, unknown>>);
  };

  const keepSessionExtras = async (ctx: Ctx, raw: Record<string, unknown>, kept: Record<string, unknown>) => {
    const omits = (list: unknown, i: number, key: string) => {
      const item = Array.isArray(list) ? list[i] : undefined;
      return !!item && typeof item === 'object' && !(key in (item as object));
    };
    const blocks = Array.isArray(kept.cardio) ? (kept.cardio as Array<Record<string, unknown>>) : null;
    const sets = Array.isArray(kept.sets) ? (kept.sets as Array<Record<string, unknown>>) : null;
    const CARDIO_KEPT = ['enrichment', 'startedAt', 'speedUnit'];
    const needCardio = !!blocks?.some((b, i) => CARDIO_KEPT.some((key) => omits(raw.cardio, i, key)) || mayKeepTotal(b.enrichment));
    const SET_KEPT = ['doneAt', 'hr'];
    // eased-sets.md §2 and #950: `eased`, `effort` and `tag` are kept whether or not the set is done
    // (the warm-up and not-done rules clear them after)
    const MARKS = ['eased', 'effort', 'tag'];
    const needSets = !!sets?.some((set, i) => (set.done === true && SET_KEPT.some((key) => omits(raw.sets, i, key))) || MARKS.some((key) => omits(raw.sets, i, key)));
    if (!needCardio && !needSets) return;
    const row = await ownRow(ctx, ['cardio', 'sets']);
    if (!row) return;
    if (blocks && needCardio) {
      const stored = Array.isArray(row.cardio) ? (row.cardio as Array<Record<string, unknown> | null>) : [];
      kept.cardio = blocks.map((block, i) => {
        const before = stored[i];
        if (!before || before.kind !== block.kind) return block;
        const out = { ...block };
        for (const key of CARDIO_KEPT) if (omits(raw.cardio, i, key) && before[key] != null) out[key] = before[key];
        if (!omits(raw.cardio, i, 'enrichment')) out.enrichment = keepTotalKcal(out.enrichment, before.enrichment);
        return out;
      });
    }
    if (sets && needSets) {
      const stored = Array.isArray(row.sets) ? (row.sets as Array<Record<string, unknown> | null>) : [];
      kept.sets = sets.map((set, i) => {
        const before = stored.find((s) => s && s.exerciseId === set.exerciseId && s.setIndex === set.setIndex);
        if (!before) return set;
        const out = { ...set };
        if (set.done === true) for (const key of SET_KEPT) if (omits(raw.sets, i, key) && before[key] != null) out[key] = before[key];
        if (omits(raw.sets, i, 'eased') && typeof before.eased === 'boolean') out.eased = before.eased;
        for (const key of ['effort', 'tag']) if (omits(raw.sets, i, key) && typeof before[key] === 'string') out[key] = before[key];
        return out;
      });
    }
  };

  /**
   * activity.md §2 (after #352): heart-rate patches applied to the **stored** `sets` and `cardio`, so
   * a phone saving heart rate never sends, or overwrites, the arrays another phone may have edited.
   * A set takes `hr` only while it is still done; a block takes `enrichment` only while its kind
   * matches; anything with no match is skipped and the rest applies. The patch keys never reach the
   * row: only the arrays they change do.
   */
  const applyHeartRatePatches = async (ctx: Ctx, kept: Record<string, unknown>) => {
    const sets = kept.setHeartRates as Array<{ exerciseId: string; setIndex: number; hr: unknown }> | undefined;
    const blocks = kept.cardioEnrichment as Array<{ index: number; kind: string; enrichment: unknown }> | undefined;
    delete kept.setHeartRates;
    delete kept.cardioEnrichment;
    if (!sets?.length && !blocks?.length) return;
    const row = await ownRow(ctx, ['sets', 'cardio']);
    if (!row) return;
    if (sets?.length && Array.isArray(row.sets)) {
      let changed = false;
      const next = (row.sets as Array<Record<string, unknown> | null>).map((stored) => {
        if (!stored || stored.done !== true) return stored;
        const patch = [...sets].reverse().find((p) => p.exerciseId === stored.exerciseId && p.setIndex === stored.setIndex);
        if (!patch) return stored;
        changed = true;
        const out = { ...stored };
        if (patch.hr === null) delete out.hr;
        else out.hr = patch.hr;
        return out;
      });
      if (changed) kept.sets = next;
    }
    if (blocks?.length && Array.isArray(row.cardio)) {
      let changed = false;
      const next = (row.cardio as Array<Record<string, unknown> | null>).map((stored, i) => {
        const patch = [...blocks].reverse().find((p) => p.index === i);
        if (!stored || !patch || stored.kind !== patch.kind) return stored;
        changed = true;
        const out = { ...stored };
        if (patch.enrichment === null) delete out.enrichment;
        // A patch without the totalKcal key keeps the stored total through keepSessionExtras, which
        // runs over the patched blocks right after this (QA 3 on #541): one place, not two
        else out.enrichment = patch.enrichment;
        return out;
      });
      if (changed) kept.cardio = next;
    }
  };

  /**
   * `work` for one gym session at a time, on every instance: under the session's lock, in one
   * transaction that the update joins (lib/owner-lock.ts), so a read of the stored arrays and the
   * write built from it can't straddle another phone's update (QA 2 on #352).
   */
  const lockedSession = (ctx: Ctx, work: () => Promise<void>) => lockedRow(ctx, 'arrays', work);

  /**
   * `work` for one row at a time, on every instance: under the row's lock, in one transaction that the
   * update joins (lib/owner-lock.ts). Only the caller's own row takes a lock: another id goes on
   * unlocked to its 404, so no one can hold up someone else's row (security on #356).
   */
  const lockedRow = async (ctx: Ctx, purpose: string, work: () => Promise<void>): Promise<void> => {
    if (!(await ownRow(ctx, ['id']))) return work();
    const key = rowLockKey(config.uid, purpose, String(ctx.params?.id ?? ''));
    const release = await acquireLocalLock(key);
    try {
      await strapi.db.transaction(async ({ trx }: { trx: never }) => {
        await sharedLockInTransaction(strapi, trx, key);
        await work();
      });
    } finally {
      release();
    }
  };

  /**
   * gym.md "Plates": every machine in `plates` must be in the gym's `equipment` (400
   * `plates_without_equipment`), and the sizes are stored high to low.
   */
  const checkPlates = (data: Record<string, unknown>, equipment: Record<string, unknown>) => {
    const plates = data.plates as GymPlates | null | undefined;
    if (!plates) return;
    const missing = Object.keys(plates.machines ?? {}).filter((family) => !(family in equipment));
    if (missing.length > 0) refuse('plates_without_equipment', 'plates', 'Each plate-loaded machine must be in the gym’s equipment');
    data.plates = { ...plates, available: sortedPlates(plates.available) };
  };

  /**
   * gym.md "Plates", on an update that sends `plates` or `equipment`, under the gym's lock with the
   * stored row: sent plates are checked against the equipment the gym will have; a new `equipment`
   * without `plates` (an app ≤ 1.4, or a preset change) drops the stored entries of families it no
   * longer has, in the same write.
   */
  const gymPlatesRules = async (ctx: Ctx, kept: Record<string, unknown>, sent: Set<string>) => {
    const stored = await ownRow(ctx, ['equipment', 'plates']);
    if (!stored) return;
    const equipment = (sent.has('equipment') ? kept.equipment : stored.equipment) as Record<string, unknown> | null | undefined;
    if (sent.has('plates')) return checkPlates(kept, equipment ?? {});
    const current = GymPlates.safeParse(stored.plates);
    if (!current.success) return;
    const machines = Object.fromEntries(Object.entries(current.data.machines ?? {}).filter(([family]) => equipment && family in equipment));
    if (Object.keys(machines).length !== Object.keys(current.data.machines ?? {}).length) kept.plates = { ...current.data, machines };
  };

  /** activity.md §1a: a non-null `distanceSource` needs a non-null `distanceM`, on the row as it will be stored. */
  const checkDistanceSource = (row: Record<string, unknown>) => {
    if (row.distanceSource != null && row.distanceM == null) {
      refuse('distance_source_without_distance', 'distanceSource', 'distanceSource goes with a distanceM');
    }
  };

  /**
   * activity.md §1a, on an update that sends `distanceM` or `distanceSource`, under the session's lock
   * with the stored row: a `distanceM` that changes without a `distanceSource` (an app ≤ 1.5's edit)
   * resets it to null, as does `distanceM: null`; then the merged row is checked.
   */
  const distanceSourceRules = async (ctx: Ctx, kept: Record<string, unknown>, sent: Set<string>) => {
    const stored = await ownRow(ctx, ['distanceM', 'distanceSource']);
    if (!stored) return;
    const same = (a: unknown, b: unknown) => (a == null ? b == null : b != null && Number(a) === Number(b));
    if (sent.has('distanceM') && !sent.has('distanceSource') && !same(kept.distanceM, stored.distanceM)) kept.distanceSource = null;
    if (sent.has('distanceM') && kept.distanceM === null && !sent.has('distanceSource')) kept.distanceSource = null;
    checkDistanceSource({ ...stored, ...kept });
  };

  /** A food's update: nutrients only while it is a label food; becoming manual clears them. */
  const foodRules = async (ctx: Ctx, kept: Record<string, unknown>) => {
    if ('nutrients' in kept && isEmpty(kept.nutrients)) kept.nutrients = null;
    const user = ctx.state?.user?.documentId;
    const row = ctx.params?.id && typeof user === 'string'
      ? ((await strapi.db.query(MY_FOOD).findOne({ where: { documentId: ctx.params.id, owner: { documentId: user } }, select: ['source', 'barcode', 'dataSource'] })) as { source?: string; barcode?: string | null; dataSource?: string | null } | null)
      : null;
    const source = (kept.source as string | undefined) ?? row?.source;
    if (source === 'manual') {
      if (kept.nutrients) refuse('nutrients_not_from_label', 'nutrients', 'Nutrients only on a label food');
      kept.nutrients = null;
      // foods-barcode.md §4: a manual food has no barcode either
      if (kept.barcode) refuse('barcode_without_label', 'barcode', 'A barcode only on a label food');
      if (kept.dataSource) refuse('data_source_without_barcode', 'dataSource', 'dataSource only with a barcode');
      if (row?.barcode != null || 'barcode' in kept) kept.barcode = null;
      if (row?.dataSource != null || 'dataSource' in kept) kept.dataSource = null;
      return;
    }
    // On the row as it will be stored: omitted fields keep their stored values
    checkFoodBarcode({ source, barcode: 'barcode' in kept ? kept.barcode : row?.barcode, dataSource: 'dataSource' in kept ? kept.dataSource : row?.dataSource });
  };

  /** foods-barcode.md §4: a barcode only on a label food, a data source only with a barcode. */
  const checkFoodBarcode = (row: Record<string, unknown>) => {
    if (row.barcode != null && row.source !== 'label') refuse('barcode_without_label', 'barcode', 'A barcode only on a label food');
    if (row.dataSource != null && row.barcode == null) refuse('data_source_without_barcode', 'dataSource', 'dataSource only with a barcode');
  };

  return async (ctx: Ctx, next: () => Promise<void>) => {
    const body = ctx.request.body;
    const data = body?.data;
    if (!body || data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new errors.ValidationError('Missing "data" payload in the request body');
    }

    if (ctx.request.method === 'POST') {
      const parsed = create.safeParse(data);
      if (!parsed.success) fail(parsed.error);
      const created = parsed.data as Record<string, unknown>;
      // photo.md "Receipt photos": photoKind marks a photo meal only
      if (config.uid === MEAL && created.photoKind != null && created.source !== 'photo') {
        refuse('photo_kind_without_photo', 'photoKind', 'photoKind goes with source photo');
      }
      if (config.uid === GYM_UID) checkPlates(created, (created.equipment ?? {}) as Record<string, unknown>);
      if (hasItems && Array.isArray(created.items)) {
        const tidy = (created.items as Item[]).map(tidyItem);
        created.items = labelRows(tidy, { servings: Number(created.servings ?? 1) || 1, foods: await ownFoods(ctx, tidy) });
        // portion-questions.md §1, §3: only the estimator sets the flag, so a create drops every
        // client-sent one (App 3 and Security on #561: the app answers on the review before Save).
        // The server's own estimate, which runs after this, sets them under the code limits
        created.items = limitAmountGuesses(created.items as Item[], { none: true });
        checkItemNutrients(created.items);
        // food-memory.md §4: a create's notes are re-checked against the memory, never trusted as sent
        if (config.uid === MEAL) created.items = await notesChecked(ctx, created.items as Item[]);
      }
      if (config.uid === ACTIVITY) failIssues(activityIssues(created));
      if (config.uid === SLEEP) checkSleep(created);
      if (config.uid === BODY) checkBody(created);
      if (config.uid === SESSION) checkSessionRepeat(created);
      // supersets.md §3: a sent group's lifts each have a done working set
      if (config.uid === SESSION) checkSupersets(created.supersets, created.sets);
      // gym.md "Imported sessions": only the import endpoint marks a session imported
      if (config.uid === SESSION && created.importedFrom != null) refuse('imported_from_import_only', 'importedFrom', 'importedFrom is set by the import only');
      if (config.uid === PLAN) checkPlan(created);
      if (config.uid === ACTIVITY) checkDistanceSource(created);
      // A food: nutrients only from a label; an empty object is none (my-foods.md §1–§2)
      if (config.uid === MY_FOOD) {
        if (isEmpty(created.nutrients)) created.nutrients = null;
        if (created.nutrients && created.source !== 'label') refuse('nutrients_not_from_label', 'nutrients', 'Nutrients only on a label food');
        checkFoodBarcode(created);
      }
      if (config.uid === USER_RECIPE) plainSource(created);
      if (config.uid === SESSION) clearEasedWarmups(created);
      // After the types' own rules, so their codes stand (sleep's and body's pre-2010 floor)
      await checkDates(ctx, created, true);
      body.data = created;
    } else {
      const parsed = update.safeParse(data);
      if (!parsed.success) fail(parsed.error);
      const sent = new Set(Object.keys(data));
      const kept: Record<string, unknown> = Object.fromEntries(
        Object.entries(parsed.data ?? {}).filter(([key]) => sent.has(key))
      );
      // gym.md `setsRev`: never stored; checked below only when `sets` is sent
      const ifSetsRev = kept.ifSetsRev as number | undefined;
      delete kept.ifSetsRev;
      await checkDates(ctx, kept, false);
      // activity.md §2: a top-level enrichment without the totalKcal key keeps the stored total
      if ((config.uid === ACTIVITY || config.uid === SESSION) && mayKeepTotal(kept.enrichment)) {
        const stored = await ownRow(ctx, ['enrichment']);
        if (stored) kept.enrichment = keepTotalKcal(kept.enrichment, stored.enrichment);
      }
      // A correction re-estimates: it can't come with numbers of the user's own (meal-finetune.md §C)
      if (config.uid === MEAL && typeof kept.correction === 'string' && ['items', 'calories', 'proteinG'].some((key) => sent.has(key))) {
        refuse('correction_with_numbers', 'correction', 'A correction is sent without items, calories or proteinG');
      }
      // Items sent without the new fields keep what the stored ones had (meal-finetune.md §E)
      if (hasItems && Array.isArray(kept.items)) {
        const stored = await storedRow(ctx);
        // §E, then a label row's rescale or hand edit (my-foods.md §3)
        const merged = mergeItems(kept.items as Item[], stored?.items);
        kept.items = labelRows(merged, {
          servings: 'servings' in kept ? Number(kept.servings) || 1 : (stored?.servings ?? 1),
          stored: stored?.items,
          storedServings: stored?.servings ?? 1,
          foods: await ownFoods(ctx, merged),
        });
        // portion-questions.md §3: the merge keeps or clears the flag, never adds it; a fixed row and
        // a saved meal carry none
        kept.items = limitAmountGuesses(kept.items as Item[], { none: config.uid === SAVED });
        checkItemNutrients(kept.items);
        // A food the user removed stays removed: a re-estimate won't bring it back (meal-finetune.md
        // §C addendum). Server-owned, never sent back in reads
        if (config.uid === MEAL && stored) kept.removedItems = removedAfter(stored.items, kept.items as Item[], stored.removedItems);
      }
      // My foods: the rules read the stored row, so they run under its lock with the write (security on #416)
      if (config.uid === MY_FOOD && ['nutrients', 'source', 'barcode', 'dataSource'].some((key) => key in kept)) {
        return lockedRow(ctx, 'food', async () => {
          await foodRules(ctx, kept);
          body.data = kept;
          await next();
        });
      }
      // photo.md "Receipt photos": photoKind marks a photo meal only, on the row as it will be stored
      if (config.uid === MEAL && (sent.has('photoKind') || sent.has('source'))) {
        const stored = await ownRow(ctx, ['source', 'photoKind']);
        const next = { ...(stored ?? {}), ...kept };
        if (next.photoKind != null && next.source !== 'photo') refuse('photo_kind_without_photo', 'photoKind', 'photoKind goes with source photo');
      }
      // gym.md "Setup notes": a PUT of `setupNotes` takes the gym's row lock too, so Claude's
      // set_setup_note and its undo (which take it) never interleave with the app's whole-map write
      if (config.uid === GYM_UID && (sent.has('plates') || sent.has('equipment') || sent.has('setupNotes'))) {
        return lockedRow(ctx, GYM_ROW_LOCK, async () => {
          if (sent.has('plates') || sent.has('equipment')) await gymPlatesRules(ctx, kept, sent);
          body.data = kept;
          await next();
        });
      }
      // day-tags.md §2: a PUT may resend the stored date and key, never change them
      if (config.uid === DAY_TAG && DAY_TAG_FIXED.some((key) => sent.has(key))) {
        const stored = await ownRow(ctx, [...DAY_TAG_FIXED]);
        const moved = stored ? DAY_TAG_FIXED.find((key) => sent.has(key) && kept[key] !== stored[key]) : undefined;
        if (moved) refuse('day_tag_fixed', moved, 'Fixed at create');
      }
      // sleep.md §1: the rules across fields, on the row as it will be stored
      if (config.uid === SLEEP && SLEEP_RULE_FIELDS.some((key) => sent.has(key))) {
        const stored = await ownRow(ctx, [...SLEEP_RULE_FIELDS]);
        if (stored) checkSleep({ ...stored, ...kept });
      }
      // body-measurements.md §1: the rules across fields, on the row as it will be stored, so a PUT
      // can't clear the last site or leave armSide without armCm
      if (config.uid === BODY && BODY_RULE_FIELDS.some((key) => sent.has(key))) {
        const stored = await ownRow(ctx, [...BODY_RULE_FIELDS]);
        if (stored) checkBody({ ...stored, ...kept });
      }
      // activity.md §1: the rules across fields, on the row as it will be stored
      if (config.uid === ACTIVITY && ACTIVITY_RULE_FIELDS.some((key) => sent.has(key))) {
        const stored = await ownRow(ctx, [...ACTIVITY_RULE_FIELDS]);
        if (stored) failIssues(activityIssues({ ...stored, ...kept }));
      }
      // training-plans.md §2: the whole-plan rules on the plan as it will be stored, on every PUT
      // (Security on #833), so a PUT of one field (templateId, weeks) can't break the pair, the keys
      // or the day cap
      // A tombstone always goes through (sync.md), whatever the stored plan holds
      if (config.uid === PLAN && (kept.deletedAt === undefined || kept.deletedAt === null)) {
        const stored = await ownRow(ctx, [...PLAN_RULE_FIELDS]);
        if (stored) checkPlan({ ...stored, ...kept });
      }
      // gym-repeats.md §1: the rules across the repeat fields, on the row as it will be stored. A PUT
      // that omits them keeps them (and doesn't reach this check)
      // gym.md "Imported sessions": write-once. Left out keeps it; the stored value is fine; anything else is refused
      if (config.uid === SESSION && sent.has('importedFrom')) {
        const stored = await ownRow(ctx, ['importedFrom']);
        if (stored && (stored.importedFrom ?? null) !== (kept.importedFrom ?? null)) refuse('imported_from_fixed', 'importedFrom', 'importedFrom can’t change');
      }
      if (config.uid === SESSION && SESSION_REPEAT_FIELDS.some((key) => key !== 'clientId' && sent.has(key))) {
        const stored = await ownRow(ctx, [...SESSION_REPEAT_FIELDS]);
        if (stored) checkSessionRepeat({ ...stored, ...kept, clientId: stored.clientId });
      }
      if (config.uid === ACTIVITY && (sent.has('distanceM') || sent.has('distanceSource'))) {
        return lockedRow(ctx, 'distance', async () => {
          await distanceSourceRules(ctx, kept, sent);
          body.data = kept;
          await next();
        });
      }
      // A gym session's arrays (sent whole, or patched): read and written under the session's lock
      if (config.uid === SESSION && ['sets', 'cardio', 'setHeartRates', 'cardioEnrichment', 'supersets'].some((key) => sent.has(key))) {
        if ((sent.has('setHeartRates') || sent.has('cardioEnrichment')) && (sent.has('sets') || sent.has('cardio'))) {
          refuse('heart_rate_patch_with_arrays', 'setHeartRates', 'Heart-rate patches are sent without sets and cardio');
        }
        return lockedSession(ctx, async () => {
          // gym.md `setsRev`: a PUT that sends `sets` moves the revision; with `ifSetsRev` it must match
          // the stored one, read under this lock, or nothing is written (409 stale_sets). A heart-rate
          // patch, cardio or anything else leaves it alone, so the phone's own patch never makes a
          // later save stale
          if (sent.has('sets')) {
            const row = await ownRow(ctx, ['setsRev']);
            const current = Number(row?.setsRev ?? 0) || 0;
            // Only on the caller's own row: another id goes on to its 404, never a 409 that would say it exists
            if (row && ifSetsRev !== undefined && ifSetsRev !== current) {
              const stale = createError(409, 'This workout changed since', { details: { code: 'stale_sets', field: 'sets', setsRev: current } });
              stale.name = 'ConflictError';
              throw stale;
            }
            if (row) kept.setsRev = current + 1;
          }
          await applyHeartRatePatches(ctx, kept);
          if (Array.isArray(kept.cardio) || Array.isArray(kept.sets)) await keepSessionExtras(ctx, data as Record<string, unknown>, kept);
          await supersetRules(ctx, kept, sent);
          // gym.md "Added lifts in `slots`" (#1201): Edit sets on a finished session never sends
          // `slots`, so an added or renamed added lift gets its entry here; a sent `slots` wins
          if (Array.isArray(kept.sets) && !sent.has('slots')) {
            const row = await ownRow(ctx, ['endedAt', 'slots']);
            const slots = row?.endedAt ? reconcileSlots(row.slots, kept.sets) : null;
            if (slots) kept.slots = slots;
          }
          clearEasedWarmups(kept);
          body.data = kept;
          await next();
        });
      }
      // A meal or saved meal edited by hand: items sent without totals → the totals are the items'
      // sums. Totals the user sends are kept as their edit.
      if (hasItems && Array.isArray(kept.items) && !sent.has('calories') && !sent.has('proteinG')) {
        Object.assign(kept, totalsOf(kept.items as Array<{ calories: number; proteinG: number }>));
      }
      if (config.uid === USER_RECIPE) plainSource(kept);
      body.data = kept;
    }
    await next();
  };
};
