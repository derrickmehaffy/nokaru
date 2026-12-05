import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { acquireLocalLock, sharedLockInTransaction } from '../../lib/owner-lock';
import { MAX_ACTIVITY_SESSIONS_PER_DAY, MAX_USER_RECIPES, MAX_WATER_ENTRIES_PER_DAY } from '../../shared/schemas';

/** `total`: count every live row of the owner, not those of one `localDate` (user-recipes.md §2). */
type DailyCap = { uid: string; max: number; code: string; message: string; total?: boolean };

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };

const present = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * Document Service middleware: at most `cap.max` live rows of `cap.uid` per owner and `localDate`. A
 * write that adds a live row to a day is checked: a create, a restore of a tombstone
 * (`deletedAt: null`), or an update that moves a live row to another `localDate`. Past the cap it is
 * 400 with `cap.code`; a tombstone doesn't count. The count runs under the per-owner lock held until
 * the transaction ends (lib/owner-lock.ts), like the gym cap.
 */
export const dailyCapMiddleware =
  (cap: DailyCap) =>
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    const UID = cap.uid;
    if (context.uid !== UID || (context.action !== 'create' && context.action !== 'update')) return next();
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
      day = cap.total ? '*' : data.localDate;
    } else {
      self = context.params.documentId;
      if (!self || ((cap.total || !('localDate' in data)) && !('deletedAt' in data))) return next();
      const row = (await strapi.db.query(UID).findOne({
        where: { documentId: self },
        select: cap.total ? ['deletedAt'] : ['localDate', 'deletedAt'],
        populate: { owner: { select: ['id'] } },
      })) as { localDate: string; deletedAt: string | null; owner?: { id: number } | null } | null;
      if (!row) return next();
      const willBeLive = !present('deletedAt' in data ? data.deletedAt : row.deletedAt);
      day = cap.total ? '*' : 'localDate' in data ? data.localDate : row.localDate;
      // Only a row that becomes live, or moves day while live, adds one to a day
      if (!willBeLive || (!present(row.deletedAt) && day === (cap.total ? '*' : row.localDate))) return next();
      ownerId = row.owner?.id ?? null;
    }
    if (ownerId === null || typeof day !== 'string') return next();

    const owner = ownerId;
    // Its own key: a type with a live key too (activity sessions) takes both locks, always in the same order
    const release = await acquireLocalLock(`${UID}:${owner}:per-day`);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        // SEC-064: the same key across instances (Postgres), held until this transaction ends
        await sharedLockInTransaction(strapi, trx, `${UID}:${owner}:per-day`);
        // Held until the (outer) transaction ends, whichever way
        onCommit(release);
        onRollback(release);
        const meta = strapi.db.metadata.get(UID);
        const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
        let live = strapi.db
          .connection(meta.tableName)
          .transacting(trx)
          .whereIn('id', (q) => q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner))
          .whereNull('deleted_at');
        if (!cap.total) live = live.where('local_date', day);
        if (self) live = live.whereNot('document_id', self);
        const row = (await live.count({ live: '*' }).first()) as { live: number | string } | undefined;
        if (Number(row?.live ?? 0) >= cap.max) {
          const message = cap.message;
          throw new errors.ValidationError(message, {
            code: cap.code,
            issues: [{ path: cap.total ? [] : ['localDate'], message, code: 'custom' }],
          });
        }
        return next();
      });
    } catch (error) {
      release();
      throw error;
    }
  };

/** Water entries: at most {@link MAX_WATER_ENTRIES_PER_DAY} a day (water.md). */
export const waterCapMiddleware = dailyCapMiddleware({
  uid: 'api::water-entry.water-entry',
  max: MAX_WATER_ENTRIES_PER_DAY,
  code: 'too_many_water_entries',
  message: `At most ${MAX_WATER_ENTRIES_PER_DAY} water entries a day`,
});

/** Activity sessions: at most {@link MAX_ACTIVITY_SESSIONS_PER_DAY} a day (activity.md §1). */
export const activityCapMiddleware = dailyCapMiddleware({
  uid: 'api::activity-session.activity-session',
  max: MAX_ACTIVITY_SESSIONS_PER_DAY,
  code: 'too_many_activity_sessions',
  message: `At most ${MAX_ACTIVITY_SESSIONS_PER_DAY} activity sessions a day`,
});

/** User recipes: at most {@link MAX_USER_RECIPES} live per owner (user-recipes.md §2). */
export const userRecipeCapMiddleware = dailyCapMiddleware({
  uid: 'api::user-recipe.user-recipe',
  max: MAX_USER_RECIPES,
  code: 'too_many_user_recipes',
  message: `At most ${MAX_USER_RECIPES} recipes`,
  total: true,
});
