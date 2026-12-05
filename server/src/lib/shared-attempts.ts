import { createHmac } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { acquireLocalLock, sharedLockInTransaction } from './owner-lock';

/**
 * Counted attempts that every instance sees (SEC-064): rows in `attempts`, so a limit survives a
 * restart and holds when Strapi Cloud runs more than one instance (autoscaling, a rolling deploy).
 * - Keys are stored as an HMAC-SHA-256 with the server's app keys, never as sent (an address, an
 *   IP, a user id): `keyHash`. Keyed, so the IPv4 space can't be hashed to find one (security, #341).
 * - A check and its count run in one transaction under the key's lock (lib/owner-lock.ts), so
 *   concurrent attempts can't all pass the check before any is counted, on any instance.
 * - Rows carry `expiresAt`; the hourly purge (config/cron-tasks.ts) deletes the expired ones, and
 *   nothing reads them after that.
 */
export const ATTEMPT = 'api::attempt.attempt';

let derived: Buffer | undefined;
/**
 * The HMAC key, kept apart from every other use of the app keys (security on #341): HMAC-SHA-256 of
 * the label `nokaru attempts v1` under the server's app keys (config/server.ts, never in the
 * database). Missing or empty app keys fail closed: an error, never a fixed fallback key, and
 * nothing is cached until there are keys. Rotating them only starts the counts afresh.
 */
export const attemptsKey = (): Buffer => {
  if (derived) return derived;
  const keys = (globalThis as { strapi?: Core.Strapi }).strapi?.config?.get('server.app.keys') as unknown;
  const list = Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string' && k.length > 0) : [];
  if (list.length === 0) throw new Error('shared-attempts: server.app.keys is empty, so attempts can’t be keyed (set APP_KEYS)');
  derived = createHmac('sha256', list.join(',')).update('nokaru attempts v1', 'utf8').digest();
  return derived;
};
/** Tests only: forget the derived key. */
export const resetAttemptsKey = (): void => {
  derived = undefined;
};
/** How every stored key and step-up subject is written: HMAC-SHA-256 under {@link attemptsKey}, hex. */
export const keyHashOf = (key: string) => createHmac('sha256', attemptsKey()).update(key, 'utf8').digest('hex');
const hash = keyHashOf;
const db = (): Core.Strapi | undefined => (globalThis as { strapi?: Core.Strapi }).strapi;
const query = (strapi: Core.Strapi) => strapi.db.query(ATTEMPT as never);

type Trx = { trx: never };

/** `fn` under `scope:key`'s lock, in one transaction. */
async function locked<T>(strapi: Core.Strapi, scope: string, key: string, fn: () => Promise<T>): Promise<T> {
  const name = `attempt:${scope}:${hash(key)}`;
  const release = await acquireLocalLock(name);
  try {
    return await strapi.db.transaction(async ({ trx }: Trx) => {
      await sharedLockInTransaction(strapi, trx, name);
      return fn();
    });
  } finally {
    release();
  }
}

const since = (now: number, windowMs: number) => now - windowMs;

async function countIn(strapi: Core.Strapi, scope: string, key: string, windowMs: number, now: number): Promise<number> {
  return query(strapi).count({ where: { scope, keyHash: hash(key), at: { $gt: since(now, windowMs) } } });
}

async function add(strapi: Core.Strapi, scope: string, key: string, windowMs: number, now: number, subject?: string): Promise<void> {
  await query(strapi).create({ data: { scope, keyHash: hash(key), subject: subject ?? null, at: now, expiresAt: now + windowMs } });
}

/**
 * A sliding-window limiter on the shared table: `max` attempts per key in `windowMs`. The same calls
 * as lib/attempt-limiter.ts, async. Without a database (unit tests that never start Strapi), the
 * in-memory `fallback` answers instead.
 */
export function createSharedLimiter(
  { scope, max, windowMs }: { scope: string; max: number; windowMs: number },
  fallback: {
    blocked(k: string, n?: number): boolean;
    consume(k: string, n?: number): boolean;
    fail(k: string, n?: number): void;
    count(k: string, n?: number): number;
    reset(k: string): void;
  }
) {
  const live = () => {
    const s = db();
    return s?.db ? s : undefined;
  };
  return {
    scope,
    /** Whether `key` has used up its attempts. */
    async blocked(key: string, now = Date.now()): Promise<boolean> {
      const s = live();
      if (!s) return fallback.blocked(key, now);
      return (await countIn(s, scope, key, windowMs, now)) >= max;
    },
    /** Checks and counts one attempt under the key's lock: false when blocked (nothing counted). */
    async consume(key: string, at?: number): Promise<boolean> {
      const s = live();
      if (!s) return fallback.consume(key, at ?? Date.now());
      return locked(s, scope, key, async () => {
        // The time is read once the lock is held, so every write under it is in order
        const now = at ?? Date.now();
        if ((await countIn(s, scope, key, windowMs, now)) >= max) return false;
        await add(s, scope, key, windowMs, now);
        return true;
      });
    },
    async fail(key: string, at?: number): Promise<void> {
      const s = live();
      if (!s) return fallback.fail(key, at ?? Date.now());
      await locked(s, scope, key, () => add(s, scope, key, windowMs, at ?? Date.now()));
    },
    async count(key: string, now = Date.now()): Promise<number> {
      const s = live();
      if (!s) return fallback.count(key, now);
      return countIn(s, scope, key, windowMs, now);
    },
    async reset(key: string): Promise<void> {
      const s = live();
      if (!s) return fallback.reset(key);
      await locked(s, scope, key, async () => {
        await query(s).deleteMany({ where: { scope, keyHash: hash(key) } });
      });
    },
  };
}
export type SharedLimiter = ReturnType<typeof createSharedLimiter>;

