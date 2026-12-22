/**
 * SEC-064: the owner locks hold across instances. With the in-process queue turned off (as a second
 * instance would see it), only Postgres's advisory locks serialize the writers, so on server-postgres
 * these races prove them; on SQLite (one connection) they pass by construction. The pg_locks checks
 * run on Postgres only.
 */
import { createHash, createHmac } from 'node:crypto';

import { createAttemptLimiter } from '../../src/lib/attempt-limiter';
import { AUTH_LOCK_WAIT_MS, MAX_SESSION_LOCKS, sharedLockInTransaction, withSharedLock } from '../../src/lib/owner-lock';
import { attemptsKey, consumeCounter, consumeRate, createSharedLimiter, keyHashOf, purgeAttempts, resetAttemptsKey } from '../../src/lib/shared-attempts';
import { FRESH_MS, clearStepUpsOf, isFresh, recordStepUp } from '../../src/lib/step-up';
import { EXERCISE_LIBRARY, MAX_WARMUP_TEMPLATES, SLOTS, isWarmupTemplateLift } from '../../src/shared/gym';
import { MAX_ACTIVITY_SESSIONS_PER_DAY, MAX_KEPT_LIFTS, MAX_WATER_ENTRIES_PER_DAY } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { inProcessLocks } from '../helpers/locks';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const activity = TYPES.find((t) => t.name === 'activity-session')!;
const ACTIVITY = 'api::activity-session.activity-session';
const water = TYPES.find((t) => t.name === 'water-entry')!;
const WATER = 'api::water-entry.water-entry';
const KEPT = 'api::kept-lift.kept-lift';
/** Catalogue ids for the kept-lift races (gym.md "Kept lifts"); the catalogue's content must be on main. */
const LIFTS = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string }>).map((e) => e.id).filter((id) => !(SLOTS as readonly string[]).includes(id));
const WARMUP = 'api::warmup-template.warmup-template';
const ramp = [{ pct: 50, reps: 5 }];
/** Catalogue lifts a template can hold (external load, warmup-templates.md §1). */
const WEIGHTED = LIFTS.filter(isWarmupTemplateLift);
const template = (token: string, exerciseId: string) => request().post('/api/warmup-templates').set(as(token)).send({ data: { clientId: uuid(), exerciseId, sets: ramp } });
const keep = (token: string, exerciseId: string) => request().post('/api/kept-lifts').set(as(token)).send({ data: { clientId: uuid(), exerciseId, addedAt: new Date().toISOString() } });
const postgres = () => String((getStrapi().db as unknown as { dialect: { client: string } }).dialect.client) === 'postgres';
const onPostgres = (name: string, fn: () => Promise<void>, timeout?: number) =>
  it(
    name,
    async () => {
      if (!postgres()) return;
      await fn();
    },
    timeout
  );

type Knex = {
  raw(sql: string, b: unknown[]): { connection(c: unknown): Promise<{ rows: Array<Record<string, unknown>> }> };
  client: { acquireConnection(): Promise<unknown>; releaseConnection(c: unknown): Promise<void> };
};
const knexOf = () => getStrapi().db.connection as unknown as Knex;

/**
 * Whether `key` is free, asked from a connection of its own: it tries the advisory lock and, if it
 * got it, lets go at once. Unlike counting pg_locks, this sees only this key, so other test files
 * running against the same database can't disturb it (#341's first server-postgres run).
 */
const freeFromElsewhere = async (key: string): Promise<boolean> => {
  const knex = knexOf();
  const conn = await knex.client.acquireConnection();
  try {
    const res = await knex.raw('select pg_try_advisory_lock(hashtextextended(?, 0)) as got', [key]).connection(conn);
    const got = res.rows[0].got === true;
    if (got) await knex.raw('select pg_advisory_unlock(hashtextextended(?, 0))', [key]).connection(conn);
    return got;
  } finally {
    await knex.client.releaseConnection(conn);
  }
};

