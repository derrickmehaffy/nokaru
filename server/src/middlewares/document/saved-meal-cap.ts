import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { acquireOwnerLock } from '../../lib/owner-lock';
import { MAX_SAVED_MEALS } from '../../shared/schemas';

const SAVED = 'api::saved-meal.saved-meal';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };

const present = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * Document Service middleware: at most {@link MAX_SAVED_MEALS} live saved meals per owner. A create,
 * or an update that brings a tombstoned one back (`deletedAt: null`), past the cap is 400
 * `too_many_saved_meals`; a tombstoned saved meal doesn't count. The count runs under a per-owner
 * lock held until the transaction ends (lib/owner-lock.ts), so concurrent creates can't count past
 * it, the same as the gym cap.
 */
export const savedMealCapMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== SAVED || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data;
    if (!data) return next();

    let ownerId: number | null = null;
    if (context.action === 'create') {
      if (present(data.deletedAt)) return next();
      const set = (data.owner as { set?: Array<{ documentId?: string }> } | undefined)?.set?.[0]?.documentId;
      const user = set
        ? ((await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: set }, select: ['id'] })) as { id: number } | null)
        : null;
      ownerId = user?.id ?? null;
    } else {
      // Only a restore (a tombstoned row sent `deletedAt: null`) adds a live row
      if (!context.params.documentId || !('deletedAt' in data) || present(data.deletedAt)) return next();
      const row = (await strapi.db.query(SAVED).findOne({
        where: { documentId: context.params.documentId },
        select: ['deletedAt'],
        populate: { owner: { select: ['id'] } },
      })) as { deletedAt: string | null; owner?: { id: number } | null } | null;
      if (!row || !present(row.deletedAt)) return next();
      ownerId = row.owner?.id ?? null;
    }
    if (ownerId === null) return next();

    const owner = ownerId;
    const release = await acquireOwnerLock(`${SAVED}:${owner}`);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        // Held until the (outer) transaction ends, whichever way
        onCommit(release);
        onRollback(release);
        const meta = strapi.db.metadata.get(SAVED);
        const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
        const row = (await strapi.db
          .connection(meta.tableName)
          .transacting(trx)
          .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner))
          .whereNull('deleted_at')
          .count({ live: '*' })
          .first()) as { live: number | string } | undefined;
        if (Number(row?.live ?? 0) >= MAX_SAVED_MEALS) {
          const message = `At most ${MAX_SAVED_MEALS} saved meals`;
          throw new errors.ValidationError(message, {
            code: 'too_many_saved_meals',
            issues: [{ path: ['clientId'], message, code: 'custom' }],
          });
        }
        return next();
      });
    } catch (error) {
      release();
      throw error;
    }
  };
