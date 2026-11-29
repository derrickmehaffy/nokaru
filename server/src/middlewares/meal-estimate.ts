import type { Core } from '@strapi/strapi';

import type { EstimateResult, Estimator } from '../services/estimator';
import { MAX_TOKENS } from '../services/estimator';
import { costUsd } from '../services/estimator/prices';

const MEAL = 'api::meal-entry.meal-entry';
const USAGE = 'api::ai-usage.ai-usage';
export const DAILY_LIMIT = 60;

/** What a reservation is charged until the real usage is known: a long prompt and a full answer. */
const RESERVED_INPUT_TOKENS = 4_000;

type Data = Record<string, unknown>;
type Ctx = {
  params: { id?: string };
  request: { method: string; body?: { data?: Data } };
  state: { user?: { documentId?: string } };
};

const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const budgetUsd = () => {
  const n = Number(process.env.AI_MONTHLY_BUDGET_USD ?? 20);
  return Number.isFinite(n) && n >= 0 ? n : 20;
};
const modelName = () => process.env.AI_MODEL_TEXT || 'claude-haiku-5-5';

/** A description the meal-entry schema accepts (1–500 characters), or null. */
const description = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length >= 1 && v.length <= 500 ? v : null;

/** Servings the schema accepts: a finite number above 0 (at most 20), default 1. */
const servings = (v: unknown): number | null => {
  if (v === undefined || v === null) return 1;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 20 ? n : null;
};

/** Writes the result onto the entry: totals are always the sum of the items, never the model's. */
const apply = (data: Data, result: EstimateResult | { status: 'failed'; error: 'daily_limit' | 'budget' }) => {
  if (result.status === 'failed') {
    Object.assign(data, { estimateStatus: 'failed', estimateError: result.error, calories: null, proteinG: null });
    if ('items' in result) Object.assign(data, { items: [], notes: null });
    return;
  }
  const calories = result.items.reduce((sum, i) => sum + i.calories, 0);
  const proteinG = Math.round(result.items.reduce((sum, i) => sum + i.proteinG, 0) * 10) / 10;
  Object.assign(data, {
    items: result.items,
    calories,
    proteinG,
    estimateStatus: result.status,
    estimateError: null,
    notes: result.notes ?? null,
  });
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
 * conservative cost, which is then corrected to the real usage; a call that throws keeps the
 * reserved cost. Input that the schema would refuse is never sent to the model.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    const userDocumentId = ctx.state.user?.documentId;
    if (!data || typeof data !== 'object' || typeof userDocumentId !== 'string') return next();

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
      // A retried create (same clientId) is a 409 later on: don't pay for an estimate first
      if (typeof data.clientId === 'string') {
        const exists = await strapi.db.query(MEAL).findOne({ where: { clientId: data.clientId }, select: ['id'] });
        if (exists) return next();
      }
      input = { description: text, servings: count, restaurantPortion: data.restaurantPortion === true };
    } else if (data.restaurantPortion === true && ctx.params.id) {
      const current = (await strapi.db.query(MEAL).findOne({
        where: { documentId: ctx.params.id, owner: { documentId: userDocumentId } },
        select: ['description', 'servings', 'restaurantPortion'],
      })) as { description: string; servings: number; restaurantPortion: boolean } | null;
      // Not the caller's entry: leave it to the controller, which answers 404
      if (!current || current.restaurantPortion) return next();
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
    const model = modelName();

    const reservation = await exclusive(owner.id, async () => {
      const today = await usage.count({ where: { owner: { id: owner.id }, localDate: utcDay() } });
      if (today >= DAILY_LIMIT) return 'daily_limit' as const;

      const month = (await usage.findMany({
        where: { createdAt: { $gte: monthStart().toISOString() } },
        select: ['costUsd'],
      })) as Array<{ costUsd: number | string }>;
      const spent = month.reduce((sum, r) => sum + Number(r.costUsd), 0);
      if (spent >= budgetUsd()) return 'budget' as const;

      return (await usage.create({
        data: {
          owner: owner.id,
          localDate: utcDay(),
          inputTokens: 0,
          outputTokens: 0,
          costUsd: costUsd(model, RESERVED_INPUT_TOKENS, MAX_TOKENS),
          model,
        },
      })) as { id: number };
    });

    if (reservation === 'daily_limit' || reservation === 'budget') {
      apply(data, { status: 'failed', error: reservation });
      return next();
    }

    const estimator = (strapi.service('api::estimator.estimator') as unknown as { get(): Estimator }).get();
    const result = await estimator.estimate(estimateInput);

    // With no usage the call never reached the model (or threw): keep the reserved cost
    if (result.usage) {
      await usage.update({
        where: { id: reservation.id },
        data: {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          costUsd: costUsd(model, result.usage.inputTokens, result.usage.outputTokens),
        },
      });
    }

    apply(data, result);
    return next();
  };
};
