import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { z } from 'zod';

import { CheckInInput, DailyStepsInput, DayOffInput, IsoDateTime, MealEntryInput, SavedMealInput, WeightEntryInput, WorkoutSessionInput, GymInput } from '../shared/schemas';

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

type Ctx = { request: { method: string; body?: { data?: unknown } } };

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
export default (config: { uid: string }, _ctx: { strapi: Core.Strapi }) => {
  const create = INPUTS[config.uid];
  if (!create) throw new Error(`validate-input: no input schema for ${config.uid}`);
  const update = create.partial().extend({ deletedAt: IsoDateTime.nullable().optional() });

  return async (ctx: Ctx, next: () => Promise<void>) => {
    const body = ctx.request.body;
    const data = body?.data;
    if (!body || data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new errors.ValidationError('Missing "data" payload in the request body');
    }

    if (ctx.request.method === 'POST') {
      const parsed = create.safeParse(data);
      if (!parsed.success) fail(parsed.error);
      body.data = parsed.data;
    } else {
      const parsed = update.safeParse(data);
      if (!parsed.success) fail(parsed.error);
      const sent = new Set(Object.keys(data));
      const kept: Record<string, unknown> = Object.fromEntries(
        Object.entries(parsed.data ?? {}).filter(([key]) => sent.has(key))
      );
      // A meal or saved meal edited by hand: items sent without totals → the totals are the items'
      // sums. Totals the user sends are kept as their edit.
      if (ITEM_TOTALS.has(config.uid) && Array.isArray(kept.items) && !sent.has('calories') && !sent.has('proteinG')) {
        Object.assign(kept, totalsOf(kept.items as Array<{ calories: number; proteinG: number }>));
      }
      body.data = kept;
    }
    await next();
  };
};
