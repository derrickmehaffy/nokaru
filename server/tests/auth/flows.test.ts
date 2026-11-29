import { randomUUID } from 'node:crypto';

import { emailCount, latestEmail } from '../helpers/mailbox';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const PASSWORD = 'correct-horse-battery-1';

/** A fresh address per test, on a reserved domain: the fictional sample user. */
const newAddress = () => `sam.sample+${randomUUID().slice(0, 8)}@example.test`;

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

  expect((await signIn(email)).status).toBe(401);
  expect((await signIn(email, newPassword)).status).toBe(200);
});
