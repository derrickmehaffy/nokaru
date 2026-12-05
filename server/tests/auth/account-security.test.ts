/**
 * Phase 4 (P4-1) account security against the real end-users plugin: two-factor enrolment, the
 * sign-in challenge as the app makes it, the code required to turn it off, the email-code sign-in
 * refusal (SEC-041), sessions after enrolment (SEC-042), per-user limits (SEC-043) and trusted
 * devices (SEC-045). Sessions keeping no IP (SEC-046) is tests/auth/session-privacy.test.ts.
 */
import { base32Decode, connectedAppsRevokers, hotp, LOCKOUT, secondsLeft } from '../../src/auth/account-security';
import { routePath } from '../../src/middlewares/two-factor-required';
import { resolveServerOrigin } from '../../src/plugins/end-users/server/src/engine/better-auth/server-origin';
import { emailCount, latestEmail } from '../helpers/mailbox';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { totpCode } from '../helpers/totp';
import { as, createUser, TEST_PASSWORD } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const SESSION = 'plugin::end-users.session';
const TWO_FACTOR = 'plugin::end-users.two-factor';
const origin = () => new URL(resolveServerOrigin(getStrapi().config as never)).origin;
const engine = () => getStrapi().plugin('end-users').service('engine').get() as { createSession(userId: string, meta: object): Promise<{ token: string }> };
const rowOf = (bearer: string) => getStrapi().db.query(SESSION).findOne({ where: { token: bearer.split('.')[0] } });

/** The code for a time step offset from now (Better Auth accepts this period and one either side). */
const code = totpCode;

/** A Member with two-factor on: the token of the session the enrolment made, the URI and codes. */
const enrolled = async () => {
  const user = await createUser({ role: 'Member' });
  const mailed = emailCount(user.email);
  const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
  expect(enable.status).toBe(200);
  const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: await code(enable.body.totpURI) });
  expect(confirm.status).toBe(200);
  // The enrolment's own notice goes out after the commit: wait for it, so a test that counts the
  // mailbox afterwards doesn't count it (on Postgres it can land after the answer)
  await latestEmail(user.email, { after: mailed });
  return { ...user, before: user.token, token: confirm.headers['set-auth-token'] as string, totpURI: enable.body.totpURI as string, backupCodes: enable.body.backupCodes as string[] };
};

/** The sign-in as the app makes it: password, then the challenge cookie and its own server's Origin. */
const challenge = async (email: string) => {
  const signIn = await request().post('/api/auth/sign-in/email').send({ email, password: TEST_PASSWORD });
  // TOTP only (SEC-056): an emailed code is never offered
  expect(signIn.body).toEqual({ twoFactorRedirect: true, twoFactorMethods: ['totp'] });
  const cookie = ([] as string[]).concat(signIn.headers['set-cookie'] ?? []).find((c) => c.startsWith('strapi.two_factor='))!.split(';')[0];
  return (path: string, body: object) => request().post(`/api/auth/two-factor/${path}`).set('Cookie', cookie).set('Origin', origin()).send(body);
};

describe('routePath (fail closed)', () => {
  it('normalises case, slashes and encoding; refuses dot-segments and bad encoding', () => {
    expect(routePath('/API//Auth/Sign-Out/')).toBe('/api/auth/sign-out');
    expect(routePath('/api/%61uth/get-session')).toBe('/api/auth/get-session');
    expect(routePath('/api/auth/../me')).toBeNull();
    expect(routePath('/api/%2e%2e/me')).toBeNull();
    expect(routePath('/api/%E0%A4%A')).toBeNull();
    expect(routePath('/')).toBe('/');
  });
});

describe('TOTP helpers', () => {
  it('match RFC 6238 (SHA-1, step 1 of "12345678901234567890") and RFC 4648 base32', () => {
    expect(hotp('12345678901234567890', 1)).toBe('287082');
    expect(Buffer.from(base32Decode('GEZDGNBVGY3TQOJQ')).toString()).toBe('1234567890');
    expect(() => base32Decode('not base32!')).toThrow();
  });
});