/** The backend pids holding `key`'s advisory lock (a 64-bit key: classid is its high half, objid its low). */
const holdersOf = async (key: string): Promise<number[]> => {
  const knex = knexOf();
  const conn = await knex.client.acquireConnection();
  try {
    const res = await knex
      .raw(
        "select pid from pg_locks where locktype = 'advisory' and granted and objsubid = 1 and ((classid::bigint << 32) | objid::bigint) = hashtextextended(?, 0)",
        [key]
      )
      .connection(conn);
    return res.rows.map((r) => Number(r.pid));
  } finally {
    await knex.client.releaseConnection(conn);
  }
};

beforeAll(async () => {
  await setupStrapi();
  inProcessLocks(false);
});
afterAll(async () => {
  inProcessLocks(true);
  await teardownStrapi();
});

const create = (token: string, data: Record<string, unknown>) => request().post(activity.path).set(as(token)).send({ data: { ...activity.input(), ...data } });

it(`the daily cap, with only the database lock: concurrent creates at ${MAX_ACTIVITY_SESSIONS_PER_DAY - 1} store exactly one more`, async () => {
  const user = await createUser({ role: 'Member' });
  const day = { localDate: '2026-11-25', startedAt: '2026-11-25T14:00:00.000Z', endedAt: '2026-11-25T14:40:00.000Z', pauses: [] };
  for (let i = 0; i < MAX_ACTIVITY_SESSIONS_PER_DAY - 1; i++) {
    await getStrapi()
      .documents(ACTIVITY as never)
      .create({ data: { ...activity.input(), ...day, owner: user.documentId } } as never);
  }
  const results = await Promise.all(Array.from({ length: 8 }, () => create(user.token, { ...day, clientId: uuid() })));
  expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400, 400, 400, 400, 400, 400]);
  expect(await getStrapi().db.query(ACTIVITY).count({ where: { owner: { documentId: user.documentId }, localDate: '2026-11-25', deletedAt: null } })).toBe(MAX_ACTIVITY_SESSIONS_PER_DAY);
});

onPostgres('the water cap, with only the database lock: a create waits while another holds its transaction open at the cap', async () => {
  // Concurrent creates rarely overlap in practice (QA 3 on #578), so force it: one create counts 99
  // and inserts inside a transaction held open; a second create, in a transaction of its own (as on
  // another instance), must wait for it and then see 100. Without the advisory lock it counts 99
  // too, and the day ends at 101.
  const user = await createUser({ role: 'Member' });
  const day = { localDate: '2026-11-26', loggedAt: '2026-11-26T15:00:00.000Z' };
  for (let i = 0; i < MAX_WATER_ENTRIES_PER_DAY - 1; i++) {
    await getStrapi()
      .documents(WATER as never)
      .create({ data: { ...water.input(), ...day, owner: user.documentId } } as never);
  }
  // The owner as a request sets it (the cap middleware reads `owner.set`), so these creates are capped
  const capped = () =>
    getStrapi()
      .documents(WATER as never)
      .create({ data: { ...water.input(), ...day, owner: { set: [{ documentId: user.documentId }] } } } as never);
  let letGo!: () => void;
  const held = new Promise<void>((resolve) => (letGo = resolve));
  let inserted!: () => void;
  const insertedYet = new Promise<void>((resolve) => (inserted = resolve));
  const first = getStrapi().db.transaction(async () => {
    await capped();
    inserted();
    await held;
  });
  await insertedYet;
  const second = getStrapi()
    .db.transaction(() => capped())
    .then(
      () => 'stored' as const,
      (error: { details?: { code?: string } }) => error.details?.code ?? String(error)
    );
  // With the lock the second is still waiting; without it, it has finished by now
  const early = await Promise.race([second.then(() => 'finished' as const), new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), 1500))]);
  letGo();
  await first;
  expect([early, await second]).toEqual(['waiting', 'too_many_water_entries']);
  expect(await getStrapi().db.query(WATER).count({ where: { owner: { documentId: user.documentId }, localDate: '2026-11-26', deletedAt: null } })).toBe(MAX_WATER_ENTRIES_PER_DAY);
}, 30000);

