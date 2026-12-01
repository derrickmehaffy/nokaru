/**
 * SEC-064: the owner locks hold across instances. With the in-process queue turned off (as a second
 * instance would see it), only Postgres's advisory locks serialize the writers, so on server-postgres
 * these races prove them; on SQLite (one connection) they pass by construction. The pg_locks checks
 * run on Postgres only.
 */
import { createHash } from 'node:crypto';

import { createAttemptLimiter } from '../../src/lib/attempt-limiter';
import { MAX_SESSION_LOCKS, setInProcessLocks, sharedLockInTransaction, withSharedLock } from '../../src/lib/owner-lock';
import { consumeRate, createSharedLimiter, purgeAttempts } from '../../src/lib/shared-attempts';
import { FRESH_MS, clearStepUpsOf, isFresh, recordStepUp } from '../../src/lib/step-up';
import { MAX_ACTIVITY_SESSIONS_PER_DAY } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const activity = TYPES.find((t) => t.name === 'activity-session')!;
const ACTIVITY = 'api::activity-session.activity-session';
const postgres = () => String((getStrapi().db as unknown as { dialect: { client: string } }).dialect.client) === 'postgres';
const onPostgres = (name: string, fn: () => Promise<void>) => it(name, async () => {
  if (!postgres()) return;
  await fn();
});

/** Advisory locks held right now (any session), from a connection outside the lock. */
const advisoryHeld = async (): Promise<number> => {
  const res = (await getStrapi().db.connection.raw("select count(*)::int as n from pg_locks where locktype = 'advisory' and granted")) as { rows: Array<{ n: number }> };
  return res.rows[0].n;
};

beforeAll(async () => {
  await setupStrapi();
  setInProcessLocks(false);
});
afterAll(async () => {
  setInProcessLocks(true);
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

it('one live row per key, with only the database lock: concurrent creates of one hcRecordId store one', async () => {
  const user = await createUser({ role: 'Member' });
  const hcRecordId = `hc-${uuid()}`;
  const results = await Promise.all(Array.from({ length: 8 }, () => create(user.token, { source: 'health_connect', hcRecordId, clientId: uuid() })));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  expect(await getStrapi().db.query(ACTIVITY).count({ where: { hcRecordId, deletedAt: null } })).toBe(1);
});

it('one gym default per owner, with only the database lock', async () => {
  const user = await createUser({ role: 'Member' });
  const gym = TYPES.find((t) => t.name === 'gym')!;
  const results = await Promise.all(Array.from({ length: 6 }, () => request().post(gym.path).set(as(user.token)).send({ data: { ...gym.input(), isDefault: true } })));
  expect(results.every((r) => r.status === 201)).toBe(true);
  expect(await getStrapi().db.query('api::gym.gym').count({ where: { owner: { documentId: user.documentId }, isDefault: true, deletedAt: null } })).toBe(1);
});

onPostgres('Postgres: sharedLockInTransaction holds an advisory lock until the transaction ends', async () => {
  const before = await advisoryHeld();
  let during = -1;
  await getStrapi().db.transaction(async ({ trx }: { trx: never }) => {
    await sharedLockInTransaction(getStrapi(), trx, `test:${uuid()}`);
    during = await advisoryHeld();
  });
  expect(during).toBe(before + 1);
  expect(await advisoryHeld()).toBe(before);
});

onPostgres('Postgres: withSharedLock holds one across its body, frees it after, even when the body throws', async () => {
  const before = await advisoryHeld();
  let during = -1;
  await withSharedLock(getStrapi(), `test:${uuid()}`, async () => {
    during = await advisoryHeld();
  });
  expect(during).toBe(before + 1);
  expect(await advisoryHeld()).toBe(before);
  await expect(withSharedLock(getStrapi(), `test:${uuid()}`, async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
  expect(await advisoryHeld()).toBe(before);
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
