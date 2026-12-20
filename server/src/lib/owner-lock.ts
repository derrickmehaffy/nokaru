import type { Core } from '@strapi/strapi';

/**
 * One write per key (an owner, for one rule) at a time, held **until the write's transaction commits
 * or rolls back**. Two layers (SEC-064):
 * - **On this instance**, an in-process queue ({@link acquireOwnerLock}): pass its release to the
 *   transaction's `onCommit` and `onRollback`. The Document Service opens its transaction before a
 *   document middleware runs, so releasing when the middleware returns would let the next writer
 *   read before this one is committed (QA on #33: 12 concurrent creates passed the gym cap).
 * - **Across instances** (Strapi Cloud can run more than one: autoscaling, a rolling deploy), a
 *   Postgres advisory lock on the same key: {@link sharedLockInTransaction} inside the transaction,
 *   or {@link withSharedLock} around work that has none. SQLite (tests, local) has one process.
 *
 * The in-process queue comes first, so on each instance at most one request per key waits on the
 * database lock, holding one pool connection, never a pool's worth.
 * Calling release more than once is safe.
 */
const locks = new Map<string, Promise<void>>();

export const acquireOwnerLock = async (key: string): Promise<() => void> => {
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => held);
  locks.set(key, tail);
  await previous;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    release();
    if (locks.get(key) === tail) locks.delete(key);
  };
};

/** Tests only: turn the in-process queue off, as a second instance would see it (SEC-064). */
let inProcess = true;
export const setInProcessLocks = (on: boolean): void => {
  inProcess = on;
};
const noop = () => {};
const queue = (key: string) => (inProcess ? acquireOwnerLock(key) : Promise.resolve(noop));

const isPostgres = (strapi: Core.Strapi) => String((strapi.db as unknown as { dialect: { client: string } }).dialect.client) === 'postgres';
/** The 64-bit lock id Postgres derives from the key (any text, no injection: a bound parameter). */
const LOCK_ID = 'hashtextextended(?, 0)';

/**
 * Inside a transaction (`trx`): the in-process lock is the caller's, and this adds Postgres's
 * `pg_advisory_xact_lock` on the same key, held until that transaction ends. A no-op off Postgres.
 */
export async function sharedLockInTransaction(strapi: Core.Strapi, trx: unknown, key: string): Promise<void> {
  if (!isPostgres(strapi)) return;
  await (strapi.db.connection.raw(`select pg_advisory_xact_lock(${LOCK_ID})`, [key]) as unknown as { transacting(t: unknown): Promise<unknown> }).transacting(trx);
}

/**
 * `body` with the key held on this instance and, on Postgres, across instances: a session advisory
 * lock on one connection set aside for it, unlocked when `body` settles, whichever way. For work
 * that commits its own writes before it returns and isn't one transaction (a model call, Better
 * Auth's adapter). If the process dies the connection drops, and Postgres frees the lock.
 */
export async function withSharedLock<T>(strapi: Core.Strapi, key: string, body: () => Promise<T>, pool: SessionPool = 'auth'): Promise<T> {
  const release = await queue(key);
  try {
    if (!isPostgres(strapi)) return await body();
    // At most MAX_SESSION_LOCKS connections held per pool on an instance (others wait here, holding
    // none), so held locks never take the connections their bodies need; and a pool per purpose, so
    // slow model calls never hold the slots a quick approval tap waits for (security review)
    const done = await sessionSlot(pool);
    try {
      return await holdSessionLock(strapi, key, body, pool === 'auth' ? AUTH_LOCK_WAIT_MS : 0);
    } finally {
      done();
    }
  } finally {
    release();
  }
}

/**
 * What a session lock is held around: `auth` for quick database work (an approval link), `model` for
 * work that waits on a model call (a meal re-estimate). Each has its own slots.
 */
export type SessionPool = 'auth' | 'model';
/** Connections an instance may hold for session advisory locks at once, per pool (the database pool has 10). */
export const MAX_SESSION_LOCKS = 2;
const slots: Record<SessionPool, { held: number; waiting: Array<() => void> }> = { auth: { held: 0, waiting: [] }, model: { held: 0, waiting: [] } };
/** A slot in `pool`: taken now if one is free, else handed over by the holder that frees it (never raced for). */
const sessionSlot = async (pool: SessionPool): Promise<() => void> => {
  const p = slots[pool];
  if (p.held < MAX_SESSION_LOCKS) p.held += 1;
  else await new Promise<void>((resolve) => p.waiting.push(resolve));
  let freed = false;
  return () => {
    if (freed) return;
    freed = true;
    const next = p.waiting.shift();
    if (next) next();
    else p.held -= 1;
  };
};

/**
 * The longest a quick (`auth`) holder waits for its key's lock: past it the request fails rather
 * than hang behind a stuck holder (QA 3 on #341). Model work waits as long as the work takes.
 */
export const AUTH_LOCK_WAIT_MS = 10_000;

async function holdSessionLock<T>(strapi: Core.Strapi, key: string, body: () => Promise<T>, waitMs: number): Promise<T> {
  const knex = strapi.db.connection as unknown as {
    raw(sql: string, bindings: unknown[]): { connection(c: unknown): Promise<unknown> };
    client: { acquireConnection(): Promise<unknown>; releaseConnection(c: unknown): Promise<void> };
  };
  const conn = await knex.client.acquireConnection();
  try {
    try {
      if (waitMs > 0) {
        // Postgres's lock_timeout covers advisory locks too; set on this connection, reset below
        await knex.raw(`select set_config('lock_timeout', ?, false)`, [`${waitMs}ms`]).connection(conn);
        let waited: unknown;
        try {
          await knex.raw(`select pg_advisory_lock(${LOCK_ID})`, [key]).connection(conn);
        } catch (error) {
          waited = error;
        }
        await knex.raw(`select set_config('lock_timeout', '0', false)`, []).connection(conn);
        if (waited) throw waited;
      } else {
        await knex.raw(`select pg_advisory_lock(${LOCK_ID})`, [key]).connection(conn);
      }
    } catch (error) {
      // Any failure while taking the lock: it may be held, or the timeout left set, on this
      // connection. Mark it disposed, so the pool destroys it on release; closing it frees the
      // lock and drops the setting (security review on #341)
      (conn as { __knex__disposed?: unknown }).__knex__disposed = error;
      throw error;
    }
    const outcome = await body().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error })
    );
    try {
      await knex.raw(`select pg_advisory_unlock(${LOCK_ID})`, [key]).connection(conn);
    } catch (error) {
      // The lock may still be held on this connection: mark it disposed, so the pool destroys it on
      // release instead of handing it out again; closing it frees the lock (security on #341)
      (conn as { __knex__disposed?: unknown }).__knex__disposed = error;
      if (outcome.ok) throw error;
    }
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  } finally {
    await knex.client.releaseConnection(conn);
  }
}

/** The in-process half for a transaction's caller (honours {@link setInProcessLocks}). */
export const acquireLocalLock = (key: string): Promise<() => void> => queue(key);

/**
 * The key of one row's lock for `purpose` (validate-input's lockedRow): a gym session's arrays are
 * `rowLockKey(SESSION, 'arrays', documentId)`, taken by the app's PUT of `sets`, its heart-rate
 * patches and the connector's past-set edits (mcp-past-sets.md §2), so none of them interleave.
 */
/** The gym row lock's purpose: plates, equipment and setup notes (gym.md), taken by the app's PUT and Claude's writes. */
export const GYM_ROW_LOCK = 'plates';
export const rowLockKey = (uid: string, purpose: string, documentId: string): string => `${uid}:${purpose}:${documentId}`;
