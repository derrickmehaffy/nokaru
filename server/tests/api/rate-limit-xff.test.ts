import { newAddress, TEST_PASSWORD } from '../helpers/users';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';

/**
 * SEC-001: a spoofed X-Forwarded-For must not escape the auth rate limits. With the default
 * PROXY_MAX_IPS (1), the client address is the last entry: the one Strapi Cloud's edge appends.
 * Here the test plays that edge: it sends "<anything the client wrote>, <real client>".
 */
beforeAll(async () => {
  process.env.AUTH_RATE_LIMIT_ENABLED = 'true';
  delete process.env.PROXY_MAX_IPS;
  await setupStrapi();
});

afterAll(async () => {
  delete process.env.AUTH_RATE_LIMIT_ENABLED;
  await teardownStrapi();
});

const signUp = (xff: string) =>
  request().post('/api/auth/sign-up/email').set('X-Forwarded-For', xff).send({ name: 'Sam Sample', email: newAddress(), password: TEST_PASSWORD });

/** Sends up to `n` sign-ups and answers the statuses. */
const flood = async (n: number, xff: (i: number) => string) => {
  const statuses: number[] = [];
  for (let i = 0; i < n; i += 1) statuses.push((await signUp(xff(i))).status);
  return statuses;
};

it('changing only the leftmost (client-written) entry does not escape the limit', async () => {
  const statuses = await flood(8, (i) => `198.51.100.${i + 1}, 203.0.113.10`);
  expect(statuses[0]).toBe(200);
  expect(statuses).toContain(429);
});

it('the limit follows the real (rightmost) entry: another real client is not limited by the first', async () => {
  await flood(8, () => '203.0.113.20');
  const other = await signUp('198.51.100.99, 203.0.113.21');
  expect(other.status).toBe(200);
});

it('a single entry is read as the client too', async () => {
  const statuses = await flood(8, () => '203.0.113.30');
  expect(statuses).toContain(429);
});