describe('enrolment', () => {
  it('replaces the session and ends every other one (SEC-042); the new session passed the second factor', async () => {
    const user = await createUser({ role: 'Member' });
    const other = (await request().post('/api/auth/sign-in/email').send({ email: user.email, password: TEST_PASSWORD })).headers['set-auth-token'];
    const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
    expect(enable.body.backupCodes).toHaveLength(10);
    const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: await code(enable.body.totpURI) });
    const token = confirm.headers['set-auth-token'];
    expect(token).toBeTruthy();
    expect((await request().get('/api/me').set(as(token))).status).toBe(200);
    expect((await request().get('/api/me').set(as(user.token))).status).toBe(401);
    expect((await request().get('/api/me').set(as(other))).status).toBe(401);
    expect((await rowOf(token))?.twoFactorVerified).toBe(true);
  });

  it('is an authenticator app only: method otp is refused (decision 4)', async () => {
    const user = await createUser({ role: 'Member' });
    const res = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD, method: 'otp' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TOTP_ONLY');
  });
});

describe('sign-in with the second factor', () => {
  it('the app completes the challenge with the cookie and its server Origin; a backup code works once', async () => {
    const user = await enrolled();
    const verify = await challenge(user.email);
    const res = await verify('verify-backup-code', { code: user.backupCodes[0] });
    expect(res.status).toBe(200);
    expect((await rowOf(res.headers['set-auth-token']))?.twoFactorVerified).toBe(true);
    const again = await challenge(user.email);
    expect((await again('verify-backup-code', { code: user.backupCodes[0] })).status).toBe(401);
  });

  it('trustDevice is refused on every verify call (SEC-045)', async () => {
    const user = await enrolled();
    const verify = await challenge(user.email);
    for (const path of ['verify-totp', 'verify-backup-code']) {
      const res = await verify(path, { code: '000000', trustDevice: false });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('TRUST_DEVICE_NOT_SUPPORTED');
    }
  });

  it('an email-code sign-in of a 2FA user is refused after a valid code, and leaves no session (SEC-041a)', async () => {
    // No code is emailed to a 2FA account (src/emails/senders), so this one is asked for just
    // before enrolment: the refusal must hold even for a valid code
    const user = await createUser({ role: 'Member' });
    const before = emailCount(user.email);
    await request().post('/api/auth/email-otp/send-verification-otp').send({ email: user.email, type: 'sign-in' });
    const otp = /\b(\d{6})\b/.exec((await latestEmail(user.email, { after: before })).text)![1];
    const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
    const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: await code(enable.body.totpURI) });
    expect(confirm.status).toBe(200);
    const sessionsBefore = await getStrapi().db.query(SESSION).count({ where: { userId: user.documentId } });
    const res = await request().post('/api/auth/sign-in/email-otp').send({ email: user.email, otp });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PASSWORD_SIGN_IN_REQUIRED');
    if (res.headers['set-auth-token']) expect((await request().get('/api/me').set(as(res.headers['set-auth-token']))).status).toBe(401);
    expect(await getStrapi().db.query(SESSION).count({ where: { userId: user.documentId } })).toBe(sessionsBefore);
  });

  it('an email-code sign-in without two-factor still works', async () => {
    const user = await createUser({ role: 'Member' });
    const before = emailCount(user.email);
    await request().post('/api/auth/email-otp/send-verification-otp').send({ email: user.email, type: 'sign-in' });
    const otp = /\b(\d{6})\b/.exec((await latestEmail(user.email, { after: before })).text)![1];
    const res = await request().post('/api/auth/sign-in/email-otp').send({ email: user.email, otp });
    expect(res.status).toBe(200);
    expect((await request().get('/api/me').set(as(res.headers['set-auth-token']))).status).toBe(200);
  });
});

