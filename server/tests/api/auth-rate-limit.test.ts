/**
 * SEC-065 B: Better Auth's rate limits are counted in the shared attempts table under a keyed hash
 * (src/auth/rate-limit-storage.ts), never as the raw `<ip>|<path>`. Rate limiting is on for this file
 * only (the harness turns it off elsewhere).
 */
process.env.AUTH_RATE_LIMIT_ENABLED = 'true';

import { AUTH_RATE_SCOPE, authRateLimitStorage } from '../../src/auth/rate-limit-storage';
import { setInProcessLocks } from '../../src/lib/owner-lock';
import { consumeCounter, keyHashOf } from '../../src/lib/shared-attempts';
import { uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser } from '../helpers/users';

const ATTEMPT = 'api::attempt.attempt';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const rows = () => getStrapi().db.query(ATTEMPT).findMany({ where: { scope: AUTH_RATE_SCOPE } }) as Promise<Array<Record<string, unknown>>>;

describe('the counter: Better Auth’s semantics', () => {
  it('max per window, then refused with the seconds left; one row per key; quiet for a window starts again at 1', async () => {
    const key = `198.51.100.${Math.floor(Math.random() * 200)}|/test-${uuid()}`;
    const t0 = Date.now();
    for (let i = 0; i < 3; i++) expect(await consumeCounter(getStrapi(), AUTH_RATE_SCOPE, key, 3, 10_000, t0 + i)).toEqual({ ok: true });
    expect(await consumeCounter(getStrapi(), AUTH_RATE_SCOPE, key, 3, 10_000, t0 + 5_000)).toEqual({ ok: false, retryAfter: 6 }); // 5,002 ms left after the last counted request, rounded up as Better Auth does
    expect(await getStrapi().db.query(ATTEMPT).count({ where: { scope: AUTH_RATE_SCOPE, keyHash: keyHashOf(key) } })).toBe(1);
    // A refusal doesn't move the window; past it, the key starts again
    expect(await consumeCounter(getStrapi(), AUTH_RATE_SCOPE, key, 3, 10_000, t0 + 2 + 10_000)).toEqual({ ok: true });
    const row = await getStrapi().db.query(ATTEMPT).findOne({ where: { scope: AUTH_RATE_SCOPE, keyHash: keyHashOf(key) } });
    expect(row.count).toBe(1);
  });

  it('concurrent requests on one key, with only the database lock: exactly max allowed', async () => {
    const key = `203.0.113.${Math.floor(Math.random() * 200)}|/concurrent-${uuid()}`;
    setInProcessLocks(false);
    try {
      const results = await Promise.all(Array.from({ length: 10 }, () => authRateLimitStorage.consume(key, { window: 60, max: 3 })));
      expect(results.filter((r) => r.allowed)).toHaveLength(3);
      for (const r of results.filter((x) => !x.allowed)) expect(r.retryAfter).toBeGreaterThanOrEqual(1);
    } finally {
      setInProcessLocks(true);
    }
  });

  it('fails closed: when the count can’t be read or written, the request is refused for the rule’s window', async () => {
    const spy = jest.spyOn(getStrapi().db, 'transaction').mockRejectedValueOnce(new Error('db down') as never);
    try {
      expect(await authRateLimitStorage.consume(`192.0.2.1|/x-${uuid()}`, { window: 60, max: 100 })).toEqual({ allowed: false, retryAfter: 60 });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('through Better Auth', () => {
  it('sign-in attempts are limited (its own /sign-in rule), counted here, and no raw IP is stored anywhere', async () => {
    const user = await createUser({ role: 'Member' });
    const ip = '198.51.100.77';
    const attempt = () => request().post('/api/auth/sign-in/email').set('X-Forwarded-For', ip).send({ email: (user as { email: string }).email, password: `wrong-password-${uuid()}` });
    const before = (await rows()).length;
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await attempt()).status);
    expect(statuses).toContain(429);
    // Counted through this storage: the shared table gained the sign-in key's row (Better Auth's own
    // storage, memory in tests and the database in production, would leave it unchanged)
    const counted = await rows();
    expect(counted.length).toBeGreaterThan(before);
    for (const r of counted) expect(r.keyHash).toMatch(/^[0-9a-f]{64}$/);
    // Nothing in either table holds the address, or the 127.0.0.1 the test client really comes from
    const attempts = JSON.stringify(await getStrapi().db.query(ATTEMPT).findMany({}));
    const betterAuth = JSON.stringify(await getStrapi().db.query('plugin::end-users.rate-limit' as never).findMany({}));
    for (const text of [attempts, betterAuth]) {
      expect(text).not.toContain(ip);
      expect(text).not.toContain('127.0.0.1');
    }
    expect(await getStrapi().db.query('plugin::end-users.rate-limit' as never).count({})).toBe(0);
  });
});
