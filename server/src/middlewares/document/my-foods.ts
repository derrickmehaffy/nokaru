import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { acquireLocalLock, sharedLockInTransaction } from '../../lib/owner-lock';
import { MAX_MY_FOODS } from '../../shared/schemas';

const FOOD = 'api::my-food.my-food';
const MEAL = 'api::meal-entry.meal-entry';
const SAVED = 'api::saved-meal.saved-meal';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };
type ItemLike = { food?: unknown } & Record<string, unknown>;

const present = (v: unknown) => v !== undefined && v !== null && v !== '';

const ownerIdOf = async (strapi: Core.Strapi, uid: string, context: Context): Promise<number | null> => {
  const data = context.params.data ?? {};
  if (context.action === 'create') {
    const set = (data.owner as { set?: Array<{ documentId?: string }> } | undefined)?.set?.[0]?.documentId;
    if (!set) return null;
    const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: set }, select: ['id'] })) as { id: number } | null;
    return user?.id ?? null;
  }
  if (!context.params.documentId) return null;
  const row = (await strapi.db.query(uid).findOne({ where: { documentId: context.params.documentId }, populate: { owner: { select: ['id'] } }, select: ['id'] })) as {
    owner?: { id: number } | null;
  } | null;
  return row?.owner?.id ?? null;
};

/** Which of `ids` are the owner's own live foods: one owner-scoped query, nothing else read. */
const ownLiveFoods = async (strapi: Core.Strapi, ownerId: number, ids: string[]): Promise<Set<string>> => {
  if (ids.length === 0) return new Set();
  const rows = (await strapi.db.query(FOOD).findMany({ where: { documentId: { $in: ids }, owner: { id: ownerId }, deletedAt: null }, select: ['documentId'] })) as Array<{ documentId: string }>;
  return new Set(rows.map((r) => r.documentId));
};

/**
 * Document Service middleware for "My foods" (my-foods.md §2–§3):
 * - **The cap:** at most MAX_MY_FOODS live foods per owner, on a create or a restore (a tombstoned
 *   one sent `deletedAt: null`): past it, 400 `too_many_foods`, as the saved-meal cap answers. Under
 *   the owner's lock until the transaction ends, so concurrent creates can't pass it.
 * - **A meal or saved-meal item's `food`:** kept only when it names one of the owner's own live
 *   foods. Anything else (another user's, a deleted one, an unknown id) is dropped from the item, the
 *   same way for all three, and the item is stored as sent otherwise. On a meal entry, each own food
 *   a write **adds** (not already on the stored entry) counts one use: `useCount + 1`, `lastUsedAt`
 *   now, `updatedAt` moved so the pull carries it.
 */
export const myFoodsMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    const { uid, action } = context;
    const data = context.params.data;
    if ((action !== 'create' && action !== 'update') || !data) return next();
    if (uid === FOOD) return capFoods(strapi, context, next);
    if ((uid === MEAL || uid === SAVED) && Array.isArray(data.items)) return checkFoodRefs(strapi, context, next);
    return next();
  };

async function capFoods(strapi: Core.Strapi, context: Context, next: () => Promise<unknown>) {
  const data = context.params.data as Record<string, unknown>;
  if (context.action === 'create' ? present(data.deletedAt) : !('deletedAt' in data) || present(data.deletedAt)) return next();
  if (context.action === 'update') {
    const row = (await strapi.db.query(FOOD).findOne({ where: { documentId: context.params.documentId }, select: ['deletedAt'] })) as { deletedAt: string | null } | null;
    if (!row || !present(row.deletedAt)) return next();
  }
  const owner = await ownerIdOf(strapi, FOOD, context);
  if (owner === null) return next();
  const release = await acquireLocalLock(`${FOOD}:${owner}`);
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      // SEC-064: the same key across instances (Postgres), held until this transaction ends
      await sharedLockInTransaction(strapi, trx, `${FOOD}:${owner}`);
      onCommit(release);
      onRollback(release);
      const meta = strapi.db.metadata.get(FOOD);
      const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
      const row = (await strapi.db
        .connection(meta.tableName)
        .transacting(trx)
        .whereNull('deleted_at')
        .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner))
        .count({ live: '*' })
        .first()) as { live: number | string } | undefined;
      if (Number(row?.live ?? 0) >= MAX_MY_FOODS) {
        const message = `At most ${MAX_MY_FOODS} foods`;
        throw new errors.ValidationError(message, { code: 'too_many_foods', issues: [{ path: ['clientId'], message, code: 'custom' }] });
      }
      return next();
    });
  } catch (error) {
    release();
    throw error;
  }
}

async function checkFoodRefs(strapi: Core.Strapi, context: Context, next: () => Promise<unknown>) {
  const items = (context.params.data as Record<string, unknown>).items as ItemLike[];
  const named = [...new Set(items.map((i) => i?.food).filter((f): f is string => typeof f === 'string' && f !== ''))];
  if (named.length === 0) return next();
  const owner = await ownerIdOf(strapi, context.uid, context);
  const own = owner === null ? new Set<string>() : await ownLiveFoods(strapi, owner, named);
  for (const item of items) if (item && 'food' in item && !(typeof item.food === 'string' && own.has(item.food))) delete item.food;
  if (context.uid !== MEAL || own.size === 0 || owner === null) return next();

  // Uses: the own foods this write adds to the entry
  let before = new Set<string>();
  if (context.action === 'update' && context.params.documentId) {
    const row = (await strapi.db.query(MEAL).findOne({ where: { documentId: context.params.documentId }, select: ['items'] })) as { items?: ItemLike[] | null } | null;
    before = new Set((row?.items ?? []).map((i) => i?.food).filter((f): f is string => typeof f === 'string'));
  }
  const added = [...own].filter((id) => !before.has(id));
  if (added.length === 0) return next();
  return strapi.db.transaction(async ({ trx }: { trx: never }) => {
    const result = await next();
    if (!result) return result;
    const meta = strapi.db.metadata.get(FOOD);
    const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
    const now = new Date();
    await strapi.db
      .connection(meta.tableName)
      .transacting(trx)
      .whereIn('document_id', added)
      .whereNull('deleted_at')
      .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner))
      .update({ use_count: strapi.db.connection.raw('COALESCE(use_count, 0) + 1'), last_used_at: now, updated_at: now });
    return result;
  });
}
