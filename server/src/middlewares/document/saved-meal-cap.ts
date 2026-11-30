import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { acquireOwnerLock } from '../../lib/owner-lock';
import { MAX_LEFTOVERS, MAX_SAVED_MEALS } from '../../shared/schemas';

const SAVED = 'api::saved-meal.saved-meal';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };

const present = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * Document Service middleware: at most {@link MAX_SAVED_MEALS} live usual saved meals per owner, and
 * separately at most {@link MAX_LEFTOVERS} live leftovers that haven't expired (meal-finetune.md §G,
 * 400 `too_many_leftovers`). A create,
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

    let ownerId: number | null;
    // Usuals and leftovers have separate caps (meal-finetune.md §G); `kind` is fixed at create
    let leftover: boolean;
    if (context.action === 'create') {
      if (present(data.deletedAt)) return next();
      leftover = data.kind === 'leftover';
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
        select: ['deletedAt', 'kind'],
        populate: { owner: { select: ['id'] } },
      })) as { deletedAt: string | null; kind: string | null; owner?: { id: number } | null } | null;
      if (!row || !present(row.deletedAt)) return next();
      ownerId = row.owner?.id ?? null;
      leftover = row.kind === 'leftover';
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
        let live = strapi.db
          .connection(meta.tableName)
          .transacting(trx)
          .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner))
          .whereNull('deleted_at');
        // A leftover counts only until it expires, even before it is swept
        live = leftover
          ? live.where('kind', 'leftover').where('expires_at', '>', new Date())
          : live.where((q) => q.whereNull('kind').orWhere('kind', 'usual'));
        const row = (await live.count({ live: '*' }).first()) as { live: number | string } | undefined;
        const max = leftover ? MAX_LEFTOVERS : MAX_SAVED_MEALS;
        if (Number(row?.live ?? 0) >= max) {
          const message = leftover ? `At most ${MAX_LEFTOVERS} leftovers` : `At most ${MAX_SAVED_MEALS} saved meals`;
          throw new errors.ValidationError(message, {
            code: leftover ? 'too_many_leftovers' : 'too_many_saved_meals',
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