it('one live row per key, with only the database lock: concurrent creates of one hcRecordId store one', async () => {
  const user = await createUser({ role: 'Member' });
  const hcRecordId = `hc-${uuid()}`;
  const results = await Promise.all(Array.from({ length: 8 }, () => create(user.token, { source: 'health_connect', hcRecordId, clientId: uuid() })));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  expect(await getStrapi().db.query(ACTIVITY).count({ where: { hcRecordId, deletedAt: null } })).toBe(1);
});

it('kept lifts, with only the database lock: concurrent creates of one lift store one (one 201, the rest 409 already_exists)', async () => {
  const user = await createUser({ role: 'Member' });
  const results = await Promise.all(Array.from({ length: 8 }, () => keep(user.token, LIFTS[0])));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409).every((r) => r.body.error.details.code === 'already_exists')).toBe(true);
  expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  expect(await getStrapi().db.query(KEPT).count({ where: { owner: { documentId: user.documentId }, deletedAt: null } })).toBe(1);
});

it(`kept lifts, with only the database lock: concurrent creates at ${MAX_KEPT_LIFTS - 1} live leave exactly ${MAX_KEPT_LIFTS}`, async () => {
  const user = await createUser({ role: 'Member' });
  for (let i = 0; i < MAX_KEPT_LIFTS - 1; i++) expect((await keep(user.token, LIFTS[i])).status).toBe(201);
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => keep(user.token, LIFTS[MAX_KEPT_LIFTS - 1 + i])));
  expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400, 400, 400, 400]);
  expect(results.filter((r) => r.status === 400).every((r) => r.body.error.details.code === 'too_many_kept_lifts')).toBe(true);
  expect(await getStrapi().db.query(KEPT).count({ where: { owner: { documentId: user.documentId }, deletedAt: null } })).toBe(MAX_KEPT_LIFTS);
});

it('warm-up templates, with only the database lock: concurrent creates for one lift store one (one 201, the rest 409 already_exists)', async () => {
  const user = await createUser({ role: 'Member' });
  const results = await Promise.all(Array.from({ length: 8 }, () => template(user.token, WEIGHTED[0])));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  expect(results.filter((r) => r.status === 409).every((r) => r.body.error.details.code === 'already_exists')).toBe(true);
  expect(await getStrapi().db.query(WARMUP).count({ where: { owner: { documentId: user.documentId }, deletedAt: null } })).toBe(1);
});

it(`warm-up templates, with only the database lock: concurrent creates at ${MAX_WARMUP_TEMPLATES - 1} live leave exactly ${MAX_WARMUP_TEMPLATES}`, async () => {
  const user = await createUser({ role: 'Member' });
  // Fewer plan lifts than the cap exist today, so the rows below it are written straight to the table
  const { id } = (await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: user.documentId }, select: ['id'] })) as { id: number };
  for (let i = 0; i < MAX_WARMUP_TEMPLATES - 1; i++) await getStrapi().db.query(WARMUP).create({ data: { owner: id, clientId: uuid(), exerciseId: `filler-${i}`, sets: ramp } });
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => template(user.token, WEIGHTED[i])));
  expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400, 400, 400, 400]);
  expect(results.filter((r) => r.status === 400).every((r) => r.body.error.details.code === 'too_many_warmup_templates')).toBe(true);
  expect(await getStrapi().db.query(WARMUP).count({ where: { owner: { documentId: user.documentId }, deletedAt: null } })).toBe(MAX_WARMUP_TEMPLATES);
});

it('one gym default per owner, with only the database lock', async () => {
  const user = await createUser({ role: 'Member' });
  const gym = TYPES.find((t) => t.name === 'gym')!;
  const results = await Promise.all(Array.from({ length: 6 }, () => request().post(gym.path).set(as(user.token)).send({ data: { ...gym.input(), isDefault: true } })));
  expect(results.every((r) => r.status === 201)).toBe(true);
  expect(await getStrapi().db.query('api::gym.gym').count({ where: { owner: { documentId: user.documentId }, isDefault: true, deletedAt: null } })).toBe(1);
});