/** Seconds until `until`, at least 1 and never past the window (a caller's clock may trail another's). */
const retryAfterOf = (until: number, now: number, windowMs: number) =>
  Math.min(Math.ceil(windowMs / 1000), Math.max(1, Math.ceil((until - now) / 1000)));

/**
 * The end-users-mcp plugin's rate limits on the shared table (its lib/rate-limit.ts store): `ok`, or
 * the seconds until the oldest counted call leaves the window. The time is read once the key's lock is
 * held (QA 3: read before it, a caller that waited could see a later `at` and answer window + 1 s).
 */
export async function consumeRate(strapi: Core.Strapi, scope: string, key: string, max: number, windowMs: number, at?: number): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  return locked(strapi, scope, key, async () => {
    const now = at ?? Date.now();
    const where = { scope, keyHash: hash(key), at: { $gt: since(now, windowMs) } };
    if ((await query(strapi).count({ where })) >= max) {
      const oldest = (await query(strapi).findOne({ where, select: ['at'], orderBy: { at: 'asc' } })) as { at: number | string } | null;
      return { ok: false, retryAfter: retryAfterOf(Number(oldest?.at ?? now) + windowMs, now, windowMs) };
    }
    await add(strapi, scope, key, windowMs, now);
    return { ok: true };
  });
}

/**
 * Better Auth's rate limits (SEC-065 B, src/auth/rate-limit-storage.ts) on the shared table: one
 * counter row per key, as Better Auth's own database storage keeps them, with its semantics. A key
 * quiet for `windowMs` since its last request starts again at 1; at `max` the next request is
 * refused until the window has passed. `at` is the last request, `expiresAt` when its window ends
 * (the hourly purge deletes it then). Read and written under the key's lock, in one transaction.
 */
export async function consumeCounter(strapi: Core.Strapi, scope: string, key: string, max: number, windowMs: number, at?: number): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  return locked(strapi, scope, key, async () => {
    const now = at ?? Date.now();
    const keyHash = hash(key);
    const row = (await query(strapi).findOne({ where: { scope, keyHash }, select: ['id', 'count', 'at'] })) as { id: number; count: number | null; at: number | string } | null;
    const last = row ? Number(row.at) : NaN;
    if (!row || !(now - last < windowMs)) {
      if (row) await query(strapi).update({ where: { id: row.id }, data: { count: 1, at: now, expiresAt: now + windowMs } });
      else await query(strapi).create({ data: { scope, keyHash, count: 1, at: now, expiresAt: now + windowMs } });
      return { ok: true };
    }
    const count = Number(row.count ?? 0);
    if (count >= max) return { ok: false, retryAfter: retryAfterOf(last + windowMs, now, windowMs) };
    await query(strapi).update({ where: { id: row.id }, data: { count: count + 1, at: now, expiresAt: now + windowMs } });
    return { ok: true };
  });
}

/** Step-ups (lib/step-up.ts) on the shared table: one row per step-up, keyed by session, with its user. */
export const stepUps = {
  async record(strapi: Core.Strapi, sessionId: string, userId: string, freshMs: number, now = Date.now()): Promise<void> {
    await add(strapi, 'step-up', sessionId, freshMs, now, hash(userId));
  },
  /** The latest step-up of the session still in the window, or null. */
  async latest(strapi: Core.Strapi, sessionId: string, freshMs: number, now = Date.now()): Promise<number | null> {
    const row = (await query(strapi).findOne({ where: { scope: 'step-up', keyHash: hash(sessionId), at: { $gt: since(now, freshMs) } }, select: ['at'], orderBy: { at: 'desc' } })) as { at: number | string } | null;
    return row ? Number(row.at) : null;
  },
  async clearUser(strapi: Core.Strapi, userId: string): Promise<void> {
    await query(strapi).deleteMany({ where: { scope: 'step-up', subject: hash(userId) } });
  },
  async clearAll(strapi: Core.Strapi): Promise<void> {
    await query(strapi).deleteMany({ where: { scope: 'step-up' } });
  },
};

/** The hourly purge (config/cron-tasks.ts): every row past its `expiresAt`. */
export async function purgeAttempts(strapi: Core.Strapi, now = Date.now()): Promise<number> {
  const { count } = (await query(strapi).deleteMany({ where: { expiresAt: { $lt: now } } })) as { count: number };
  return count;
}
