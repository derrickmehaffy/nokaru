import type { Core } from '@strapi/strapi';
import createError from 'http-errors';

import type { EstimateResult, Estimator } from '../services/estimator';
import { acquireOwnerLock } from '../lib/owner-lock';
import { DEFAULT_TEXT_MODEL } from '../services/estimator/anthropic';
import { reserve, settle } from '../services/ledger';
import { totalsOf } from './validate-input';

export { DAILY_LIMIT, monthSpentUsd } from '../services/ledger';

const MEAL = 'api::meal-entry.meal-entry';

type Data = Record<string, unknown>;
type Ctx = {
  params: { id?: string };
  request: { method: string; body?: { data?: Data } };
  state: { user?: { documentId?: string } };
};

const modelName = () => process.env.AI_MODEL_TEXT || DEFAULT_TEXT_MODEL;

/** A description the meal-entry schema accepts (1–500 characters), or null. */
const description = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length >= 1 && v.length <= 500 ? v : null;

/** Servings the schema accepts: a finite number above 0 (at most 20), default 1. */
const servings = (v: unknown): number | null => {
  if (v === undefined || v === null) return 1;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 20 ? n : null;
};

/**
 * Writes the result onto the entry. Estimated totals are always the sum of the model's items, never
 * its own totals.
 *
 * A failure (a limit, or the model failed) **never erases what the user entered**:
 * - on a re-estimate (update), only `estimateStatus: 'failed'` and `estimateError` are written; the
 *   stored items, calories, protein and notes stay as they are;
 * - on create, the entry keeps what the client sent: its items with totals recomputed from them,
 *   else its own calories and protein (null when it sent none).
 */
const apply = (data: Data, result: EstimateResult | { status: 'failed'; error: 'daily_limit' | 'budget' }, isCreate: boolean) => {
  if (result.status === 'failed') {
    if (!isCreate) {
      Object.assign(data, { estimateStatus: 'failed', estimateError: result.error });
      return;
    }
    const items = Array.isArray(data.items) ? (data.items as Array<{ calories: number; proteinG: number }>) : [];
    const totals = items.length > 0 ? totalsOf(items) : { calories: data.calories ?? null, proteinG: data.proteinG ?? null };
    Object.assign(data, { estimateStatus: 'failed', estimateError: result.error, items, ...totals, notes: null });
    return;
  }
  Object.assign(data, {
    items: result.items,
    ...totalsOf(result.items),
    estimateStatus: result.status,
    estimateError: null,
    notes: result.notes ?? null,
  });
};

/**
 * Route middleware on meal-entry create and update: estimates a meal when it is created without
 * calories, and again when an update turns `restaurantPortion` on. It runs after authentication and
 * the route permission (so Pending never gets here) and before the controller, outside any database
 * transaction, so the usage ledger is never rolled back with a write that fails later.
 *
 * Limits, checked before any model call: 60 estimates per owner per UTC day, and the month's total
 * cost (all users) under AI_MONTHLY_BUDGET_USD. Every attempt first reserves a ledger row at a
 * conservative cost, which is then corrected to the real usage. A call the API refused before running
 * the model (400, 401, 403, 404) is corrected to zero; any other call that throws keeps the reserved
 * cost, since it may have been billed. Input that the schema would refuse is never sent to the model.
 *
 * A re-estimate runs once per trigger. Updates that could trigger one on the same entry run one at a
 * time (a lock per entry, held until the update has been written), and each reads the stored row
 * inside the lock: a retried or concurrent `restaurantPortion: true` finds it already on and goes to
 * the controller without a model call. (A create is deduplicated by its clientId in the ledger
 * instead.) The lock is per instance, like the ledger's: Strapi Cloud runs one.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  const estimateThenWrite = estimating(strapi);
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    const reEstimates = ctx.request.method !== 'POST' && typeof data === 'object' && data?.restaurantPortion === true && !!ctx.params.id;
    if (!reEstimates) return estimateThenWrite(ctx, next);
    const release = await acquireOwnerLock(`${MEAL}:re-estimate:${ctx.params.id}`);
    try {
      return await estimateThenWrite(ctx, next);
    } finally {
      release();
    }
  };
};

const estimating = (strapi: Core.Strapi) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    const userDocumentId = ctx.state.user?.documentId;
    if (!data || typeof data !== 'object' || typeof userDocumentId !== 'string') return next();

    // A label entry (meal-label.ts) is exact: never estimated
    if (data.estimateExact === true) return next();

    const isCreate = ctx.request.method === 'POST';
    let input: { description: string; servings: number; restaurantPortion: boolean } | null = null;

    if (isCreate) {
      if (data.calories !== null && data.calories !== undefined) {
        data.estimateStatus = 'done';
        return next();
      }
      const text = description(data.description);
      const count = servings(data.servings);
      if (text === null || count === null) return next(); // the schema refuses it
      input = { description: text, servings: count, restaurantPortion: data.restaurantPortion === true };
    } else if (data.restaurantPortion === true && ctx.params.id) {
      const current = (await strapi.db.query(MEAL).findOne({
        where: { documentId: ctx.params.id, owner: { documentId: userDocumentId } },
        select: ['description', 'servings', 'restaurantPortion', 'label'],
      })) as { description: string; servings: number; restaurantPortion: boolean; label: unknown } | null;
      // Not the caller's entry: leave it to the controller, which answers 404. A label entry stays exact.
      if (!current || current.restaurantPortion || current.label) return next();
      const text = description(data.description ?? current.description);
      const count = servings(data.servings ?? current.servings);
      if (text === null || count === null) return next();
      input = { description: text, servings: count, restaurantPortion: true };
    }

    if (!input) return next();
    const estimateInput = input;

    const owner = (await strapi.db
      .query('plugin::end-users.user')
      .findOne({ where: { documentId: userDocumentId }, select: ['id'] })) as { id: number } | null;
    if (!owner) return next();

    const estimator = (strapi.service('api::estimator.estimator') as unknown as { get(): Estimator }).get();
    const model = estimator.model ?? modelName();
    const clientId = isCreate && typeof data.clientId === 'string' ? data.clientId : null;

    // Deduplication, the limits and the reservation run under one per-owner lock (services/ledger),
    // so a retry storm of one clientId reaches the model once
    const reservation = await reserve(strapi, { ownerId: owner.id, clientId, model });

    if (reservation === 'saved') return next();
    if (reservation === 'in_flight') {
      const conflict = createError(409, 'An entry with this clientId already exists');
      conflict.name = 'ConflictError';
      throw conflict;
    }
    if (reservation === 'daily_limit' || reservation === 'budget') {
      apply(data, { status: 'failed', error: reservation }, isCreate);
      return next();
    }

    const result = await estimator.estimate(estimateInput);

    await settle(strapi, reservation, model, result.usage);

    apply(data, result, isCreate);
    return next();
  };
};
