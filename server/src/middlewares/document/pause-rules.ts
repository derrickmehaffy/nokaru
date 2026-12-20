import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import createError from 'http-errors';

import { acquireLocalLock, sharedLockInTransaction } from '../../lib/owner-lock';
import { localDateOf } from '../../shared/dates';
import { MAX_OPEN_PAUSES, MAX_PAUSE_ROWS, PAUSE_AHEAD_DAYS, PAUSE_BACKDATE_DAYS, PAUSE_MAX_DAYS, pauseAddDays, pauseLengthDays } from '../../shared/pauses';

const PAUSE = 'api::pause.pause';
type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type Stored = { id: number; documentId: string; fromDate: string; toDate: string; deletedAt: string | Date | null; owner?: { id: number } | null };

const present = (v: unknown) => v !== undefined && v !== null && v !== '';
const refuse = (code: string, field: string, message: string): never => {
  throw new errors.ValidationError('Invalid input', { code, issues: [{ path: [field], code, message }] });
};
const conflict = (code: string, message: string): never => {
  const error = createError(409, message, { details: { code } });
  error.name = 'ConflictError';
  throw error;
};

/**
 * Document Service middleware for planned pauses (pauses.md §1). Every create and update runs under
 * the owner's lock, in one transaction, so its checks and its write are one step on every instance
 * (lib/owner-lock.ts). On the row as it would be stored:
 * - **the length:** at most 28 days, `toDate` on or after `fromDate` (400 at `toDate`);
 * - **how far back** (in the profile's zone, today): every newly paused day is within 14 days. A
 *   create or an undelete pauses all its days; an update only those it adds, so shrinking is always
 *   fine (400 at the date that moved, `pause_too_far_back`);
 * - **how far ahead:** `fromDate` at most 365 days on, when it's new or moved (`pause_too_far_ahead`);
 * - **no overlap** with the owner's other live pauses; a tombstoned one never blocks (409 `pause_overlap`);
 * - **caps:** 5 live pauses not yet over (409 `too_many_pauses`) and 200 live rows (409
 *   `pause_history_full`), for a write that adds one.
 * A tombstone always goes through. A write whose owner can't be found is refused (fail closed).
 */
export const pauseRulesMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== PAUSE || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data;
    if (!data) return next();
    const isCreate = context.action === 'create';

    let ownerId: number | null;
    if (isCreate) {
      const set = (data.owner as { set?: Array<{ documentId?: string }> } | undefined)?.set?.[0]?.documentId;
      const user = set ? ((await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: set }, select: ['id'] })) as { id: number } | null) : null;
      ownerId = user?.id ?? null;
    } else {
      if (!context.params.documentId) return next();
      const row = (await strapi.db.query(PAUSE).findOne({ where: { documentId: context.params.documentId }, select: ['id'], populate: { owner: { select: ['id'] } } })) as Stored | null;
      if (!row) return next();
      ownerId = row.owner?.id ?? null;
    }
    if (ownerId === null) throw new errors.ValidationError('A pause needs its owner', { code: 'owner_required' });
    const owner = ownerId;

    const key = `${PAUSE}:${owner}`;
    const release = await acquireLocalLock(key);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        await sharedLockInTransaction(strapi, trx, key);
        onCommit(release);
        onRollback(release);
        // Read again under the lock: a parallel write may have landed since
        const stored = isCreate
          ? null
          : ((await strapi.db.query(PAUSE).findOne({ where: { documentId: context.params.documentId }, select: ['id', 'documentId', 'fromDate', 'toDate', 'deletedAt'] })) as Stored | null);
        if (!isCreate && !stored) return next();

        const wasLive = stored ? !present(stored.deletedAt) : false;
        const live = 'deletedAt' in data ? !present(data.deletedAt) : isCreate ? true : wasLive;
        // A tombstone (or a write that leaves one tombstoned) always goes through
        if (!live) return next();

        const fromDate = String(data.fromDate ?? stored?.fromDate ?? '');
        const toDate = String(data.toDate ?? stored?.toDate ?? '');
        const length = pauseLengthDays(fromDate, toDate);
        if (!(length >= 1)) refuse('invalid_value', 'toDate', 'toDate is on or after fromDate');
        if (length > PAUSE_MAX_DAYS) refuse('pause_too_long', 'toDate', `A pause is at most ${PAUSE_MAX_DAYS} days`);

        const profile = (await strapi.db.query('plugin::end-users.profile').findOne({ where: { user: { id: owner } }, select: ['timezone'] })) as { timezone?: string | null } | null;
        const today = localDateOf(new Date(), profile?.timezone || 'UTC');
        const earliest = pauseAddDays(today, -PAUSE_BACKDATE_DAYS);
        // Newly paused days: all of them for a create or an undelete; else those outside the stored range
        const adds = !wasLive;
        const before = stored && wasLive ? { fromDate: String(stored.fromDate), toDate: String(stored.toDate) } : null;
        const newFrom = adds || !before ? fromDate : fromDate < before.fromDate ? fromDate : null;
        // Days added at the end: from the day after the stored end (or from fromDate, when the pause moved past it)
        const extendsTo = !adds && before && toDate > before.toDate ? [pauseAddDays(before.toDate, 1), fromDate].sort()[1] : null;
        if (newFrom !== null && newFrom < earliest) refuse('pause_too_far_back', 'fromDate', `A pause starts at most ${PAUSE_BACKDATE_DAYS} days back`);
        if (extendsTo !== null && extendsTo < earliest) refuse('pause_too_far_back', 'toDate', `A pause reaches at most ${PAUSE_BACKDATE_DAYS} days back`);
        if ((adds || !before || fromDate !== before.fromDate) && fromDate > pauseAddDays(today, PAUSE_AHEAD_DAYS)) {
          refuse('pause_too_far_ahead', 'fromDate', `A pause starts at most ${PAUSE_AHEAD_DAYS} days ahead`);
        }

        const others = { owner: { id: owner }, deletedAt: null, ...(stored ? { id: { $ne: stored.id } } : {}) };
        const overlap = await strapi.db.query(PAUSE).count({ where: { ...others, fromDate: { $lte: toDate }, toDate: { $gte: fromDate } } });
        if (overlap > 0) conflict('pause_overlap', 'This pause overlaps another one');
        // The caps, for a write that adds a live row or an open one
        if (adds && (await strapi.db.query(PAUSE).count({ where: others })) >= MAX_PAUSE_ROWS) conflict('pause_history_full', `At most ${MAX_PAUSE_ROWS} pauses`);
        const opens = toDate >= today && (adds || !before || before.toDate < today);
        if (opens && (await strapi.db.query(PAUSE).count({ where: { ...others, toDate: { $gte: today } } })) >= MAX_OPEN_PAUSES) {
          conflict('too_many_pauses', `At most ${MAX_OPEN_PAUSES} pauses not yet over`);
        }
        return next();
      });
    } catch (error) {
      release();
      throw error;
    }
  };
