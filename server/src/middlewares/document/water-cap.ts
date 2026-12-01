import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { acquireOwnerLock } from '../../lib/owner-lock';
import { MAX_WATER_ENTRIES_PER_DAY } from '../../shared/schemas';

const WATER = 'api::water-entry.water-entry';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };

const present = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * Document Service middleware: at most {@link MAX_WATER_ENTRIES_PER_DAY} live water entries per owner
 * and `localDate`. A write that adds a live row to a day is checked: a create, a restore of a
 * tombstone (`deletedAt: null`), or an update that moves a live row to another `localDate`. Past the
 * cap it is 400 `too_many_water_entries`; a tombstone doesn't count. The count runs under the
 * per-owner lock held until the transaction ends (lib/owner-lock.ts), like the gym cap.
 */
export const waterCapMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== WATER || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data;
    if (!data) return next();

    let ownerId: number | null;
    let day: unknown;
    let self: string | undefined;
    if (context.action === 'create') {
      if (present(data.deletedAt)) return next();
      const set = (data.owner as { set?: Array<{ documentId?: string }> } | undefined)?.set?.[0]?.documentId;
      const user = set
        ? ((await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: set }, select: ['id'] })) as { id: number } | null)
        : null;
      ownerId = user?.id ?? null;
      day = data.localDate;
    } else {
      self = context.params.documentId;
      if (!self || (!('localDate' in data) && !('deletedAt' in data))) return next();
      const row = (await strapi.db.query(WATER).findOne({
        where: { documentId: self },
        select: ['localDate', 'deletedAt'],
        populate: { owner: { select: ['id'] } },
      })) as { localDate: string; deletedAt: string | null; owner?: { id: number } | null } | null;
      if (!row) return next();
      const willBeLive = !present('deletedAt' in data ? data.deletedAt : row.deletedAt);
      day = 'localDate' in data ? data.localDate : row.localDate;
      // Only a row that becomes live, or moves day while live, adds one to a day
      if (!willBeLive || (!present(row.deletedAt) && day === row.localDate)) return next();
      ownerId = row.owner?.id ?? null;
    }
    if (ownerId === null || typeof day !== 'string') return next();

    const owner = ownerId;
    const release = await acquireOwnerLock(`${WATER}:${owner}`);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        // Held until the (outer) transaction ends, whichever way
        onCommit(release);
        onRollback(release);
        const meta = strapi.db.metadata.get(WATER);
        const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
        let live = strapi.db
          .connection(meta.tableName)
          .transacting(trx)
          .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner))
          .whereNull('deleted_at')
          .where('local_date', day);
        if (self) live = live.whereNot('document_id', self);
        const row = (await live.count({ live: '*' }).first()) as { live: number | string } | undefined;
        if (Number(row?.live ?? 0) >= MAX_WATER_ENTRIES_PER_DAY) {
          const message = `At most ${MAX_WATER_ENTRIES_PER_DAY} water entries a day`;
          throw new errors.ValidationError(message, {
            code: 'too_many_water_entries',
            issues: [{ path: ['localDate'], message, code: 'custom' }],
          });
        }
        return next();
      });
    } catch (error) {
      release();
      throw error;
    }
  };
