import { randomUUID } from 'node:crypto';

import { emailCount, latestEmail } from '../helpers/mailbox';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const PASSWORD = 'correct-horse-battery-1';

/** A fresh address per test, on a reserved domain: the fictional sample user. */
const newAddress = () => `sam.sample.${randomUUID().slice(0, 8)}@example.test`;

const signUp = (email: string, password = PASSWORD) =>
  request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email, password });

const signIn = (email: string, password = PASSWORD) =>
  request().post('/api/auth/sign-in/email').send({ email, password });

/** Follows the verification link in the newest email the way the app's App Link handler would. */
const verify = async (email: string) => {
  const mail = await latestEmail(email);
  const link = mail.links.find((l) => l.includes('/verify-email'));
  expect(link).toBeDefined();
  const url = new URL(link as string);
  return request().get(`${url.pathname}${url.search}`);
};

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

it('sign-up sends a verification email and the account cannot sign in until verified', async () => {
  const email = newAddress();

  const res = await signUp(email);
  expect(res.status).toBe(200);

  const mail = await latestEmail(email);
  expect(mail.links.some((l) => l.includes('/api/auth/verify-email?token='))).toBe(true);

  const blocked = await signIn(email);
  expect(blocked.status).toBe(403);
  expect(blocked.body.code).toBe('EMAIL_NOT_VERIFIED');
  expect(blocked.headers['set-auth-token']).toBeUndefined();
});

it('verified user signs in and receives a set-auth-token header', async () => {
  const email = newAddress();
  await signUp(email);
  const verified = await verify(email);
  expect([200, 302]).toContain(verified.status);

  const res = await signIn(email);
  expect(res.status).toBe(200);
  expect(typeof res.headers['set-auth-token']).toBe('string');
  expect(res.headers['set-auth-token'].length).toBeGreaterThan(20);
  expect(res.body.user.email).toBe(email);
});

it('Bearer token from set-auth-token authenticates get-session with no Origin header', async () => {
  const email = newAddress();
  await signUp(email);
  await verify(email);
  const token = (await signIn(email)).headers['set-auth-token'];

  const res = await request().get('/api/auth/get-session').set('Authorization', `Bearer ${token}`);
  expect(res.status).toBe(200);
  expect(res.body.user.email).toBe(email);
  expect(res.body.session).toBeTruthy();

  const out = await request().post('/api/auth/sign-out').set('Authorization', `Bearer ${token}`);
  expect(out.status).toBe(200);

  const after = await request().get('/api/auth/get-session').set('Authorization', `Bearer ${token}`);
  expect(after.body?.session ?? null).toBeNull();
});

it('email-otp: requested code arrives by email and signs the user in', async () => {
  const email = newAddress();
  await signUp(email);
  await verify(email);

  const before = emailCount(email);
  const sent = await request()
    .post('/api/auth/email-otp/send-verification-otp')
    .send({ email, type: 'sign-in' });
  expect(sent.status).toBe(200);

  const mail = await latestEmail(email, { after: before });
  const otp = mail.text.match(/\b\d{6}\b/)?.[0];
  expect(otp).toBeDefined();

  const res = await request().post('/api/auth/sign-in/email-otp').send({ email, otp });
  expect(res.status).toBe(200);
  expect(typeof res.headers['set-auth-token']).toBe('string');
});

it('password reset: request → email link token → reset → old password fails, new succeeds', async () => {
  const email = newAddress();
  await signUp(email);
  await verify(email);

  const oldToken = (await signIn(email)).headers['set-auth-token'];
  expect((await request().get('/api/auth/get-session').set('Authorization', `Bearer ${oldToken}`)).body?.session).toBeTruthy();

  const before = emailCount(email);
  const requested = await request()
    .post('/api/auth/request-password-reset')
    .send({ email });
  expect(requested.status).toBe(200);

  const mail = await latestEmail(email, { after: before });
  const link = mail.links.find((l) => l.includes('/reset-password/'));
  expect(link).toBeDefined();
  const token = new URL(link as string).pathname.split('/').pop() as string;
  expect(token.length).toBeGreaterThan(10);

  const newPassword = 'another-horse-battery-2';
  const reset = await request().post('/api/auth/reset-password').send({ token, newPassword });
  expect(reset.status).toBe(200);

  // Every session from before the reset is signed out
  const stale = await request().get('/api/auth/get-session').set('Authorization', `Bearer ${oldToken}`);
  expect(stale.status === 401 || (stale.status === 200 && stale.body === null)).toBe(true);

  expect((await signIn(email)).status).toBe(401);
  expect((await signIn(email, newPassword)).status).toBe(200);
});

describe('sign-up never tells whether an address has an account', () => {
  it('a new address and an existing one get byte-identical 200 bodies, with no token or cookie', async () => {
    const existing = newAddress();
    await signUp(existing);

    const fresh = await signUp(newAddress());
    const again = await signUp(existing, 'another-password-99');

    for (const res of [fresh, again]) {
      expect(res.status).toBe(200);
      expect(res.headers['set-auth-token']).toBeUndefined();
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    expect(fresh.text).toBe('{"status":true}');
    expect(again.text).toBe(fresh.text);
    expect(again.headers['content-type']).toBe(fresh.headers['content-type']);
  });

  it('a duplicate sign-up changes nothing: the original password still signs in, the new one does not', async () => {
    const email = newAddress();
    await signUp(email);
    await verify(email);
    const dup = await signUp(email, 'someone-elses-password-7');
    expect(dup.status).toBe(200);
    expect((await signIn(email)).status).toBe(200);
    expect((await signIn(email, 'someone-elses-password-7')).status).toBe(401);
  });

  it.each([
    '/api/auth/sign-up/email/',
    '/api/auth//sign-up/email',
    '/api/auth/Sign-Up/Email',
    '/api/auth/sign-up/%65mail',
    '/api/auth/sign-up/email?x=1',
  ])('no spelling of the path leaks a user: %s', async (path) => {
    const existing = newAddress();
    await signUp(existing);
    const res = await request().post(path).send({ name: 'Sam Sample', email: existing, password: PASSWORD });
    if (res.status === 200) expect(res.text).toBe('{"status":true}');
    expect(res.text).not.toMatch(/"user"/);
  });

  it('sign-up errors pass through unchanged', async () => {
    const weak = await signUp(newAddress(), 'short');
    expect(weak.status).toBe(400);
    expect(weak.body.code).toMatch(/PASSWORD_TOO_(SHORT|WEAK)/);
    const bad = await request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email: 'not-an-email', password: PASSWORD });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_ERROR');
  });

  it('records the timing of new vs existing sign-ups (reported, not asserted)', async () => {
    const existing = newAddress();
    await signUp(existing);
    const time = async (email: string) => {
      const t = process.hrtime.bigint();
      await signUp(email);
      return Number(process.hrtime.bigint() - t) / 1e6;
    };
    const fresh: number[] = [];
    const dup: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      fresh.push(await time(newAddress()));
      dup.push(await time(existing));
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    console.info(`[timing] sign-up median new ${median(fresh).toFixed(0)} ms, existing ${median(dup).toFixed(0)} ms`);
    expect(fresh.length).toBe(5);
  });
});
