import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { acquireLocalLock, sharedLockInTransaction } from '../../lib/owner-lock';
import { MAX_GYMS } from '../../shared/schemas';

const GYM = 'api::gym.gym';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };

/**
 * Document Service middleware: an owner has at most one default gym.
 * - A create or update with `isDefault: true` clears `isDefault` on the owner's other live gyms in
 *   the same transaction, under a per-owner lock, so two concurrent writes can't both stay default.
 *   It is one UPDATE, and it moves their `updatedAt`, so the next pull carries the change.
 * - A tombstone (`deletedAt` set) clears the row's own `isDefault`: a deleted gym is never default.
 * - A create checks the owner's live-gym cap ({@link MAX_GYMS}) under the same lock and in the same
 *   transaction, so concurrent creates can't count past it (400 `too_many_gyms`).
 */
export const gymDefaultMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== GYM || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data;
    if (!data) return next();
    if (data.deletedAt !== undefined && data.deletedAt !== null) data.isDefault = false;
    const isCreate = context.action === 'create';
    // Updates need the lock only to change the default; every create needs it for the cap
    if (!isCreate && data.isDefault !== true) return next();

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
    // One gym write per owner at a time, held until the transaction ends (lib/owner-lock.ts)
    const release = await acquireLocalLock(`${GYM}:${owner}`);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        // SEC-064: the same key across instances (Postgres), held until this transaction ends
        await sharedLockInTransaction(strapi, trx, `${GYM}:${owner}`);
        // Held until the (outer) transaction ends, whichever way
        onCommit(release);
        onRollback(release);
        const meta = strapi.db.metadata.get(GYM);
        const { joinTable: ownerLink } = meta.attributes.owner as unknown as {
          joinTable: { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };
        };
        const ownedIds = (q: { select(c: string): { from(t: string): { where(c: string, v: number): unknown } } }) =>
          q.select(ownerLink.joinColumn.name).from(ownerLink.name).where(ownerLink.inverseJoinColumn.name, owner);
        if (isCreate) {
          const row = (await strapi.db
            .connection(meta.tableName)
            .transacting(trx)
            .whereIn('id', ownedIds as never)
            .whereNull('deleted_at')
            .count({ live: '*' })
            .first()) as { live: number | string } | undefined;
          if (Number(row?.live ?? 0) >= MAX_GYMS) {
            throw new errors.ValidationError(`At most ${MAX_GYMS} gyms`, {
              code: 'too_many_gyms',
              issues: [{ path: ['clientId'], message: `At most ${MAX_GYMS} gyms`, code: 'custom' }],
            });
          }
        }
        const result = (await next()) as { documentId?: string } | null;
        if (result?.documentId && data.isDefault === true) {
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
      });
    } catch (error) {
      release();
      throw error;
    }
  };