describe('a session that skipped the second factor (SEC-041b)', () => {
  it('is refused on the API with TWO_FACTOR_REQUIRED, but can still sign out', async () => {
    const user = await enrolled();
    const { token } = await engine().createSession(user.documentId, {});
    const me = await request().get('/api/me').set(as(token));
    expect(me.status).toBe(403);
    expect(me.body.error.details.code).toBe('TWO_FACTOR_REQUIRED');
    const content = await request().get('/api/weight-entries').set(as(token));
    expect(content.status).toBe(403);
    const auth = await request().post('/api/auth/change-email').set(as(token)).send({ newEmail: 'x@example.test' });
    expect(auth.status).toBe(403);
    expect(auth.body.code).toBe('TWO_FACTOR_REQUIRED');
    expect((await request().get('/api/auth/get-session').set(as(token))).status).toBe(200);
    expect((await request().post('/api/auth/sign-out').set(as(token))).status).toBe(200);
  });

  it('path tricks get the same answer: case, double slashes, encoding, a trailing slash', async () => {
    const user = await enrolled();
    const { token } = await engine().createSession(user.documentId, {});
    for (const path of ['/API/me', '/api//me', '/api/%6De', '/api/me/', '/Api/Auth/Change-Email']) {
      const res = await request().get(path).set(as(token));
      expect([403, 404, 405]).toContain(res.status);
      expect(res.status).not.toBe(200);
    }
    // An allowed endpoint must match exactly: a lookalike prefix is checked
    const lookalike = await request().post('/api/auth/sign-out-everywhere').set(as(token));
    expect(lookalike.status).toBe(403);
  });

    it('does not touch users without two-factor', async () => {
    const user = await createUser({ role: 'Member' });
    const { token } = await engine().createSession(user.documentId, {});
    expect((await request().get('/api/me').set(as(token))).status).toBe(200);
  });
});

describe('the two-step lockout says how long it lasts (retryAfter, seconds)', () => {
  it('secondsLeft: whole seconds rounded up, at least 1; null when not locked', () => {
    const now = Date.UTC(2026, 10, 30, 12);
    expect(secondsLeft(new Date(now + 900_000), now)).toBe(900);
    expect(secondsLeft(new Date(now + 1_200), now)).toBe(2);
    expect(secondsLeft(new Date(now + 1), now)).toBe(1);
    expect(secondsLeft(new Date(now), now)).toBeNull();
    expect(secondsLeft(new Date(now - 5_000), now)).toBeNull();
    expect(secondsLeft(null, now)).toBeNull();
    expect(secondsLeft('not a date', now)).toBeNull();
  });

  it('sign-in: after 10 wrong codes the next answer is 429 with the real wait, same body otherwise', async () => {
    const user = await enrolled();
    const good = new Set([await code(user.totpURI, -1), await code(user.totpURI), await code(user.totpURI, 1)]);
    const wrong = ['000000', '111111', '222222', '333333'].find((c) => !good.has(c))!;
    // Better Auth allows 5 tries per challenge, so sign in again every 5; the lockout counts across them
    let verify = await challenge(user.email);
    for (let i = 0; i < LOCKOUT.maxFailedAttempts; i++) {
      if (i > 0 && i % 5 === 0) verify = await challenge(user.email);
      expect((await verify('verify-totp', { code: wrong })).status).toBe(401);
    }
    verify = await challenge(user.email);
    const locked = await verify('verify-totp', { code: wrong });
    expect(locked.status).toBe(429);
    expect(Object.keys(locked.body).sort()).toEqual(['code', 'message', 'retryAfter']);
    expect(locked.body.code).toBe('ACCOUNT_TEMPORARILY_LOCKED');
    expect(locked.body.retryAfter).toBeGreaterThan(LOCKOUT.durationMs / 1000 - 30);
    expect(locked.body.retryAfter).toBeLessThanOrEqual(LOCKOUT.durationMs / 1000);
    // A backup code is refused the same way while locked
    expect((await verify('verify-backup-code', { code: user.backupCodes[0] })).body).toMatchObject({ code: 'ACCOUNT_TEMPORARILY_LOCKED', retryAfter: expect.any(Number) });
  });

  it('turning it off while locked: 429 with what is left of the lock', async () => {
    const user = await enrolled();
    await getStrapi().db.query(TWO_FACTOR).update({ where: { userId: user.documentId }, data: { lockedUntil: new Date(Date.now() + 120_000) } });
    const res = await request().post('/api/auth/two-factor/disable').set(as(user.token)).send({ password: TEST_PASSWORD, code: await code(user.totpURI, 1) });
    expect(res.status).toBe(429);
    expect(Object.keys(res.body).sort()).toEqual(['code', 'message', 'retryAfter']);
    expect(res.body.code).toBe('ACCOUNT_TEMPORARILY_LOCKED');
    expect(res.body.retryAfter).toBeGreaterThan(110);
    expect(res.body.retryAfter).toBeLessThanOrEqual(120);
  });
});

