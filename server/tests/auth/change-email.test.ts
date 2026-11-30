/**
 * Change email (phase 4, P4-1) through the end-users plugin, as the app does it: the current address
 * approves, the new address confirms, the old address is told; other sessions end, this one stays.
 */
import { emailCount, latestEmail } from '../helpers/mailbox';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, newAddress, TEST_PASSWORD } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

/** The verify-email link in the newest mail to `to`, as the app's App Link handler gets it. */
const linkIn = async (to: string, after: number) => {
  const mail = await latestEmail(to, { after });
  const link = mail.links.find((l) => l.includes('/verify-email'));
  if (!link) throw new Error(`no verify-email link in "${mail.subject}"`);
  return { mail, token: new URL(link).searchParams.get('token')! };
};

it('current address approves, new address confirms, old address is told; other sessions end', async () => {
  const user = await createUser({ role: 'Member' });
  const other = (await request().post('/api/auth/sign-in/email').send({ email: user.email, password: TEST_PASSWORD })).headers['set-auth-token'];
  const next = newAddress();

  const oldBefore = emailCount(user.email);
  const ask = await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next });
  expect(ask.status).toBe(200);
  expect(ask.body).toEqual({ status: true });

  // 1. The current address gets the approval link; nothing goes to the new one yet
  const approve = await linkIn(user.email, oldBefore);
  expect(emailCount(next)).toBe(0);
  const approved = await request().get(`/api/auth/verify-email?token=${approve.token}`).set(as(user.token));
  expect(approved.status).toBe(200);

  // 2. The new address gets the confirmation link
  const confirm = await linkIn(next, 0);
  const oldBeforeConfirm = emailCount(user.email);
  const confirmed = await request().get(`/api/auth/verify-email?token=${confirm.token}`).set(as(user.token));
  expect(confirmed.status).toBe(200);

  // 3. Changed and verified; the old address is told; this session works, the other is gone
  const row = await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: user.documentId } });
  expect(row.email).toBe(next.toLowerCase());
  expect(row.emailVerified).toBe(true);
  const notice = await latestEmail(user.email, { after: oldBeforeConfirm });
  expect(notice.links.some((l) => l.includes('/verify-email'))).toBe(false);
  expect((await request().get('/api/me').set(as(user.token))).status).toBe(200);
  expect((await request().get('/api/me').set(as(other))).status).toBe(401);
});

it('an address that already has an account: the same answer, and no mail anywhere (no enumeration)', async () => {
  const user = await createUser({ role: 'Member' });
  const taken = await createUser({ role: 'Member' });
  const before = [emailCount(user.email), emailCount(taken.email)];
  const res = await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: taken.email });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: true });
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect([emailCount(user.email), emailCount(taken.email)]).toEqual(before);
});

it('signed out: 401', async () => {
  const res = await request().post('/api/auth/change-email').send({ newEmail: newAddress() });
  expect(res.status).toBe(401);
});
