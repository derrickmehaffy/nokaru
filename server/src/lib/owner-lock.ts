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
export async function withSharedLock<T>(strapi: Core.Strapi, key: string, body: () => Promise<T>): Promise<T> {
  const release = await queue(key);
  try {
    if (!isPostgres(strapi)) return await body();
    // At most MAX_SESSION_LOCKS connections held for these locks on an instance (others wait here,
    // holding none), so held locks can never take the pool their bodies need (security review)
    const done = await sessionSlot();
    try {
      return await holdSessionLock(strapi, key, body);
    } finally {
      done();
    }
  } finally {
    release();
  }
}

/** Connections an instance may hold for session advisory locks at once (the pool has 10 by default). */
export const MAX_SESSION_LOCKS = 2;
let held = 0;
const waiting: Array<() => void> = [];
/** A slot: taken now if one is free, else handed over by the holder that frees it (never raced for). */
const sessionSlot = async (): Promise<() => void> => {
  if (held < MAX_SESSION_LOCKS) held += 1;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  let freed = false;
  return () => {
    if (freed) return;
    freed = true;
    const next = waiting.shift();
    if (next) next();
    else held -= 1;
  };
};

async function holdSessionLock<T>(strapi: Core.Strapi, key: string, body: () => Promise<T>): Promise<T> {
  const knex = strapi.db.connection as unknown as {
    raw(sql: string, bindings: unknown[]): { connection(c: unknown): Promise<unknown> };
    client: { acquireConnection(): Promise<unknown>; releaseConnection(c: unknown): Promise<void> };
  };
  const conn = await knex.client.acquireConnection();
  try {
    await knex.raw(`select pg_advisory_lock(${LOCK_ID})`, [key]).connection(conn);
    try {
      return await body();
    } finally {
      await knex.raw(`select pg_advisory_unlock(${LOCK_ID})`, [key]).connection(conn);
    }
  } finally {
    await knex.client.releaseConnection(conn);
  }
}

/** The in-process half for a transaction's caller (honours {@link setInProcessLocks}). */
export const acquireLocalLock = (key: string): Promise<() => void> => queue(key);
