import type { Core } from '@strapi/strapi';

const SAVED = 'api::saved-meal.saved-meal';

type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };
type Query = { select(c: string): { from(t: string): { where(c: string, v: number): unknown } } };

/** The saved-meal table and a subquery for one owner's row ids (the owner link is a join table). */
export const savedMealTable = (strapi: Core.Strapi) => {
  const meta = strapi.db.metadata.get(SAVED);
  const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
  const ownedBy = (ownerId: number) => (q: Query) =>
    q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, ownerId);
  return { tableName: meta.tableName, ownedBy };
};

/**
 * Tombstones expired leftovers (meal-finetune.md §G): `kind` leftover, live, `expiresAt` passed.
 * `deletedAt` is set and `updatedAt` moves, so the next pull carries the tombstone. With an owner,
 * only theirs (the read sweep); without one, everyone's (the daily job). Returns how many.
 */
export async function sweepExpiredLeftovers(strapi: Core.Strapi, ownerId?: number): Promise<number> {
  const { tableName, ownedBy } = savedMealTable(strapi);
  const now = new Date();
  let query = strapi.db.connection(tableName).where('kind', 'leftover').whereNull('deleted_at').where('expires_at', '<=', now);
  if (ownerId !== undefined) query = query.whereIn('id', ownedBy(ownerId) as never);
  return Number(await query.update({ deleted_at: now, updated_at: now }));
}
