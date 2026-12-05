import type { Core } from '@strapi/strapi';

const MEAL = 'api::meal-entry.meal-entry';
const SAVED = 'api::saved-meal.saved-meal';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };

/**
 * Document Service middleware: when a meal entry is **created** with `source: 'saved'`, the saved
 * meal it names gets `useCount + 1` and `lastUsedAt` now (for ranking "My usuals"), and its
 * `updatedAt` moves so the next pull carries it. A **leftover** is used up instead: tombstoned in
 * the same transaction, with no use counted (meal-finetune.md §G).
 *
 * This is the one place the server reads through `savedMeal`, so it checks it: the saved meal must
 * be the **entry's owner's** and live (not tombstoned). Anything else (another user's id, a
 * tombstone, a dangling id) changes nothing, and the entry is stored as sent either way. It is one
 * UPDATE (an atomic increment) in the create's own transaction, after the create: a create that
 * fails (a duplicate clientId's 409, a validation error) counts nothing. Updates and tombstones of
 * meal entries never change the count.
 *
 * **Undo of a logged leftover** (meal-finetune.md §G, QA 2 on #263): the meal that used a leftover up
 * keeps a server-owned link to it (`fromLeftoverId`, private, never client-writable). When that meal
 * is **tombstoned**, the leftover comes back (untombstoned, `updatedAt` moved so the next pull
 * carries it) if it is still the meal owner's, still a leftover and **not expired**, in the same
 * transaction; the link is cleared, so it happens once. It creates nothing, so no cap applies.
 */
export const savedMealUseMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid === MEAL && context.action === 'update') return restoreOnTombstone(strapi, context, next);
    if (context.uid !== MEAL || context.action !== 'create') return next();
    const data = context.params.data;
    const savedMeal = data?.savedMeal;
    const ownerDocumentId = (data?.owner as { set?: Array<{ documentId?: string }> } | undefined)?.set?.[0]?.documentId;
    if (!data || data.source !== 'saved' || typeof savedMeal !== 'string' || savedMeal === '' || !ownerDocumentId) return next();

    return strapi.db.transaction(async ({ trx }: { trx: never }) => {
      const result = (await next()) as { documentId?: string } | null;
      if (!result?.documentId) return result;
      const owner = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: ownerDocumentId }, select: ['id'] })) as {
        id: number;
      } | null;
      if (!owner) return result;
      const meta = strapi.db.metadata.get(SAVED);
      const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
      const now = new Date();
      const own = () =>
        strapi.db
          .connection(meta.tableName)
          .transacting(trx)
          .where('document_id', savedMeal)
          .whereNull('deleted_at')
          .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner.id));
      // A usual counts a use ("My usuals" ranks by it)
      await own()
        .where((q) => q.whereNull('kind').orWhere('kind', 'usual'))
        .update({
          use_count: strapi.db.connection.raw('COALESCE(use_count, 0) + 1'),
          last_used_at: now,
          updated_at: now,
        });
      // A leftover is used up instead: tombstoned, never counted (meal-finetune.md §G), and the meal
      // keeps which one, so deleting the meal brings it back
      const usedUp = Number(await own().where('kind', 'leftover').update({ deleted_at: now, updated_at: now }));
      if (usedUp > 0) {
        await strapi.db.connection(strapi.db.metadata.get(MEAL).tableName).transacting(trx).where('document_id', result.documentId).update({ from_leftover_id: savedMeal });
      }
      return result;
    });
  };

/** A meal entry update that tombstones a live meal which used a leftover up: the leftover comes back. */
async function restoreOnTombstone(strapi: Core.Strapi, context: Context, next: () => Promise<unknown>): Promise<unknown> {
  const { documentId, data } = context.params;
  const tombstones = !!data && data.deletedAt !== undefined && data.deletedAt !== null;
  if (!documentId || !tombstones) return next();
  return strapi.db.transaction(async ({ trx }: { trx: never }) => {
    const before = (await strapi.db.query(MEAL).findOne({ where: { documentId }, select: ['id', 'deletedAt', 'fromLeftoverId'], populate: { owner: { select: ['id'] } } })) as {
      id: number;
      deletedAt: string | null;
      fromLeftoverId: string | null;
      owner?: { id: number } | null;
    } | null;
    const result = await next();
    // Only a live meal becoming a tombstone, with a link and an owner; a second delete finds the link gone
    if (!result || !before || before.deletedAt || !before.fromLeftoverId || !before.owner) return result;
    const meta = strapi.db.metadata.get(SAVED);
    const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
    const now = new Date();
    await strapi.db
      .connection(meta.tableName)
      .transacting(trx)
      .where('document_id', before.fromLeftoverId)
      .where('kind', 'leftover')
      .whereNotNull('deleted_at')
      .where('expires_at', '>', now)
      .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, before.owner!.id))
      .update({ deleted_at: null, updated_at: now });
    await strapi.db.connection(strapi.db.metadata.get(MEAL).tableName).transacting(trx).where('id', before.id).update({ from_leftover_id: null });
    return result;
  });
}