describe('turning two-factor off, and new backup codes: the password and a code (SEC-044)', () => {
  it('refuses a missing, empty, non-string or wrong code; a wrong one counts towards the lockout', async () => {
    const user = await enrolled();
    const disable = (body: object) => request().post('/api/auth/two-factor/disable').set(as(user.token)).send(body);
    for (const body of [{ password: TEST_PASSWORD }, { password: TEST_PASSWORD, code: '' }, { password: TEST_PASSWORD, code: 123456 }]) {
      const res = await disable(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('CODE_REQUIRED');
    }
    const wrong = await disable({ password: TEST_PASSWORD, code: '000000' === await code(user.totpURI, 1) ? '111111' : '000000' });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe('INVALID_CODE');
    expect((await getStrapi().db.query(TWO_FACTOR).findOne({ where: { userId: user.documentId } })).failedVerificationCount).toBe(1);
    expect((await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: user.documentId } })).twoFactorEnabled).toBe(true);
  });

  it('a backup code regenerates the codes once; the spent one no longer turns it off', async () => {
    const user = await enrolled();
    const regen = await request().post('/api/auth/two-factor/generate-backup-codes').set(as(user.token)).send({ password: TEST_PASSWORD, code: user.backupCodes[1] });
    expect(regen.status).toBe(200);
    expect(regen.body.backupCodes).toHaveLength(10);
    const reuse = await request().post('/api/auth/two-factor/disable').set(as(user.token)).send({ password: TEST_PASSWORD, code: user.backupCodes[1] });
    expect(reuse.status).toBe(403);
  });

  it('a fresh authenticator code turns it off once; the same code is not taken twice', async () => {
    const user = await enrolled();
    const next = await code(user.totpURI, 1); // enrolment took the current step
    const disable = await request().post('/api/auth/two-factor/disable').set(as(user.token)).send({ password: TEST_PASSWORD, code: next });
    expect(disable.status).toBe(200);
    // Turning it off rotates the session: a new token, the old one is gone (the app swaps)
    const rotated = disable.headers['set-auth-token'];
    expect(rotated).toBeTruthy();
    expect(rotated).not.toBe(user.token);
    expect((await request().get('/api/me').set(as(rotated))).status).toBe(200);
    expect((await request().get('/api/me').set(as(user.token))).status).toBe(401);
    expect((await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: user.documentId } })).twoFactorEnabled).toBe(false);
  });

  it('the wrong password is refused and does not spend the code: the same code then works', async () => {
    const user = await enrolled();
    const fresh = await code(user.totpURI, 1);
    const res = await request().post('/api/auth/two-factor/disable').set(as(user.token)).send({ password: 'not-the-password-9', code: fresh });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: user.documentId } })).twoFactorEnabled).toBe(true);
    const backup = await request().post('/api/auth/two-factor/generate-backup-codes').set(as(user.token)).send({ password: 'not-the-password-9', code: user.backupCodes[2] });
    expect(backup.status).toBeGreaterThanOrEqual(400);
    // Neither code was spent by the wrong password
    expect((await request().post('/api/auth/two-factor/disable').set(as(user.token)).send({ password: TEST_PASSWORD, code: user.backupCodes[2] })).status).toBe(200);
  });

  it('a wrong password with a valid authenticator code leaves that code usable', async () => {
    const user = await enrolled();
    const fresh = await code(user.totpURI, 1);
    await request().post('/api/auth/two-factor/disable').set(as(user.token)).send({ password: 'not-the-password-9', code: fresh });
    expect((await request().post('/api/auth/two-factor/disable').set(as(user.token)).send({ password: TEST_PASSWORD, code: fresh })).status).toBe(200);
  });
});

