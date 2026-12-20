import type { Core } from '@strapi/strapi';
import createError from 'http-errors';

import { acquireLocalLock, sharedLockInTransaction } from '../../lib/owner-lock';

/**
 * The per-user types where an owner has at most one **live** row (not tombstoned) per key, so two
 * devices can't both create the same day. A null or empty key isn't checked (a weight entry typed
 * by hand has no `externalId`).
 */
export const LIVE_KEYS = {
  'api::day-off.day-off': 'localDate',
  'api::weight-entry.weight-entry': 'externalId',
  'api::check-in.check-in': 'weekOf',
  // activity.md §1: one live import per Health Connect record (per owner; another user may hold it)
  'api::activity-session.activity-session': 'hcRecordId',
  // sleep.md §1: one night per wake-up date (the day-offs rule)
  'api::sleep-night.sleep-night': 'localDate',
  // body-measurements.md §1: one row per day measured
  'api::body-measurement.body-measurement': 'localDate',
  // day-tags.md §2: one live row per date **and** tag (the date is the scope below)
  'api::day-tag.day-tag': 'tag',
} as const;

/**
 * Fields that scope a type's key: the key is unique per owner **and** these values. A day tag is
 * unique per (localDate, tag), so the same tag on another date, or another tag on the same date, is fine.
 */
export const LIVE_KEY_SCOPE: Partial<Record<keyof typeof LIVE_KEYS, readonly string[]>> = {
  'api::day-tag.day-tag': ['localDate'],
};

type KeyedUid = keyof typeof LIVE_KEYS;
const isKeyed = (uid: string): uid is KeyedUid => uid in LIVE_KEYS;

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type Row = { documentId: string; clientId: string | null; deletedAt: string | null; owner?: { id: number } | null } & Record<string, unknown>;

const present = (v: unknown): v is string | number => v !== null && v !== undefined && v !== '';

/**
 * Document Service middleware: one live row per owner and key ({@link LIVE_KEYS}).
 * - **Create** with a key, not itself a tombstone → refused while the owner has a live row with
 *   that key.
 * - **Update** that changes the key or brings a tombstoned row back (`deletedAt: null`) → refused
 *   the same way. Other updates are left alone, so rows that were duplicated before this rule can
 *   still be edited and deleted.
 * A refusal is **409** with `error.details`: `{ code: 'already_exists', field, documentId,
 * clientId }`, the owner's existing row, so the app can adopt it. The check runs under a per-owner
 * lock held until the transaction ends (lib/owner-lock.ts), so two concurrent creates can't both
 * pass. A Postgres partial unique index can't express this: the owner is a join table in Strapi 5.
 */
export const liveKeyUniqueMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    const { uid, action } = context;
    if (!isKeyed(uid) || (action !== 'create' && action !== 'update')) return next();
    const data = context.params.data;
    if (!data) return next();
    const field = LIVE_KEYS[uid];
    const scopeFields = LIVE_KEY_SCOPE[uid] ?? [];
    let scope: Record<string, unknown> = {};

    let ownerId: number | null = null;
    let key: unknown;
    let self: string | undefined;
    if (action === 'create') {
      if (present(data.deletedAt)) return next();
      key = data[field];
      scope = Object.fromEntries(scopeFields.map((f) => [f, data[f]]));
      const set = (data.owner as { set?: Array<{ documentId?: string }> } | undefined)?.set?.[0]?.documentId;
      if (set) {
        const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: set }, select: ['id'] })) as {
          id: number;
        } | null;
        ownerId = user?.id ?? null;
      }
    } else {
      self = context.params.documentId;
      if (!self) return next();
      // Only an update that sends the key or deletedAt can make a row collide
      if (!(field in data) && !('deletedAt' in data) && !scopeFields.some((f) => f in data)) return next();
      const row = (await strapi.db.query(uid).findOne({
        where: { documentId: self },
        select: ['documentId', field, 'deletedAt', ...scopeFields],
        populate: { owner: { select: ['id'] } },
      })) as Row | null;
      if (!row) return next();
      const willBeLive = !present('deletedAt' in data ? data.deletedAt : row.deletedAt);
      if (!willBeLive) return next();
      key = field in data ? data[field] : row[field];
      scope = Object.fromEntries(scopeFields.map((f) => [f, f in data ? data[f] : row[f]]));
      // Already live with this key and scope (a resend of the same values): nothing new to collide with
      if (!present(row.deletedAt) && key === row[field] && scopeFields.every((f) => scope[f] === row[f])) return next();
      ownerId = row.owner?.id ?? null;
    }
    if (ownerId === null || !present(key) || !Object.values(scope).every(present)) return next();

    const owner = ownerId;
    const release = await acquireLocalLock(`${uid}:${owner}`);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        // SEC-064: the same key across instances (Postgres), held until this transaction ends
        await sharedLockInTransaction(strapi, trx, `${uid}:${owner}`);
        // Held until the (outer) transaction ends, whichever way
        onCommit(release);
        onRollback(release);
        const existing = (await strapi.db.query(uid).findOne({
          where: {
            [field]: key,
            ...scope,
            deletedAt: null,
            owner: { id: owner },
            ...(self ? { documentId: { $ne: self } } : {}),
          },
          select: ['documentId', 'clientId'],
          orderBy: { id: 'asc' },
        })) as Row | null;
        if (existing) {
          const conflict = createError(409, `A live entry with this ${field} already exists`, {
            details: { code: 'already_exists', field, documentId: existing.documentId, clientId: existing.clientId },
          });
          conflict.name = 'ConflictError';
          throw conflict;
        }
        return next();
      });
    } catch (error) {
      release();
      throw error;
    }
  };
