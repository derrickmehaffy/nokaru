/** Per-address limits on the calls that send an email (src/auth/email-send-limits.ts). */
import { normalizeAddress, perQuarterHour } from '../../src/auth/email-send-limits';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser, newAddress, TEST_PASSWORD } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const reset = (email: string) => request().post('/api/auth/request-password-reset').send({ email });
const otp = (email: string) => request().post('/api/auth/email-otp/send-verification-otp').send({ email, type: 'sign-in' });
const statuses = async (n: number, call: () => Promise<{ status: number }>) => {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await call()).status);
  return out;
};

describe('normalizeAddress', () => {
  it('trims and lower-cases, and keeps plus-addressing as it is', () => {
    expect(normalizeAddress('  Sam.Sample@Example.TEST ')).toBe('sam.sample@example.test');
    expect(normalizeAddress('sam+news@example.test')).toBe('sam+news@example.test');
    expect(normalizeAddress('sam+news@example.test')).not.toBe(normalizeAddress('sam@example.test'));
  });
});

it('3 resets per address in 15 minutes, then 429', async () => {
  const user = await createUser({ role: 'Member' });
  expect(await statuses(4, () => reset(user.email))).toEqual([200, 200, 200, 429]);
});

it('an address with no account gets the very same answers, 429 included (no enumeration)', async () => {
  const user = await createUser({ role: 'Member' });
  const nobody = newAddress();
  const known: Array<{ status: number; body: unknown }> = [];
  const unknown: Array<{ status: number; body: unknown }> = [];
  for (let i = 0; i < 4; i++) {
    const a = await reset(user.email);
    const b = await reset(nobody);
    known.push({ status: a.status, body: a.body });
    unknown.push({ status: b.status, body: b.body });
  }
  expect(unknown).toEqual(known);
  expect(known[3].status).toBe(429);
});

it('case and whitespace variants share one budget; a plus-address is its own', async () => {
  const base = newAddress();
  const [local, domain] = base.split('@');
  const variants = [base, base.toUpperCase(), `  ${base}  `];
  for (const v of variants) expect((await reset(v)).status).toBe(200);
  expect((await reset(`${local.toUpperCase()}@${domain}`)).status).toBe(429);
  expect((await reset(`${local}+other@${domain}`)).status).toBe(200);
});

it('each endpoint has its own budget: used-up resets still allow a sign-in code', async () => {
  const user = await createUser({ role: 'Member' });
  await statuses(3, () => reset(user.email));
  expect((await reset(user.email)).status).toBe(429);
  expect((await otp(user.email)).status).toBe(200);
});

it('10 per address per day, even spread out over the 15-minute windows', async () => {
  const user = await createUser({ role: 'Member' });
  const key = `/request-password-reset:${normalizeAddress(user.email)}`;
  const seen: number[] = [];
  for (let i = 0; i < 11; i++) {
    // A new 15-minute window every 3 calls, as if time passed
    if (i % 3 === 0) perQuarterHour.reset(key);
    seen.push((await reset(user.email)).status);
  }
  expect(seen.slice(0, 10).every((s) => s === 200)).toBe(true);
  expect(seen[10]).toBe(429);
});

it('sign-up is limited per address too; the answer stays the constant body until then', async () => {
  const email = newAddress();
  const signUp = () => request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email, password: TEST_PASSWORD });
  const results: Array<{ status: number; body: unknown }> = [];
  for (let i = 0; i < 4; i++) {
    const r = await signUp();
    results.push({ status: r.status, body: r.body });
  }
  expect(results.slice(0, 3)).toEqual(Array(3).fill({ status: 200, body: { status: true } }));
  expect(results[3].status).toBe(429);
});

it('a missing or non-string address is left to the endpoint (its own 400)', async () => {
  expect((await request().post('/api/auth/request-password-reset').send({})).status).toBe(400);
  expect((await request().post('/api/auth/request-password-reset').send({ email: 42 })).status).toBe(400);
});