describe('connected apps are disconnected by enrolment and by a new password', () => {
  const revoked: string[] = [];
  const revoker = async (userId: string) => {
    revoked.push(userId);
  };
  beforeAll(() => connectedAppsRevokers.push(revoker));
  afterAll(() => connectedAppsRevokers.splice(connectedAppsRevokers.indexOf(revoker), 1));

  it('confirming enrolment calls the registered revokers', async () => {
    const user = await enrolled();
    expect(revoked).toContain(user.documentId);
  });

  it('changing the password calls them; a wrong current password does not', async () => {
    const user = await createUser({ role: 'Member' });
    const wrong = await request().post('/api/auth/change-password').set(as(user.token)).send({ currentPassword: 'not-it-9', newPassword: 'another-horse-battery-2' });
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    expect(revoked).not.toContain(user.documentId);
    const ok = await request().post('/api/auth/change-password').set(as(user.token)).send({ currentPassword: TEST_PASSWORD, newPassword: 'another-horse-battery-2' });
    expect(ok.status).toBe(200);
    expect(revoked).toContain(user.documentId);
  });

  it('a password reset by email calls them', async () => {
    const user = await createUser({ role: 'Member' });
    const before = emailCount(user.email);
    await request().post('/api/auth/request-password-reset').send({ email: user.email });
    const link = (await latestEmail(user.email, { after: before })).links.find((l) => l.includes('/reset-password/'))!;
    const token = new URL(link).pathname.split('/').pop()!;
    const reset = await request().post('/api/auth/reset-password').send({ token, newPassword: 'reset-horse-battery-3' });
    expect(reset.status).toBe(200);
    expect(revoked).toContain(user.documentId);
  });
});

describe('per-user hourly limits (SEC-043)', () => {
  it('change-email: 5 per hour per user, then 429; another user is not affected', async () => {
    const a = await createUser({ role: 'Member' });
    const b = await createUser({ role: 'Member' });
    const ask = (token: string, n: number) => request().post('/api/auth/change-email').set(as(token)).send({ newEmail: `moved+${n}-${Date.now()}@example.test` });
    for (let n = 0; n < 5; n++) expect((await ask(a.token, n)).status).toBe(200);
    const sixth = await ask(a.token, 6);
    expect(sixth.status).toBe(429);
    expect(sixth.body.code).toBe('TOO_MANY_ATTEMPTS');
    expect((await ask(b.token, 0)).status).toBe(200);
  });

  it('the limit is per endpoint: a used-up change-email budget does not block two-factor', async () => {
    const user = await createUser({ role: 'Member' });
    for (let n = 0; n < 5; n++) {
      await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: `budget+${n}-${Date.now()}@example.test` });
    }
    expect((await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: `budget-x-${Date.now()}@example.test` })).status).toBe(429);
    expect((await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD })).status).toBe(200);
  });

});

describe('settings pinned at start', () => {
  it('two-factor is on as a method, and only a verified address can be changed', async () => {
    const settings = await getStrapi().plugin('end-users').service('settings').get();
    expect(settings.methods.twoFactor).toBe(true);
    expect(settings.account.allowUnverifiedEmailChange).toBe(false);
  });
});

describe('SEC-056: no emailed two-factor codes', () => {
  const refusedBoth = async (call: (path: string, body: object) => Promise<{ status: number; body: { code?: string } }>, email: string) => {
    const before = emailCount(email);
    for (const [path, body] of [['send-otp', {}], ['verify-otp', { code: '123456' }]] as const) {
      const res = await call(path, body);
      expect([path, res.status, res.body.code]).toEqual([path, 400, 'TOTP_ONLY']);
    }
    expect(emailCount(email)).toBe(before);
  };

  it('a full (second-factor) session is refused on send-otp and verify-otp, and no email is sent', async () => {
    const user = await enrolled();
    await refusedBoth((path, body) => request().post(`/api/auth/two-factor/${path}`).set(as(user.token)).send(body), user.email);
  });

  it('a session that skipped the second factor is refused the same way', async () => {
    const user = await enrolled();
    const { token } = await engine().createSession(user.documentId, {});
    await refusedBoth((path, body) => request().post(`/api/auth/two-factor/${path}`).set(as(token)).send(body), user.email);
  });

  it('mid sign-in, with the challenge cookie, nothing is sent either (end-users refuses first)', async () => {
    const user = await enrolled();
    const call = await challenge(user.email);
    const before = emailCount(user.email);
    for (const [path, body] of [['send-otp', {}], ['verify-otp', { code: '123456' }]] as const) {
      const res = await call(path, body);
      expect([path, res.status >= 400]).toEqual([path, true]);
      expect(['TOTP_ONLY', 'TWO_FACTOR_REQUIRED']).toContain(res.body.code);
    }
    expect(emailCount(user.email)).toBe(before);
  });
});
