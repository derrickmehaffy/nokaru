import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { z } from 'zod';

import { labelRows, mergeItems, nutrientsOffLabel, removedAfter, tidyItem, type Item, type PerServing } from '../lib/item-merge';
import { MyFoodInput, CheckInInput, Correction, DailyStepsInput, WaterEntryInput, DayOffInput, IsoDateTime, MealEntryInput, SavedMealInput, WeightEntryInput, WorkoutSessionInput, GymInput } from '../shared/schemas';

/** The shared contract schema of each per-user type's input. */
const INPUTS: Record<string, z.ZodObject> = {
  'api::meal-entry.meal-entry': MealEntryInput,
  'api::weight-entry.weight-entry': WeightEntryInput,
  'api::saved-meal.saved-meal': SavedMealInput,
  'api::day-off.day-off': DayOffInput,
  'api::workout-session.workout-session': WorkoutSessionInput,
  'api::gym.gym': GymInput,
  'api::check-in.check-in': CheckInInput,
  'api::daily-step.daily-step': DailyStepsInput,
  'api::water-entry.water-entry': WaterEntryInput,
  'api::my-food.my-food': MyFoodInput,
};

const MY_FOOD = 'api::my-food.my-food';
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
  });
  const hasItems = ITEM_TOTALS.has(config.uid);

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

  /** A food's update: nutrients only while it is a label food; becoming manual clears them. */
  const foodRules = async (ctx: Ctx, kept: Record<string, unknown>) => {
    if ('nutrients' in kept && isEmpty(kept.nutrients)) kept.nutrients = null;
    let source = kept.source as string | undefined;
    if (source === undefined) {
      const user = ctx.state?.user?.documentId;
      const row = ctx.params?.id && typeof user === 'string'
        ? ((await strapi.db.query(MY_FOOD).findOne({ where: { documentId: ctx.params.id, owner: { documentId: user } }, select: ['source'] })) as { source?: string } | null)
        : null;
      source = row?.source;
    }
    if (source === 'manual') {
      if (kept.nutrients) refuse('nutrients_not_from_label', 'nutrients', 'Nutrients only on a label food');
      kept.nutrients = null;
    }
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
      if (hasItems && Array.isArray(created.items)) {
        const tidy = (created.items as Item[]).map(tidyItem);
        created.items = labelRows(tidy, { servings: Number(created.servings ?? 1) || 1, foods: await ownFoods(ctx, tidy) });
        checkItemNutrients(created.items);
      }
      // A food: nutrients only from a label; an empty object is none (my-foods.md §1–§2)
      if (config.uid === MY_FOOD) {
        if (isEmpty(created.nutrients)) created.nutrients = null;
        if (created.nutrients && created.source !== 'label') refuse('nutrients_not_from_label', 'nutrients', 'Nutrients only on a label food');
      }
      body.data = created;
    } else {
      const parsed = update.safeParse(data);
      if (!parsed.success) fail(parsed.error);
      const sent = new Set(Object.keys(data));
      const kept: Record<string, unknown> = Object.fromEntries(
        Object.entries(parsed.data ?? {}).filter(([key]) => sent.has(key))
      );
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
        checkItemNutrients(kept.items);
        // A food the user removed stays removed: a re-estimate won't bring it back (meal-finetune.md
        // §C addendum). Server-owned, never sent back in reads
        if (config.uid === MEAL && stored) kept.removedItems = removedAfter(stored.items, kept.items as Item[], stored.removedItems);
      }
      if (config.uid === MY_FOOD && ('nutrients' in kept || 'source' in kept)) await foodRules(ctx, kept);
      // A meal or saved meal edited by hand: items sent without totals → the totals are the items'
      // sums. Totals the user sends are kept as their edit.
      if (hasItems && Array.isArray(kept.items) && !sent.has('calories') && !sent.has('proteinG')) {
        Object.assign(kept, totalsOf(kept.items as Array<{ calories: number; proteinG: number }>));
      }
      body.data = kept;
    }
    await next();
  };
};