onPostgres('Postgres: sharedLockInTransaction holds the key on the transaction’s own connection until it ends', async () => {
  const key = `test:${uuid()}`;
  expect(await freeFromElsewhere(key)).toBe(true);
  let freeDuring: boolean | null = null;
  let holders: number[] = [];
  let txPid = -1;
  await getStrapi().db.transaction(async ({ trx }: { trx: never }) => {
    await sharedLockInTransaction(getStrapi(), trx, key);
    const pid = (await (getStrapi().db.connection.raw('select pg_backend_pid() as pid', []) as unknown as { transacting(t: unknown): Promise<{ rows: Array<{ pid: number }> }> }).transacting(trx)).rows[0].pid;
    txPid = Number(pid);
    freeDuring = await freeFromElsewhere(key);
    holders = await holdersOf(key);
  });
  // Held while the transaction ran, by the transaction's own backend, and by nothing else
  expect(freeDuring).toBe(false);
  expect(holders).toEqual([txPid]);
  // Released when it ended
  expect(await freeFromElsewhere(key)).toBe(true);
  expect(await holdersOf(key)).toEqual([]);
});

onPostgres('Postgres: withSharedLock holds the key across its body, frees it after, even when the body throws', async () => {
  const key = `test:${uuid()}`;
  let freeDuring: boolean | null = null;
  await withSharedLock(getStrapi(), key, async () => {
    freeDuring = await freeFromElsewhere(key);
  });
  expect(freeDuring).toBe(false);
  expect(await freeFromElsewhere(key)).toBe(true);
  const other = `test:${uuid()}`;
  await expect(
    withSharedLock(getStrapi(), other, async () => {
      expect(await freeFromElsewhere(other)).toBe(false);
      throw new Error('boom');
    })
  ).rejects.toThrow('boom');
  expect(await freeFromElsewhere(other)).toBe(true);
});

onPostgres('Postgres: two holders of one key run one after the other, never together', async () => {
  const key = `test:${uuid()}`;
  const order: string[] = [];
  const hold = (name: string) =>
    withSharedLock(getStrapi(), key, async () => {
      order.push(`${name}:in`);
      await new Promise((resolve) => setTimeout(resolve, 150));
      order.push(`${name}:out`);
    });
  await Promise.all([hold('a'), hold('b')]);
  expect([order.slice(0, 2), order.slice(2)].every(([i, o]) => i.split(':')[0] === o.split(':')[0])).toBe(true);
});

onPostgres(`Postgres: at most ${MAX_SESSION_LOCKS} session locks held at once on an instance, whatever the keys`, async () => {
  let running = 0;
  let most = 0;
  const hold = () =>
    withSharedLock(getStrapi(), `test:${uuid()}`, async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 80));
      running -= 1;
    });
  await Promise.all(Array.from({ length: 6 }, hold));
  expect(most).toBe(MAX_SESSION_LOCKS);
});

