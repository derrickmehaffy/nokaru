import type { Core } from '@strapi/strapi';

const GYM = 'api::gym.gym';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };

/** One default-gym write per owner at a time on this instance (Strapi Cloud runs one). */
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
 * Document Service middleware: an owner has at most one default gym.
 * - A create or update with `isDefault: true` clears `isDefault` on the owner's other live gyms in
 *   the same transaction, under a per-owner lock, so two concurrent writes can't both stay default.
 *   It is one UPDATE, and it moves their `updatedAt`, so the next pull carries the change.
 * - A tombstone (`deletedAt` set) clears the row's own `isDefault`: a deleted gym is never default.
 */
export const gymDefaultMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== GYM || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data;
    if (!data) return next();
    if (data.deletedAt !== undefined && data.deletedAt !== null) data.isDefault = false;
    if (data.isDefault !== true) return next();

    // The owner: the row's, on update; the caller's (set by document/owner.ts), on create
    let ownerId: number | null;
    if (context.action === 'update' && context.params.documentId) {
      const row = (await strapi.db.query(GYM).findOne({
        where: { documentId: context.params.documentId },
        select: ['id'],
        populate: { owner: { select: ['id'] } },
      })) as { owner?: { id: number } | null } | null;
      ownerId = row?.owner?.id ?? null;
    } else {
      const set = (data.owner as { set?: Array<{ documentId?: string }> } | undefined)?.set?.[0]?.documentId;
      const user = set
        ? ((await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: set }, select: ['id'] })) as { id: number } | null)
        : null;
      ownerId = user?.id ?? null;
    }
    if (ownerId === null) return next();

    const owner = ownerId;
    return exclusive(owner, () =>
      strapi.db.transaction(async ({ trx }: { trx: never }) => {
        const result = (await next()) as { documentId?: string } | null;
        if (result?.documentId) {
          const meta = strapi.db.metadata.get(GYM);
          const { joinTable } = meta.attributes.owner as unknown as {
            joinTable: { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };
          };
          // One UPDATE: the owner's other live default gyms (the owner link is a join table)
          await strapi.db
            .connection(meta.tableName)
            .transacting(trx)
            .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner))
            .whereNot('document_id', result.documentId)
            .whereNull('deleted_at')
            .where('is_default', true)
            .update({ is_default: false, updated_at: new Date() });
        }
        return result;
      }),
    );
  };
