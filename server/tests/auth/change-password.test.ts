/**
 * POST /api/auth/change-password, as the app uses it (docs/contracts/auth-endpoints.md, "Change
 * password"): a new token for the caller, every other session and connected app ended.
 */
import { connectedAppsRevokers } from '../../src/auth/account-security';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, TEST_PASSWORD } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const change = (token: string, body: object) => request().post('/api/auth/change-password').set(as(token)).send(body);
const NEW = 'brand-new-horse-battery-4';

it('answers a new token; the old token and every other session stop working; connected apps are revoked', async () => {
  const user = await createUser({ role: 'Member' });
  const other = (await request().post('/api/auth/sign-in/email').send({ email: user.email, password: TEST_PASSWORD })).headers['set-auth-token'];
  const revoked: string[] = [];
  const revoker = async (id: string) => {
    revoked.push(id);
  };
  connectedAppsRevokers.push(revoker);
  try {
    const res = await change(user.token, { currentPassword: TEST_PASSWORD, newPassword: NEW, revokeOtherSessions: false });
    expect(res.status).toBe(200);
    const token = res.headers['set-auth-token'];
    expect(token).toBeTruthy();
    expect(token).not.toBe(user.token);
    expect(res.body).toHaveProperty('user');
    expect((await request().get('/api/me').set(as(token))).status).toBe(200);
    expect((await request().get('/api/me').set(as(user.token))).status).toBe(401);
    // revokeOtherSessions: false is overridden: the others end anyway
    expect((await request().get('/api/me').set(as(other))).status).toBe(401);
    expect(revoked).toEqual([user.documentId]);
  } finally {
    connectedAppsRevokers.splice(connectedAppsRevokers.indexOf(revoker), 1);
  }
  const signIn = await request().post('/api/auth/sign-in/email').send({ email: user.email, password: NEW });
  expect(signIn.status).toBe(200);
});

it('errors: wrong current password, a new password the policy refuses, missing fields, signed out', async () => {
  const user = await createUser({ role: 'Member' });
  const wrong = await change(user.token, { currentPassword: 'not-it-12345', newPassword: NEW });
  expect(wrong.status).toBe(400);
  expect(wrong.body.code).toBe('INVALID_PASSWORD');
  const weak = await change(user.token, { currentPassword: TEST_PASSWORD, newPassword: 'short' });
  expect(weak.status).toBe(400);
  expect(weak.body.code).toBe('PASSWORD_TOO_WEAK');
  const missing = await change(user.token, { newPassword: NEW });
  expect(missing.status).toBe(400);
  expect(missing.body.code).toBe('VALIDATION_ERROR');
  const signedOut = await request().post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: NEW });
  expect(signedOut.status).toBe(401);
  expect(signedOut.body.code).toBe('UNAUTHORIZED');
  // Nothing changed
  expect((await request().get('/api/me').set(as(user.token))).status).toBe(200);
});

it('a 2FA user needs a session that passed the second factor (TWO_FACTOR_REQUIRED)', async () => {
  const user = await createUser({ role: 'Member' });
  await getStrapi().db.query('plugin::end-users.user').update({ where: { documentId: user.documentId }, data: { twoFactorEnabled: true } });
  const res = await change(user.token, { currentPassword: TEST_PASSWORD, newPassword: NEW });
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('TWO_FACTOR_REQUIRED');
});