describe('limits every instance shares (lib/shared-attempts.ts)', () => {
  it('concurrent attempts on one key: exactly max pass, with only the database lock', async () => {
    const limiter = createSharedLimiter({ scope: `test-${uuid()}`, max: 5, windowMs: 60_000 }, createAttemptLimiter({ max: 5, windowMs: 60_000 }));
    const results = await Promise.all(Array.from({ length: 12 }, () => limiter.consume('user-1')));
    expect(results.filter(Boolean)).toHaveLength(5);
    expect(await limiter.blocked('user-1')).toBe(true);
    expect(await limiter.blocked('user-2')).toBe(false);
  });

  it('survives a restart: a new limiter on the same scope sees the old count; reset clears it', async () => {
    const scope = `test-${uuid()}`;
    const first = createSharedLimiter({ scope, max: 3, windowMs: 60_000 }, createAttemptLimiter({ max: 3, windowMs: 60_000 }));
    await first.fail('k');
    await first.fail('k');
    const second = createSharedLimiter({ scope, max: 3, windowMs: 60_000 }, createAttemptLimiter({ max: 3, windowMs: 60_000 }));
    expect(await second.count('k')).toBe(2);
    await second.reset('k');
    expect(await first.count('k')).toBe(0);
  });

  it('the window slides: attempts older than it don’t count, and the purge deletes them', async () => {
    const scope = `test-${uuid()}`;
    const limiter = createSharedLimiter({ scope, max: 2, windowMs: 1_000 }, createAttemptLimiter({ max: 2, windowMs: 1_000 }));
    const now = Date.now();
    await limiter.fail('k', now - 5_000);
    await limiter.fail('k', now - 4_000);
    expect(await limiter.blocked('k', now)).toBe(false);
    expect(await purgeAttempts(getStrapi(), now)).toBeGreaterThanOrEqual(2);
    expect(await getStrapi().db.query('api::attempt.attempt').count({ where: { scope } })).toBe(0);
  });

  it('keys are stored as a keyed hash, never as sent (and not as their plain SHA-256)', async () => {
    const scope = `test-${uuid()}`;
    const limiter = createSharedLimiter({ scope, max: 2, windowMs: 60_000 }, createAttemptLimiter({ max: 2, windowMs: 60_000 }));
    await limiter.fail('203.0.113.9');
    const rows = (await getStrapi().db.query('api::attempt.attempt').findMany({ where: { scope } })) as Array<{ keyHash: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0].keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain('203.0.113.9');
    expect(rows[0].keyHash).not.toBe(createHash('sha256').update('203.0.113.9', 'utf8').digest('hex'));
  });

  it('the connector’s rate store: max per window, then a Retry-After in seconds', async () => {
    const scope = `test-${uuid()}`;
    const verdicts = await Promise.all(Array.from({ length: 7 }, () => consumeRate(getStrapi(), scope, 'user-9', 3, 60_000)));
    expect(verdicts.filter((v) => v.ok)).toHaveLength(3);
    const refused = verdicts.find((v) => !v.ok) as { ok: false; retryAfter: number };
    expect(refused.retryAfter).toBeGreaterThanOrEqual(1);
    expect(refused.retryAfter).toBeLessThanOrEqual(60);
  });

  it('a Retry-After never passes the window, even when a stored attempt is later than this caller’s clock (QA 3 on #417)', async () => {
    const t0 = Date.now();
    const scope = `test-${uuid()}`;
    // Another caller (or instance) wrote these at t0 + 500 ms; this one reads the time as t0
    for (let i = 0; i < 3; i++) expect(await consumeRate(getStrapi(), scope, 'user-10', 3, 60_000, t0 + 500 + i)).toEqual({ ok: true });
    expect(await consumeRate(getStrapi(), scope, 'user-10', 3, 60_000, t0)).toEqual({ ok: false, retryAfter: 60 });
    const counter = `test-${uuid()}`;
    for (let i = 0; i < 2; i++) expect(await consumeCounter(getStrapi(), counter, 'user-10', 2, 10_000, t0 + 900)).toEqual({ ok: true });
    expect(await consumeCounter(getStrapi(), counter, 'user-10', 2, 10_000, t0 + 1)).toEqual({ ok: false, retryAfter: 10 });
  });

  it('a step-up is seen from the table, not this process’s memory, and cleared per user', async () => {
    const now = Date.now();
    const session = { id: `s-${uuid()}`, createdAt: new Date(now - FRESH_MS * 3) };
    await recordStepUp(session.id, 'user-a', now - 1_000);
    expect(await isFresh(session, now)).toBe(true);
    await clearStepUpsOf('user-b');
    expect(await isFresh(session, now)).toBe(true);
    await clearStepUpsOf('user-a');
    expect(await isFresh(session, now)).toBe(false);
  });
});

onPostgres('Postgres: slow model work never takes the slots an approval tap needs (a pool per purpose)', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Fill the model pool with holders that wait on the gate
  const slow = Array.from({ length: MAX_SESSION_LOCKS }, () => withSharedLock(getStrapi(), `test:${uuid()}`, () => gate, 'model'));
  await new Promise((resolve) => setTimeout(resolve, 50));
  // An auth holder still runs at once
  let ran = false;
  await withSharedLock(getStrapi(), `test:${uuid()}`, async () => {
    ran = true;
  });
  expect(ran).toBe(true);
  release();
  await Promise.all(slow);
});

