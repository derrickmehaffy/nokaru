import { createHash } from 'node:crypto';

import type { Core } from '@strapi/strapi';
import createError from 'http-errors';

import { withSharedLock } from '../lib/owner-lock';
import { MAX_USER_RECIPES } from '../shared/schemas';
import { isRefusal, reserve, settle } from '../services/ledger';
import { type EstimateResult, type Estimator } from '../services/estimator';
import { DEFAULT_TEXT_MODEL } from '../services/estimator/anthropic';
import { totalsOf } from './validate-input';

const RECIPE = 'api::user-recipe.user-recipe';

type Data = Record<string, unknown>;
type Ctx = {
  params: { id?: string };
  request: { method: string; body?: { data?: Data } };
  state: { user?: { documentId?: string } };
};
type Ingredient = { qty?: string; name?: string };

const modelName = () => process.env.AI_MODEL_TEXT || DEFAULT_TEXT_MODEL;

/**
 * What the estimator reads of a recipe (user-recipes.md §3): the title and the ingredients as
 * "qty name" lines, the whole recipe as one serving. The steps are left out. The text estimator
 * escapes and fences it like a meal description (SEC-007): it's data, never instructions.
 */
export const recipeText = (title: unknown, ingredients: unknown, servings: number): string => {
  const lines = (Array.isArray(ingredients) ? (ingredients as Ingredient[]) : []).map((i) => `- ${[i.qty, i.name].filter((p) => typeof p === 'string' && p.trim()).join(' ')}`);
  return `The whole recipe for "${String(title ?? '')}" (it makes ${servings} servings). Ingredients:\n${lines.join('\n')}`;
};

/** The inputs an estimate depends on: the same key twice means the same estimate (a retry). */
export const estimateKeyOf = (title: unknown, ingredients: unknown, servings: number): string =>
  createHash('sha256').update(JSON.stringify([title, ingredients, servings])).digest('hex');

/** Whole-recipe totals per serving, rounded as stored (kcal whole and 1–5,000, protein to 0.1 g and ≤ 500). */
export const roundPerServing = (calories: number | null, proteinG: number | null, servings: number) => ({
  caloriesPerServing: calories === null ? null : Math.min(5_000, Math.max(1, Math.round(calories / servings))),
  proteinPerServing: proteinG === null ? null : Math.min(500, Math.round((proteinG / servings) * 10) / 10),
});

/** The result per serving, rounded as stored. */
export const perServing = (result: EstimateResult, servings: number) => {
  const { calories, proteinG } = totalsOf(result.items);
  return roundPerServing(calories, proteinG, servings);
};

