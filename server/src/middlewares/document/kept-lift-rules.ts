import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import createError from 'http-errors';

import { acquireLocalLock, sharedLockInTransaction } from '../../lib/owner-lock';
import { MAX_KEPT_LIFTS } from '../../shared/schemas';

const KEPT = 'api::kept-lift.kept-lift';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };

const present = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
<<<<<<< HEAD
 * The owner's user id from a create's `owner`, in every shape the Document Service takes: the
 * request's `{ set: [{ documentId }] }` (document/owner.ts), `{ connect: … }`, a documentId, or an
 * id. Null when there is none, or it names no user.
 */
async function ownerIdOf(strapi: Core.Strapi, owner: unknown): Promise<number | null> {
  const ref = (v: unknown): unknown => (v && typeof v === 'object' && !Array.isArray(v) ? ((v as { documentId?: unknown; id?: unknown }).documentId ?? (v as { id?: unknown }).id) : v);
  const list = owner && typeof owner === 'object' && !Array.isArray(owner) ? ((owner as { set?: unknown[]; connect?: unknown[] }).set ?? (owner as { connect?: unknown[] }).connect) : undefined;
  const one = Array.isArray(list) ? ref(list[0]) : ref(owner);
  const where = typeof one === 'string' && one ? { documentId: one } : typeof one === 'number' && Number.isInteger(one) ? { id: one } : null;
  if (!where) return null;
  const user = (await strapi.db.query('plugin::end-users.user').findOne({ where, select: ['id'] })) as { id: number } | null;
  return user?.id ?? null;
}

/**
=======
>>>>>>> origin/main
 * Document Service middleware for kept lifts (gym.md "Kept lifts", 1.9). A create, or an update that
 * brings a tombstoned row back (`deletedAt: null`), adds a live row, and is refused:
 * - **409** `{ code: 'already_exists', field: 'exerciseId', documentId, clientId }` while the owner has
 *   another live row for that lift (sync.md's natural-key rule): the existing row, which the outbox
 *   adopts;
 * - else **400** `too_many_kept_lifts` when the owner already has {@link MAX_KEPT_LIFTS} live rows.
 *
 * Both checks and the write run as one step under the owner's lock, held until the transaction ends
 * (lib/owner-lock.ts, SEC-064 across instances), so parallel creates can't pass them together
 * (Security on #733). One middleware takes the lock once: two would nest the same key. Edits and
 * tombstones always pass.
 */
export const keptLiftRulesMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== KEPT || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data;
    if (!data) return next();

<<<<<<< HEAD
    let ownerId: number | null;
=======
    let ownerId: number | null = null;
>>>>>>> origin/main
    let exerciseId: unknown;
    let self: string | undefined;
    if (context.action === 'create') {
      if (present(data.deletedAt)) return next();
      exerciseId = data.exerciseId;
<<<<<<< HEAD
      ownerId = await ownerIdOf(strapi, data.owner);
=======
      const set = (data.owner as { set?: Array<{ documentId?: string }> } | undefined)?.set?.[0]?.documentId;
      if (set) {
        const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: set }, select: ['id'] })) as { id: number } | null;
        ownerId = user?.id ?? null;
      }
>>>>>>> origin/main
    } else {
      // Only a revive (a tombstoned row sent `deletedAt: null`) adds a live row; the lift is fixed at create
      self = context.params.documentId;
      if (!self || !('deletedAt' in data) || present(data.deletedAt)) return next();
      const row = (await strapi.db.query(KEPT).findOne({
        where: { documentId: self },
        select: ['exerciseId', 'deletedAt'],
        populate: { owner: { select: ['id'] } },
      })) as { exerciseId: string; deletedAt: string | null; owner?: { id: number } | null } | null;
      if (!row || !present(row.deletedAt)) return next();
      exerciseId = row.exerciseId;
      ownerId = row.owner?.id ?? null;
    }
<<<<<<< HEAD
    // Fail closed (Security on #766): a row that adds a live kept lift is always checked against its
    // owner's rows, so one with no owner we can find is refused rather than let through unchecked
    if (ownerId === null) throw new errors.ValidationError('A kept lift needs its owner', { code: 'owner_required' });
    if (!present(exerciseId)) return next();
=======
    if (ownerId === null || !present(exerciseId)) return next();
>>>>>>> origin/main

    const owner = ownerId;
    const release = await acquireLocalLock(`${KEPT}:${owner}`);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        await sharedLockInTransaction(strapi, trx, `${KEPT}:${owner}`);
        onCommit(release);
        onRollback(release);
        const existing = (await strapi.db.query(KEPT).findOne({
          where: { exerciseId, deletedAt: null, owner: { id: owner }, ...(self ? { documentId: { $ne: self } } : {}) },
          select: ['documentId', 'clientId'],
          orderBy: { id: 'asc' },
        })) as { documentId: string; clientId: string } | null;
        if (existing) {
          const conflict = createError(409, 'This lift is already kept', {
            details: { code: 'already_exists', field: 'exerciseId', documentId: existing.documentId, clientId: existing.clientId },
          });
          conflict.name = 'ConflictError';
          throw conflict;
        }
        const meta = strapi.db.metadata.get(KEPT);
        const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
        const live = (await strapi.db
          .connection(meta.tableName)
          .transacting(trx)
          .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner))
          .whereNull('deleted_at')
          .count({ live: '*' })
          .first()) as { live: number | string } | undefined;
        if (Number(live?.live ?? 0) >= MAX_KEPT_LIFTS) {
          const message = `At most ${MAX_KEPT_LIFTS} kept lifts`;
          throw new errors.ValidationError(message, { code: 'too_many_kept_lifts', issues: [{ path: ['exerciseId'], message, code: 'custom' }] });
        }
        return next();
      });
    } catch (error) {
      release();
      throw error;
    }
  };
