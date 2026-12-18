import type { Core } from '@strapi/strapi';
import createError from 'http-errors';

import { errors } from '@strapi/utils';

import type { EstimateInput, EstimateResult, Estimator } from '../services/estimator';
import type { MealItem } from '../shared/schemas';
import { APP_ACCESS, withFoodMemory } from '../lib/food-memory';
import { withSharedLock } from '../lib/owner-lock';
import { changedRows, foodKey } from '../shared/food-memory';
import { DEFAULT_TEXT_MODEL } from '../services/estimator/anthropic';
import { awaitInFlight, isRefusal, reserve, settle } from '../services/ledger';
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

/** A meal's stored removed names, as a clean list. */
const removedOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((n): n is string => typeof n === 'string' && n.trim() !== '') : []);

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
export const applyEstimate = (data: Data, result: EstimateResult | { status: 'failed'; error: 'daily_limit' | 'budget' | 'model' }, isCreate: boolean) => {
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
 * instead.) The lock holds across instances on Postgres (lib/owner-lock.ts, SEC-064).
 *
 * A correction (meal-finetune.md §C) is the other trigger: a `PUT` with a non-null `correction`
 * re-estimates from the description, the stored items (fixed rows kept as they are) and the
 * correction, through the same ledger and limits. It is stored either way. One identical to the
 * stored correction is stored with no model call while the last estimate didn't fail, so a retried
 * `PUT` costs nothing and "Retry" after a failure does run. A label-exact entry (`estimateExact`)
 * refuses both triggers (400 `label_exact`). The correction text is never logged or put in an error.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  const estimateThenWrite = estimating(strapi);
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    const reEstimates =
      ctx.request.method !== 'POST' && typeof data === 'object' && !!ctx.params.id && (data?.restaurantPortion === true || typeof data?.correction === 'string');
    if (!reEstimates) return estimateThenWrite(ctx, next);
    // Only the caller's own meal takes a lock: another id goes on unlocked to its 404, so no one can
    // hold a lock on someone else's meal (security review, SEC-064)
    const user = ctx.state.user?.documentId;
    const own = typeof user === 'string' && (await strapi.db.query(MEAL).count({ where: { documentId: ctx.params.id, owner: { documentId: user } } })) > 0;
    if (!own) return estimateThenWrite(ctx, next);
    // Once per meal at a time, on every instance (SEC-064): the model call and the write it leads to
    return withSharedLock(strapi, `${MEAL}:re-estimate:${ctx.params.id}`, () => estimateThenWrite(ctx, next), 'model');
  };
};

/**
 * food-memory.md §4: after a "Fix this" re-estimate, `corrected` on the rows whose numbers it changed,
 * and kept on rows marked before that it left as they were. Never on a fixed row.
 */
export const markCorrected = (before: MealItem[], after: MealItem[]): MealItem[] => {
  const changed = changedRows(before, after);
  const wasMarked = new Map(before.filter((i) => i.corrected === true).map((i) => [foodKey(i.name), i] as const));
  return after.map((item, i) => {
    const { corrected: _c, memory: _m, ...rest } = item as MealItem & { corrected?: unknown; memory?: unknown };
    if (rest.fixed) return rest as MealItem;
    const kept = wasMarked.get(foodKey(item.name));
    const same = !!kept && kept.calories === item.calories && kept.proteinG === item.proteinG;
    return changed.has(i) || same ? ({ ...rest, corrected: true } as MealItem) : (rest as MealItem);
  });
};