/**
 * Route middleware on user-recipe create and update, after validate-input (user-recipes.md §3):
 * - **create** without `caloriesPerServing`: estimated inline; on any failure (the model, the
 *   daily limit, the budget) the recipe is still saved with null values and `estimate.status:
 *   failed`. A create whose `clientId` is already saved skips it, so a retry is never billed twice,
 *   and so does one at the 200 cap (the cap answers its 400). A create whose `clientId` already has
 *   an estimate (still running, or one whose save failed) is saved without one: never a 409 for a
 *   recipe that doesn't exist (QA on #382).
 * - **update** that changes `servings` without values of the user's own: both per-serving values
 *   are rescaled by old ÷ new, so the recipe's total stays (QA on #382).
 * - **update** with `reestimate: true` (write-only, removed here) and no values of the user's own:
 *   the caller's own recipe only, then under its lock. The same inputs as the last good estimate
 *   reuse it (a retried PUT is billed once); over a limit it's 429 `daily_limit` or `budget`; a
 *   failed re-estimate keeps the stored values.
 * Values the user sends are theirs: no estimate runs. `estimate` and `estimateKey` are the server's.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  const estimator = () => (strapi.service('api::estimator.estimator') as unknown as { get(): Estimator }).get();
  const ownerId = async (documentId: string) =>
    ((await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number } | null)?.id ?? null;

  /** One estimate under the shared ledger: a refusal, or the model's result. */
  const run = async (owner: number, clientId: string | null, text: string) => {
    const est = estimator();
    const model = est.model ?? modelName();
    const reservation = await reserve(strapi, { ownerId: owner, clientId, model });
    if (reservation === 'saved' || reservation === 'in_flight') return 'in_flight' as const;
    if (isRefusal(reservation)) return reservation === 'daily_limit' ? ('daily_limit' as const) : ('budget' as const);
    const result = await est.estimate({ description: text, servings: 1, restaurantPortion: false });
    await settle(strapi, reservation, model, result.usage);
    return result;
  };

  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    const user = ctx.state.user?.documentId;
    if (!data || typeof user !== 'string') return next();
    const now = new Date().toISOString();

    if (ctx.request.method === 'POST') {
      if (data.caloriesPerServing != null || typeof data.clientId !== 'string') return next();
      // A retry of a saved create: no second estimate, the controller answers its 409
      if (await strapi.db.query(RECIPE).findOne({ where: { clientId: data.clientId }, select: ['id'] })) return next();
      // At the cap: no estimate for a create the cap middleware refuses (a hint; the cap is exact)
      if ((await strapi.db.query(RECIPE).count({ where: { owner: { documentId: user }, deletedAt: null } })) >= MAX_USER_RECIPES) return next();
      const owner = await ownerId(user);
      if (owner === null) return next();
      const servings = Number(data.servings) || 1;
      const result = await run(owner, data.clientId, recipeText(data.title, data.ingredients, servings));
      // `in_flight` (an estimate for this clientId in the last 2 minutes, with no recipe saved) is
      // saved unestimated like any refusal: a 409 would tell the app it was synced
      if (typeof result === 'string' || result.status === 'failed') {
        Object.assign(data, { caloriesPerServing: null, proteinPerServing: null, estimate: { status: 'failed', at: now } });
      } else {
        Object.assign(data, perServing(result, servings), { estimate: { status: result.status, at: now }, estimateKey: estimateKeyOf(data.title, data.ingredients, servings) });
      }
      return next();
    }

    const reestimate = data.reestimate === true;
    delete data.reestimate;
    const id = ctx.params.id;
    if (!id) return next();
    const sentKcal = 'caloriesPerServing' in data;
    const sentProtein = 'proteinPerServing' in data;
    if ('servings' in data && !(sentKcal && sentProtein)) {
      // The values are per serving: a new count rescales the ones the user didn't send, so the
      // recipe's total stays (QA on #382: one sent value leaves the other to rescale). They're
      // written with the new servings, so concurrent edits keep a consistent row
      const row = (await strapi.db.query(RECIPE).findOne({
        where: { documentId: id, owner: { documentId: user } },
        select: ['servings', 'caloriesPerServing', 'proteinPerServing'],
      })) as { servings: number | string; caloriesPerServing: number | null; proteinPerServing: number | string | null } | null;
      const before = Number(row?.servings);
      const after = Number(data.servings);
      if (row && before > 0 && after > 0 && before !== after) {
        const total = (v: number | string | null) => (v === null ? null : Number(v) * before);
        const scaled = roundPerServing(total(row.caloriesPerServing), total(row.proteinPerServing), after);
        if (!sentKcal) data.caloriesPerServing = scaled.caloriesPerServing;
        if (!sentProtein) data.proteinPerServing = scaled.proteinPerServing;
      }
    }
    // Values the user sends are theirs, and an edit of them never re-estimates
    if (sentKcal || sentProtein) return next();
    if (!reestimate) return next();
    // The caller's own recipe before any lock: another id goes on to its 404 (security on #368)
    const mine = await strapi.db.query(RECIPE).count({ where: { documentId: id, owner: { documentId: user } } });
    if (!mine) return next();
    const owner = await ownerId(user);
    if (owner === null) return next();

    return withSharedLock(
      strapi,
      `${RECIPE}:re-estimate:${id}`,
      async () => {
        const row = (await strapi.db.query(RECIPE).findOne({
          where: { documentId: id },
          select: ['title', 'ingredients', 'servings', 'estimate', 'estimateKey'],
        })) as { title: string; ingredients: unknown; servings: number | string; estimate: { status?: string } | null; estimateKey: string | null };
        const title = 'title' in data ? data.title : row.title;
        const ingredients = 'ingredients' in data ? data.ingredients : row.ingredients;
        const servings = Number('servings' in data ? data.servings : row.servings) || 1;
        const key = estimateKeyOf(title, ingredients, servings);
        // A retried "Estimate again" (or one with nothing changed) after a good estimate: no new call
        if (row.estimateKey === key && row.estimate?.status !== 'failed') return next();
        const result = await run(owner, null, recipeText(title, ingredients, servings));
        if (result === 'daily_limit' || result === 'budget') {
          throw Object.assign(createError(429, result === 'daily_limit' ? '60 estimates today: try again tomorrow' : "This month's AI budget is spent"), {
            name: 'TooManyRequestsError',
            details: { code: result },
          });
        }
        if (result === 'in_flight' || result.status === 'failed') {
          // The stored values stay; only the outcome is recorded
          data.estimate = { status: 'failed', at: now };
          return next();
        }
        Object.assign(data, perServing(result, servings), { estimate: { status: result.status, at: now }, estimateKey: key });
        return next();
      },
      'model'
    );
  };
};
