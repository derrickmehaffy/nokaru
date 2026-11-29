import type { Core } from '@strapi/strapi';

import type { EstimateResult } from '../../services/estimator';
import { costUsd } from '../../services/estimator/prices';
import { requestUser } from './owner';

const MEAL = 'api::meal-entry.meal-entry';
const USAGE = 'api::ai-usage.ai-usage';
export const DAILY_LIMIT = 60;

type Data = Record<string, unknown>;
type Context = { uid: string; action: string; params: { data?: Data; documentId?: string } };

const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const budgetUsd = () => {
  const n = Number(process.env.AI_MONTHLY_BUDGET_USD ?? 20);
  return Number.isFinite(n) && n >= 0 ? n : 20;
};

const hasText = (v: unknown) => typeof v === 'string' && v.trim() !== '';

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

/**
 * Document Service middleware on meal-entry: estimates a meal inside its create when calories are
 * missing, and again when an update turns `restaurantPortion` on. Limits, checked before any model
 * call: 60 estimates per owner per UTC day, and the month's total cost (all users) under
 * AI_MONTHLY_BUDGET_USD. Each model call is written to the ai-usage ledger, a refusal included.
 *
 * Only Members reach it (Pending has no create permission, so the controller refuses first), and
 * only within a request: writes from the admin or seeds are never estimated.
 */
export const mealEstimateMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== MEAL || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data;
    const user = requestUser(strapi);
    if (!data || !user) return next();

    let estimateInput: { description: string; servings: number; restaurantPortion: boolean } | null = null;

    if (context.action === 'create') {
      if ((data.calories === null || data.calories === undefined) && hasText(data.description)) {
        // A retried create (same clientId) is a 409 later on: don't pay for an estimate first
        if (typeof data.clientId === 'string') {
          const exists = await strapi.db.query(MEAL).findOne({ where: { clientId: data.clientId }, select: ['id'] });
          if (exists) return next();
        }
        estimateInput = {
          description: String(data.description),
          servings: Number(data.servings ?? 1) || 1,
          restaurantPortion: data.restaurantPortion === true,
        };
      } else {
        data.estimateStatus = 'done';
      }
    } else if (data.restaurantPortion === true && context.params.documentId) {
      const current = (await strapi.db.query(MEAL).findOne({
        where: { documentId: context.params.documentId },
        select: ['description', 'servings', 'restaurantPortion'],
      })) as { description: string; servings: number; restaurantPortion: boolean } | null;
      if (current && !current.restaurantPortion) {
        estimateInput = {
          description: String(hasText(data.description) ? data.description : current.description),
          servings: Number(data.servings ?? current.servings ?? 1) || 1,
          restaurantPortion: true,
        };
      }
    }

    if (!estimateInput) return next();

    const owner = await strapi.db.query('plugin::end-users.user').findOne({
      where: { documentId: user.documentId },
      select: ['id'],
    });
    const usage = strapi.db.query(USAGE);

    const today = await usage.count({ where: { owner: { id: owner.id }, localDate: utcDay() } });
    if (today >= DAILY_LIMIT) {
      apply(data, { status: 'failed', error: 'daily_limit' });
      return next();
    }

    const month = (await usage.findMany({
      where: { createdAt: { $gte: monthStart().toISOString() } },
      select: ['costUsd'],
    })) as Array<{ costUsd: number | string }>;
    const spent = month.reduce((sum, r) => sum + Number(r.costUsd), 0);
    if (spent >= budgetUsd()) {
      apply(data, { status: 'failed', error: 'budget' });
      return next();
    }

    const estimator = strapi.service('api::estimator.estimator') as unknown as { get(): import('../../services/estimator').Estimator };
    const model = process.env.AI_MODEL_TEXT || 'claude-haiku-5-5';
    const result = await estimator.get().estimate(estimateInput);

    if (result.usage) {
      await usage.create({
        data: {
          owner: owner.id,
          localDate: utcDay(),
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          costUsd: costUsd(model, result.usage.inputTokens, result.usage.outputTokens),
          model,
        },
      });
    }

    apply(data, result);
    return next();
  };