const estimating = (strapi: Core.Strapi) => {
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const data = ctx.request.body?.data;
    const userDocumentId = ctx.state.user?.documentId;
    if (!data || typeof data !== 'object' || typeof userDocumentId !== 'string') return next();

    const isCreate = ctx.request.method === 'POST';
    // A label entry (meal-label.ts) is exact: never estimated. (An update is checked below, where a
    // trigger on a label entry is refused instead.)
    if (isCreate && data.estimateExact === true) return next();
    let input: EstimateInput | null = null;
    // food-memory.md §4: the stored items before a "Fix this" re-estimate, to mark what it changed
    let correctedFrom: MealItem[] | null = null;
    // A hand-edited label entry that is re-estimated becomes an AI estimate (its label stays stored)
    let fromLabel = false;

    if (isCreate) {
      if (data.calories !== null && data.calories !== undefined) {
        data.estimateStatus = 'done';
        return next();
      }
      const text = description(data.description);
      const count = servings(data.servings);
      if (text === null || count === null) return next(); // the schema refuses it
      input = { description: text, servings: count, restaurantPortion: data.restaurantPortion === true };
    } else if (ctx.params.id && (data.restaurantPortion === true || typeof data.correction === 'string')) {
      const current = (await strapi.db.query(MEAL).findOne({
        where: { documentId: ctx.params.id, owner: { documentId: userDocumentId } },
        select: ['description', 'servings', 'restaurantPortion', 'estimateExact', 'source', 'items', 'correction', 'estimateStatus', 'removedItems'],
      })) as {
        description: string;
        servings: number;
        restaurantPortion: boolean;
        estimateExact: boolean | null;
        source: string | null;
        items: MealItem[] | null;
        correction: string | null;
        estimateStatus: string | null;
        removedItems: unknown;
      } | null;
      // Not the caller's entry: leave it to the controller, which answers 404
      if (!current) return next();
      // A label-exact entry refuses both triggers (meal-finetune.md §C). Exactness, not the stored
      // label, decides: a hand edit already made it non-exact. This PUT's own label change counts
      // (meal-label.ts set `estimateExact` on the data: true for a new label, false for `label: null`).
      if ('estimateExact' in data ? data.estimateExact === true : current.estimateExact === true) {
        throw new errors.ValidationError('Invalid input', {
          code: 'label_exact',
          issues: [{ path: [typeof data.correction === 'string' ? 'correction' : 'restaurantPortion'], message: 'A label-exact entry: edit or clear the label first', code: 'custom' }],
        });
      }
      const sent = typeof data.correction === 'string' ? data.correction : undefined;
      const turnsOn = data.restaurantPortion === true && !current.restaurantPortion;
      // A resend of the stored correction re-estimates only after a failure ("Retry")
      const corrects = sent !== undefined && (sent !== current.correction || current.estimateStatus === 'failed');
      if (!turnsOn && !corrects) return next();
      const text = description(data.description ?? current.description);
      const count = servings(data.servings ?? current.servings);
      if (text === null || count === null) return next();
      fromLabel = current.source === 'label';
      const correction = sent ?? current.correction ?? undefined;
      const items = Array.isArray(current.items) ? current.items : [];
      if (corrects) correctedFrom = items;
      input = {
        description: text,
        servings: count,
        restaurantPortion: data.restaurantPortion === true || (data.restaurantPortion === undefined && current.restaurantPortion === true),
        ...(correction ? { correction } : {}),
        // With a correction the model sees every item; otherwise only the fixed rows it must keep
        ...(correction ? { items } : items.some((i) => i.fixed) ? { items: items.filter((i) => i.fixed) } : {}),
        // Foods the user removed: never brought back (meal-finetune.md §C addendum)
        ...(removedOf(current.removedItems).length > 0 ? { removed: removedOf(current.removedItems) } : {}),
      };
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
      // The same clientId is being (or was) estimated: wait for that request's row. A 409 only
      // when it exists; otherwise saved unestimated, billed once
      if ((await awaitInFlight(strapi, MEAL, clientId as string)) === 'saved') {
        const conflict = createError(409, 'An entry with this clientId already exists');
        conflict.name = 'ConflictError';
        throw conflict;
      }
      applyEstimate(data, { status: 'failed', error: 'model' }, isCreate);
      return next();
    }
    if (isRefusal(reservation)) {
      // Any other refusal is a spent allowance. A user's own monthly cap, and any refusal added
      // later, is stored as `budget`: 1.2.x parses estimateError strictly (S1)
      applyEstimate(data, { status: 'failed', error: reservation === 'daily_limit' ? 'daily_limit' : 'budget' }, isCreate);
      return next();
    }

    const result = await estimator.estimate(estimateInput);

    await settle(strapi, reservation, model, result.usage);

    applyEstimate(data, result, isCreate);
    if (result.status !== 'failed' && Array.isArray(data.items)) {
      if (isCreate) {
        // food-memory.md §1, §5: a new meal's model-made rows take the user's own numbers
        const remembered = await withFoodMemory(strapi, owner.id, data.items as MealItem[], APP_ACCESS);
        data.items = remembered.items;
        Object.assign(data, totalsOf(remembered.items as Array<{ calories: number; proteinG: number }>));
      } else if (correctedFrom) {
        data.items = markCorrected(correctedFrom, data.items as MealItem[]);
      }
    }
    // meal-finetune.md §C: the re-estimated numbers are the model's now; `estimateExact` stays false
    if (fromLabel && result.status !== 'failed') data.source = 'ai';
    // A re-estimate's numbers are the text model's: no photo factor on them (camera contract S2)
    if (!isCreate && result.status !== 'failed') data.estimateAdjustment = null;
    return next();
  };
};
