import type { Core } from '@strapi/strapi';

import type { EstimateResult, Estimator } from '../services/estimator';
import { MAX_TOKENS } from '../services/estimator';
import createError from 'http-errors';

import { DEFAULT_TEXT_MODEL, hasFallbacks } from '../services/estimator/anthropic';
import { callCostUsd, costUsd, dearestCostUsd } from '../services/estimator/prices';
import { totalsOf } from './validate-input';

const MEAL = 'api::meal-entry.meal-entry';
const USAGE = 'api::ai-usage.ai-usage';
export const DAILY_LIMIT = 60;

/** How long a reservation for a clientId counts as an estimate still in progress. */
const IN_FLIGHT_MS = 2 * 60_000;

/** What a reservation is charged until the real usage is known: a long prompt and a full answer. */
const RESERVED_INPUT_TOKENS = 4_000;

type Data = Record<string, unknown>;
type Ctx = {
  params: { id?: string };
  request: { method: string; body?: { data?: Data } };
  state: { user?: { documentId?: string } };
};

const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
const utcMonth = (d = new Date()) => d.toISOString().slice(0, 7);
const budgetUsd = () => {
  const n = Number(process.env.AI_MONTHLY_BUDGET_USD ?? 20);
  return Number.isFinite(n) && n >= 0 ? n : 20;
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
 * its own totals. When no estimate is made (a limit, or the model failed), the entry keeps the
 * client's own items, if any, with totals recomputed from them: never items with null totals.
 */
const apply = (data: Data, result: EstimateResult | { status: 'failed'; error: 'daily_limit' | 'budget' }) => {
  if (result.status === 'failed') {
    const items = Array.isArray(data.items) ? (data.items as Array<{ calories: number; proteinG: number }>) : [];
    const totals = items.length > 0 ? totalsOf(items) : { calories: null, proteinG: null };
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
 * This calendar month's (UTC) spend over all users: one SUM on the indexed `month` column. A row
 * without `month` (none are written, but a hand-made one could exist) counts too: the budget
 * fails closed.
 */
export const monthSpentUsd = async (strapi: Core.Strapi): Promise<number> => {
  const { tableName } = strapi.db.metadata.get(USAGE);
  const row = (await strapi.db.connection(tableName).where((q) => q.where('month', utcMonth()).orWhereNull('month')).sum({ total: 'cost_usd' }).first()) as
    | { total: number | string | null }
    | undefined;
  return Number(row?.total ?? 0);
};

/** One estimate at a time per owner on this instance, so the limit checks and the reservation can't interleave. */
const locks = new Map<number, Promise<unknown>>();
const exclusive = async <T>(key: number, run: () => Promise<T>): Promise<T> => {
  const previous = locks.get(key) ?? Promise.resolve();
  const next = previous.then(run, run);
  const settled = next.catch(() => undefined);
  locks.set(key, settled);
  try {
    return await next;
  } finally {
    if (locks.get(key) === settled) locks.delete(key);
  }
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
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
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

    const usage = strapi.db.query(USAGE);
    const estimator = (strapi.service('api::estimator.estimator') as unknown as { get(): Estimator }).get();
    const model = estimator.model ?? modelName();
    const clientId = isCreate && typeof data.clientId === 'string' ? data.clientId : null;

    // Deduplication, the limits and the reservation run under one per-owner lock, so a retry storm
    // of one clientId reaches the model once
    const reservation = await exclusive(owner.id, async () => {
      if (clientId) {
        // Already saved (by anyone: clientId is unique): the create answers 409, unbilled
        const saved = await strapi.db.query(MEAL).findOne({ where: { clientId }, select: ['id'] });
        if (saved) return 'saved' as const;
        // This owner's estimate for it is still running: answer 409 now
        const running = await usage.findOne({
          where: { clientId, owner: { id: owner.id }, createdAt: { $gte: new Date(Date.now() - IN_FLIGHT_MS).toISOString() } },
          select: ['id'],
        });
        if (running) return 'in_flight' as const;
      }

      const today = await usage.count({ where: { owner: { id: owner.id }, localDate: utcDay() } });
      if (today >= DAILY_LIMIT) return 'daily_limit' as const;

      if ((await monthSpentUsd(strapi)) >= budgetUsd()) return 'budget' as const;

      return (await usage.create({
        data: {
          owner: owner.id,
          clientId,
          month: utcMonth(),
          localDate: utcDay(),
          inputTokens: 0,
          outputTokens: 0,
          // Worst case: a full answer, plus, where a fallback can run, a full rescue at the dearest price
          costUsd:
            costUsd(model, RESERVED_INPUT_TOKENS, MAX_TOKENS) +
            (hasFallbacks(model) ? dearestCostUsd(RESERVED_INPUT_TOKENS, MAX_TOKENS) : 0),
          model,
        },
      })) as { id: number };
    });

    if (reservation === 'saved') return next();
    if (reservation === 'in_flight') {
      const conflict = createError(409, 'An entry with this clientId already exists');
      conflict.name = 'ConflictError';
      throw conflict;
    }
    if (reservation === 'daily_limit' || reservation === 'budget') {
      apply(data, { status: 'failed', error: reservation });
      return next();
    }

    const result = await estimator.estimate(estimateInput);

    // With no usage the call threw and may have been billed: keep the reserved cost. A refusal before
    // the model ran (400, 401, 403, 404) reports zero usage, which releases the reservation.
    if (result.usage) {
      await usage.update({
        where: { id: reservation.id },
        data: {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          costUsd: callCostUsd(model, result.usage),
          model: result.usage.fallback && result.usage.servedBy ? result.usage.servedBy : model,
        },
      });
    }

    apply(data, result);
    return next();
  };
};
