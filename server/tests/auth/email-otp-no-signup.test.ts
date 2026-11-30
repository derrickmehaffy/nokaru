/**
 * SEC-057: an emailed sign-in code is never a way to create an account (emailOTP disableSignUp).
 * The app signs up with the form only; this was a passwordless sign-up path next to it, and every
 * request for a fresh address was a real send against the daily ceiling.
 */
import { everything } from '../../src/auth/email-send-limits';
import { emailCount, latestEmail } from '../helpers/mailbox';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser, newAddress } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const USER = 'plugin::end-users.user';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const send = (email: string, type: string) => request().post('/api/auth/email-otp/send-verification-otp').send({ email, type });

it('an unknown address: the same answer as a known one, no email, no ceiling used', async () => {
  const known = await createUser({ role: 'Member' });
  const unknown = newAddress();
  const ceiling = everything.count('all');
  const a = await send(unknown, 'sign-in');
  const b = await send(known.email, 'sign-in');
  expect({ status: a.status, body: a.body }).toEqual({ status: b.status, body: b.body });
  await sleep(300);
  expect(emailCount(unknown)).toBe(0);
  // Only the known address's code was a real send
  expect(everything.count('all')).toBe(ceiling + 1);
});

it('signing in with any code for an unknown address is INVALID_OTP and creates no user (and no welcome)', async () => {
  const unknown = newAddress();
  await send(unknown, 'sign-in');
  for (const otp of ['000000', '123456']) {
    const res = await request().post('/api/auth/sign-in/email-otp').send({ email: unknown, otp });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_OTP');
  }
  expect(await getStrapi().db.query(USER).findOne({ where: { email: unknown } })).toBeNull();
  await sleep(300);
  expect(emailCount(unknown)).toBe(0);
});

it('an existing user still signs in with an emailed code', async () => {
  const user = await createUser({ role: 'Member' });
  const before = emailCount(user.email);
  expect((await send(user.email, 'sign-in')).status).toBe(200);
  const otp = /\b(\d{6})\b/.exec((await latestEmail(user.email, { after: before })).text)![1];
  const res = await request().post('/api/auth/sign-in/email-otp').send({ email: user.email, otp });
  expect(res.status).toBe(200);
  expect(res.headers['set-auth-token']).toBeTruthy();
});

it('email-verification and forget-password codes are unaffected', async () => {
  const user = await createUser({ role: 'Member' });
  for (const type of ['email-verification', 'forget-password']) {
    const before = emailCount(user.email);
    expect((await send(user.email, type)).status).toBe(200);
    const mail = await latestEmail(user.email, { after: before });
    expect(mail.text).toMatch(/\b\d{6}\b/);
  }
  // An unknown address gets no code of those types either (unchanged)
  const unknown = newAddress();
  expect((await send(unknown, 'forget-password')).status).toBe(200);
  await sleep(300);
  expect(emailCount(unknown)).toBe(0);
});
