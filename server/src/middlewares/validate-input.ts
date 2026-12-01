import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { z } from 'zod';

import { mergeItems, removedAfter, tidyItem, type Item } from '../lib/item-merge';
import { CheckInInput, Correction, DailyStepsInput, WaterEntryInput, DayOffInput, IsoDateTime, MealEntryInput, SavedMealInput, WeightEntryInput, WorkoutSessionInput, GymInput } from '../shared/schemas';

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

  /** The stored items of the caller's own row (and a meal's removed names), for the §E merge; none when it isn't theirs. */
  const storedRow = async (ctx: Ctx): Promise<{ items: Item[] | null; removedItems?: unknown } | null> => {
    const id = ctx.params?.id;
    const user = ctx.state?.user?.documentId;
    if (!id || typeof user !== 'string') return null;
    const row = (await strapi.db.query(config.uid).findOne({
      where: { documentId: id, owner: { documentId: user } },
      select: config.uid === MEAL ? ['items', 'removedItems'] : ['items'],
    })) as { items?: Item[] | null; removedItems?: unknown } | null;
    return row ? { items: row.items ?? null, removedItems: row.removedItems } : null;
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
      if (hasItems && Array.isArray(created.items)) created.items = (created.items as Item[]).map(tidyItem);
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
        kept.items = mergeItems(kept.items as Item[], stored?.items);
        // A food the user removed stays removed: a re-estimate won't bring it back (meal-finetune.md
        // §C addendum). Server-owned, never sent back in reads
        if (config.uid === MEAL && stored) kept.removedItems = removedAfter(stored.items, kept.items as Item[], stored.removedItems);
      }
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
