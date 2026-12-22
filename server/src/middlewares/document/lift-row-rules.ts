import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import createError from 'http-errors';

import { acquireLocalLock, sharedLockInTransaction } from '../../lib/owner-lock';
import { MAX_WARMUP_TEMPLATES } from '../../shared/gym/warmup-templates';
import { MAX_KEPT_LIFTS } from '../../shared/schemas';

/** A per-user type with one live row per owner and lift, and a cap on live rows. */
type LiftRowSpec = {
  uid: string;
  max: number;
  /** `error.details.code` when the owner is at `max` live rows. */
  capCode: string;
  capMessage: string;
  conflictMessage: string;
  ownerMessage: string;
};

/** gym.md "Kept lifts" (1.9). */
const KEPT_LIFTS: LiftRowSpec = {
  uid: 'api::kept-lift.kept-lift',
  max: MAX_KEPT_LIFTS,
  capCode: 'too_many_kept_lifts',
  capMessage: `At most ${MAX_KEPT_LIFTS} kept lifts`,
  conflictMessage: 'This lift is already kept',
  ownerMessage: 'A kept lift needs its owner',
};

/** warmup-templates.md §2 (#976). */
const WARMUP_TEMPLATES: LiftRowSpec = {
  uid: 'api::warmup-template.warmup-template',
  max: MAX_WARMUP_TEMPLATES,
  capCode: 'too_many_warmup_templates',
  capMessage: `At most ${MAX_WARMUP_TEMPLATES} warm-up templates`,
  conflictMessage: 'This lift already has a warm-up template',
  ownerMessage: 'A warm-up template needs its owner',
};

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };

const present = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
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
 * Document Service middleware for a per-user type keyed by lift: kept lifts (gym.md "Kept lifts",
 * 1.9) and warm-up templates (warmup-templates.md §2). A create, or an update that brings a
 * tombstoned row back (`deletedAt: null`), adds a live row, and is refused:
 * - **409** `{ code: 'already_exists', field: 'exerciseId', documentId, clientId }` while the owner has
 *   another live row for that lift (sync.md's natural-key rule): the existing row, which the outbox
 *   adopts;
 * - else **400** `spec.capCode` when the owner already has `spec.max` live rows.
 *
 * Both checks and the write run as one step under the owner's lock, held until the transaction ends
 * (lib/owner-lock.ts, SEC-064 across instances), so parallel creates can't pass them together
 * (Security on #733). One middleware per type takes the lock once: two would nest the same key.
 * Edits and tombstones always pass. The lift is fixed at create (strip-owner drops it on update).
 */
const liftRowRulesMiddleware =
  (spec: LiftRowSpec) =>
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== spec.uid || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data;
    if (!data) return next();

    let ownerId: number | null;
    let exerciseId: unknown;
    let self: string | undefined;
    if (context.action === 'create') {
      if (present(data.deletedAt)) return next();
      exerciseId = data.exerciseId;
      ownerId = await ownerIdOf(strapi, data.owner);
    } else {
      // Only a revive (a tombstoned row sent `deletedAt: null`) adds a live row; the lift is fixed at create
      self = context.params.documentId;
      if (!self || !('deletedAt' in data) || present(data.deletedAt)) return next();
      const row = (await strapi.db.query(spec.uid).findOne({
        where: { documentId: self },
        select: ['exerciseId', 'deletedAt'],
        populate: { owner: { select: ['id'] } },
      })) as { exerciseId: string; deletedAt: string | null; owner?: { id: number } | null } | null;
      if (!row || !present(row.deletedAt)) return next();
      exerciseId = row.exerciseId;
      ownerId = row.owner?.id ?? null;
    }
    // Fail closed (Security on #766): a row that adds a live row is always checked against its
    // owner's rows, so one with no owner we can find is refused rather than let through unchecked
    if (ownerId === null) throw new errors.ValidationError(spec.ownerMessage, { code: 'owner_required' });
    if (!present(exerciseId)) return next();

    const owner = ownerId;
    const release = await acquireLocalLock(`${spec.uid}:${owner}`);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        await sharedLockInTransaction(strapi, trx, `${spec.uid}:${owner}`);
        onCommit(release);
        onRollback(release);
        const existing = (await strapi.db.query(spec.uid).findOne({
          where: { exerciseId, deletedAt: null, owner: { id: owner }, ...(self ? { documentId: { $ne: self } } : {}) },
          select: ['documentId', 'clientId'],
          orderBy: { id: 'asc' },
        })) as { documentId: string; clientId: string } | null;
        if (existing) {
          const conflict = createError(409, spec.conflictMessage, {
            details: { code: 'already_exists', field: 'exerciseId', documentId: existing.documentId, clientId: existing.clientId },
          });
          conflict.name = 'ConflictError';
          throw conflict;
        }
        const meta = strapi.db.metadata.get(spec.uid);
        const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
        const live = (await strapi.db
          .connection(meta.tableName)
          .transacting(trx)
          .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner))
          .whereNull('deleted_at')
          .count({ live: '*' })
          .first()) as { live: number | string } | undefined;
        if (Number(live?.live ?? 0) >= spec.max) {
          const message = spec.capMessage;
          throw new errors.ValidationError(message, { code: spec.capCode, issues: [{ path: ['exerciseId'], message, code: 'custom' }] });
        }
        return next();
      });
    } catch (error) {
      release();
      throw error;
    }
  };

export const keptLiftRulesMiddleware = liftRowRulesMiddleware(KEPT_LIFTS);
export const warmupTemplateRulesMiddleware = liftRowRulesMiddleware(WARMUP_TEMPLATES);