onPostgres('Postgres: an auth holder waits at most AUTH_LOCK_WAIT_MS for a stuck key, then fails; the connection is reusable', async () => {
  const key = `test:${uuid()}`;
  // Hold the key from another connection, outside withSharedLock
  const knex = getStrapi().db.connection as unknown as { client: { acquireConnection(): Promise<unknown>; releaseConnection(c: unknown): Promise<void> }; raw(sql: string, b: unknown[]): { connection(c: unknown): Promise<unknown> } };
  const other = await knex.client.acquireConnection();
  await knex.raw('select pg_advisory_lock(hashtextextended(?, 0))', [key]).connection(other);
  const started = Date.now();
  await expect(withSharedLock(getStrapi(), key, async () => 'never')).rejects.toThrow();
  const waited = Date.now() - started;
  expect(waited).toBeGreaterThanOrEqual(AUTH_LOCK_WAIT_MS - 500);
  expect(waited).toBeLessThan(AUTH_LOCK_WAIT_MS + 5_000);
  await knex.raw('select pg_advisory_unlock(hashtextextended(?, 0))', [key]).connection(other);
  await knex.client.releaseConnection(other);
  // The timeout was reset: the next holder gets the now-free key
  expect(await withSharedLock(getStrapi(), key, async () => 'ok')).toBe('ok');
}, 30_000);

describe('the keyed hash (security on #341)', () => {
  const sha = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');

  it('a dedicated key: HMAC of “nokaru attempts v1” under the app keys, not the keys themselves', () => {
    const keys = getStrapi().config.get('server.app.keys') as string[];
    const expected = createHmac('sha256', keys.join(',')).update('nokaru attempts v1', 'utf8').digest();
    expect(attemptsKey().equals(expected)).toBe(true);
    expect(attemptsKey().toString('utf8')).not.toContain(keys[0]);
  });

  it('every stored key is keyed: IPs, emails, user ids and session ids; and the step-up subject', async () => {
    const scope = `test-${uuid()}`;
    const limiter = createSharedLimiter({ scope, max: 9, windowMs: 60_000 }, createAttemptLimiter({ max: 9, windowMs: 60_000 }));
    const values = ['203.0.113.9', 'someone@example.test', 'user-doc-id-1'];
    for (const v of values) await limiter.fail(v);
    const rows = (await getStrapi().db.query('api::attempt.attempt').findMany({ where: { scope } })) as Array<{ keyHash: string }>;
    expect(rows.map((r) => r.keyHash).sort()).toEqual(values.map(keyHashOf).sort());
    for (const v of values) expect(rows.map((r) => r.keyHash)).not.toContain(sha(v));
    const sessionId = `s-${uuid()}`;
    await recordStepUp(sessionId, 'user-doc-id-2');
    const step = (await getStrapi().db.query('api::attempt.attempt').findOne({ where: { scope: 'step-up', keyHash: keyHashOf(sessionId) } })) as { keyHash: string; subject: string };
    expect(step.subject).toBe(keyHashOf('user-doc-id-2'));
    expect(step.subject).not.toBe(sha('user-doc-id-2'));
    expect(step.keyHash).not.toBe(sha(sessionId));
  });

  it('fails closed with no app keys: an error, no fallback key, nothing cached', () => {
    const config = getStrapi().config;
    const keys = config.get('server.app.keys');
    resetAttemptsKey();
    try {
      config.set('server.app.keys', []);
      expect(() => attemptsKey()).toThrow(/app.keys/);
      expect(() => keyHashOf('203.0.113.9')).toThrow();
      config.set('server.app.keys', ['', '']);
      expect(() => attemptsKey()).toThrow();
    } finally {
      config.set('server.app.keys', keys);
      resetAttemptsKey();
    }
    expect(attemptsKey().length).toBe(32);
  });
});
