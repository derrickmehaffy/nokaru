/**
 * Change email (phase 4, P4-1) through the end-users plugin, as the app does it: the current address
 * approves, the new address confirms, the old address is told; other sessions end, this one stays.
 */
import { signJWT } from 'better-auth/crypto';
import { OPEN_IN_APP_PATH, OPEN_IN_APP_URL } from '../../src/lib/site';
import { emailCount, latestEmail } from '../helpers/mailbox';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, newAddress, TEST_PASSWORD } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

/** Where a browser ends up: follows the server's own redirects (paths on it), and answers the first address off it. */
const landing = async (path: string): Promise<string> => {
  let at = path;
  for (let hop = 0; hop < 5; hop += 1) {
    const res = await request().get(at);
    expect(res.status).toBe(302);
    const location = res.headers.location as string;
    if (!location.startsWith('/')) return location;
    at = location;
  }
  throw new Error('too many redirects');
};

/** An approval token signed as Better Auth signs it, already expired. */
const expiredApproval = async (email: string, updateTo: string) => {
  const secret = process.env.END_USERS_SECRET;
  if (!secret) throw new Error('END_USERS_SECRET is not set');
  return signJWT({ email: email.toLowerCase(), updateTo: updateTo.toLowerCase(), requestType: 'change-email-confirmation' }, secret, -60);
};

/** The verify-email link in the newest mail to `to`, as the app's App Link handler gets it. */
const linkIn = async (to: string, after: number) => {
  const mail = await latestEmail(to, { after });
  const link = mail.links.find((l) => l.includes('/verify-email'));
  if (!link) throw new Error(`no verify-email link in "${mail.subject}"`);
  return { mail, link: new URL(link), token: new URL(link).searchParams.get('token')! };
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

it('the approval link works once: a second tap is the expired-link answer and sends nothing (QA 1)', async () => {
  const user = await createUser({ role: 'Member' });
  const next = newAddress();
  const oldBefore = emailCount(user.email);
  expect((await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next })).status).toBe(200);
  const approve = await linkIn(user.email, oldBefore);

  expect((await request().get(`/api/auth/verify-email?token=${approve.token}`).set(as(user.token))).status).toBe(200);
  await latestEmail(next, { after: 0 });
  const sent = emailCount(next);

  const again = await request().get(`/api/auth/verify-email?token=${approve.token}`).set(as(user.token));
  expect(again.status).toBe(401);
  expect(again.body).toMatchObject({ code: 'TOKEN_EXPIRED' });
  // The same body as a link that really expired (Better Auth's own answer)
  const expired = await request().get(`/api/auth/verify-email?token=${await expiredApproval(user.email, next)}`).set(as(user.token));
  expect(expired.status).toBe(401);
  expect(again.body).toEqual(expired.body);
  const viaApp = await request().get(`/api/auth/verify-email?token=${approve.token}&callbackURL=/settings`).set(as(user.token));
  expect(viaApp.status).toBe(302);
  expect(viaApp.headers.location).toBe('/settings?error=TOKEN_EXPIRED');

  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(emailCount(next)).toBe(sent);

  // The first approval's confirmation still works
  const confirm = await linkIn(next, 0);
  expect((await request().get(`/api/auth/verify-email?token=${confirm.token}`).set(as(user.token))).status).toBe(200);
  const row = await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: user.documentId } });
  expect(row.email).toBe(next.toLowerCase());
});

it('a scanner or another user does not spend the link; the user\u2019s own tap still works once (PM)', async () => {
  const user = await createUser({ role: 'Member' });
  const stranger = await createUser({ role: 'Member' });
  const next = newAddress();
  const oldBefore = emailCount(user.email);
  await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next });
  const approve = await linkIn(user.email, oldBefore);
  const url = `/api/auth/verify-email?token=${approve.token}`;

  // A mail scanner or link preview: no session. Refused, nothing sent, nothing spent
  const scanner = await request().get(url);
  expect(scanner.status).toBe(401);
  expect(scanner.body).toMatchObject({ code: 'SIGN_IN_REQUIRED' });
  // Signed in as someone else: Better Auth's own answer, nothing spent
  const wrong = await request().get(url).set(as(stranger.token));
  expect(wrong.status).toBe(401);
  expect(wrong.body).toMatchObject({ code: 'INVALID_USER' });
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(emailCount(next)).toBe(0);

  // The user's own tap still works, once
  expect((await request().get(url).set(as(user.token))).status).toBe(200);
  await latestEmail(next, { after: 0 });
  const again = await request().get(url).set(as(user.token));
  expect(again.status).toBe(401);
  expect(again.body).toMatchObject({ code: 'TOKEN_EXPIRED' });
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(emailCount(next)).toBe(1);
});

it('a spent link stays spent: another spelling of the same token, or an untrusted callback, gets no redirect and no mail', async () => {
  const user = await createUser({ role: 'Member' });
  const next = newAddress();
  const oldBefore = emailCount(user.email);
  await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next });
  const { token } = await linkIn(user.email, oldBefore);
  expect((await request().get(`/api/auth/verify-email?token=${token}`).set(as(user.token))).status).toBe(200);
  await latestEmail(next, { after: 0 });

  // The signature's last base64url character carries two unused bits: change only those
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const i = ALPHABET.indexOf(token.slice(-1));
  const respelled = token.slice(0, -1) + ALPHABET[(i & ~3) | ((i + 1) & 3)];
  expect(respelled).not.toBe(token);
  const variant = await request().get(`/api/auth/verify-email?token=${respelled}`).set(as(user.token));
  // jose accepts the other spelling, so it's this hook that refuses it
  expect(variant.status).toBe(401);
  expect(variant.body).toMatchObject({ code: 'TOKEN_EXPIRED' });

  const offsite = await request().get(`/api/auth/verify-email?token=${token}&callbackURL=${encodeURIComponent('https://elsewhere.example/x')}`).set(as(user.token));
  expect(offsite.status).not.toBe(302);
  expect(offsite.headers.location).toBeUndefined();

  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(emailCount(next)).toBe(1);
});

it('taps at once: one goes on, the rest get the expired-link answer (Postgres: #337’s CI)', async () => {
  const user = await createUser({ role: 'Member' });
  const next = newAddress();
  const oldBefore = emailCount(user.email);
  await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next });
  const approve = await linkIn(user.email, oldBefore);
  const tap = () => request().get(`/api/auth/verify-email?token=${approve.token}`).set(as(user.token));
  const statuses = (await Promise.all(Array.from({ length: 5 }, tap))).map((r) => r.status).sort();
  expect(statuses).toEqual([200, 401, 401, 401, 401]);
  await latestEmail(next, { after: 0 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(emailCount(next)).toBe(1);
});

it('the approval link opened in a browser (no session) lands on the website\u2019s open-in-app page', async () => {
  const user = await createUser({ role: 'Member' });
  const next = newAddress();
  const oldBefore = emailCount(user.email);
  // An untrusted callback is refused by Better Auth's origin check, and nothing is mailed
  const offsite = await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next, callbackURL: 'https://elsewhere.example/x' });
  expect(offsite.status).toBe(403);
  expect(offsite.body).toMatchObject({ code: 'INVALID_CALLBACK_URL' });
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(emailCount(user.email)).toBe(oldBefore);
  // A trusted one is replaced: the link carries the API's own open-in-app path
  await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next, callbackURL: '/somewhere' });
  const approve = await linkIn(user.email, oldBefore);
  expect(approve.link.searchParams.get('callbackURL')).toBe(OPEN_IN_APP_PATH);

  // The link exactly as emailed, opened by a browser: to the path, and from there to the website's page
  expect(await landing(approve.link.pathname + approve.link.search)).toBe('https://nokaru.app/open-in-app/?error=SIGN_IN_REQUIRED');
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(emailCount(next)).toBe(0);

  // The app (token only, with its Bearer) still gets JSON, and the link wasn't spent by the browser
  const app = await request().get(`/api/auth/verify-email?token=${approve.token}`).set(as(user.token));
  expect(app.status).toBe(200);
  expect(app.body).toEqual({ status: true });
});

it('a link emailed before the path existed (callbackURL = the website\u2019s page) still lands there, through the API', async () => {
  const user = await createUser({ role: 'Member' });
  const next = newAddress();
  const oldBefore = emailCount(user.email);
  await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next });
  const approve = await linkIn(user.email, oldBefore);
  const old = new URL(approve.link.toString());
  old.searchParams.set('callbackURL', OPEN_IN_APP_URL);
  const browser = await request().get(old.pathname + old.search);
  expect(browser.status).toBe(302);
  expect(browser.headers.location).toBe(`${OPEN_IN_APP_PATH}?error=SIGN_IN_REQUIRED`);
  expect(await landing(old.pathname + old.search)).toBe('https://nokaru.app/open-in-app/?error=SIGN_IN_REQUIRED');
  // Any other website address is never redirected to: the plain refusal, as for any untrusted callback
  const elsewhere = new URL(approve.link.toString());
  elsewhere.searchParams.set('callbackURL', 'https://nokaru.app/somewhere-else/');
  const refused = await request().get(elsewhere.pathname + elsewhere.search);
  expect(refused.status).toBe(401);
  expect(refused.headers.location).toBeUndefined();
  // The app (token only) still works, once; then the old link is the expired one, still through the API
  expect((await request().get(`/api/auth/verify-email?token=${approve.token}`).set(as(user.token))).status).toBe(200);
  expect(await landing(old.pathname + old.search)).toBe('https://nokaru.app/open-in-app/?error=TOKEN_EXPIRED');
});

describe('the new address\u2019s link (step 3) works only in the app (PM)', () => {
  /** A change approved through the app: the user, the new address, and the step-3 link as emailed. */
  const approved = async () => {
    const user = await createUser({ role: 'Member' });
    const next = newAddress();
    const oldBefore = emailCount(user.email);
    await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next });
    const approve = await linkIn(user.email, oldBefore);
    expect((await request().get(`/api/auth/verify-email?token=${approve.token}`).set(as(user.token))).status).toBe(200);
    return { user, next, confirm: await linkIn(next, 0) };
  };
  const emailOf = async (documentId: string) => (await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId } })).email as string;

  it('opened in a browser (no session): to the open-in-app page, nothing changed, no cookie', async () => {
    const { user, confirm } = await approved();
    expect(confirm.link.searchParams.get('callbackURL')).toBe(OPEN_IN_APP_PATH);
    const sessionsBefore = await getStrapi().db.query('plugin::end-users.session').count({ where: { userId: user.documentId } });

    const browser = await request().get(confirm.link.pathname + confirm.link.search);
    expect(browser.status).toBe(302);
    expect(browser.headers.location).toBe(`${OPEN_IN_APP_PATH}?error=SIGN_IN_REQUIRED`);
    expect(await landing(confirm.link.pathname + confirm.link.search)).toBe('https://nokaru.app/open-in-app/?error=SIGN_IN_REQUIRED');
    expect(browser.headers['set-cookie']).toBeUndefined();
    expect(browser.headers['set-auth-token']).toBeUndefined();
    // As JSON too (no callback): the 401, and still nothing
    const bare = await request().get(`/api/auth/verify-email?token=${confirm.token}`);
    expect(bare.status).toBe(401);
    expect(bare.body).toMatchObject({ code: 'SIGN_IN_REQUIRED' });
    expect(bare.headers['set-cookie']).toBeUndefined();

    expect(await emailOf(user.documentId)).toBe(user.email.toLowerCase());
    expect(await getStrapi().db.query('plugin::end-users.session').count({ where: { userId: user.documentId } })).toBe(sessionsBefore);
  });

  it('another user\u2019s session: INVALID_USER, nothing changed or spent', async () => {
    const { user, confirm } = await approved();
    const stranger = await createUser({ role: 'Member' });
    const wrong = await request().get(`/api/auth/verify-email?token=${confirm.token}`).set(as(stranger.token));
    expect(wrong.status).toBe(401);
    expect(wrong.body).toMatchObject({ code: 'INVALID_USER' });
    expect(wrong.headers['set-cookie']).toBeUndefined();
    expect(await emailOf(user.documentId)).toBe(user.email.toLowerCase());
    expect(await emailOf(stranger.documentId)).toBe(stranger.email.toLowerCase());
  });

  it('the user through the app works after both refusals, once; a reuse is the expired link', async () => {
    const { user, next, confirm } = await approved();
    await request().get(confirm.link.pathname + confirm.link.search);
    await request().get(`/api/auth/verify-email?token=${confirm.token}`).set(as((await createUser({ role: 'Member' })).token));

    const app = await request().get(`/api/auth/verify-email?token=${confirm.token}`).set(as(user.token));
    expect(app.status).toBe(200);
    expect(app.body.status).toBe(true);
    expect(await emailOf(user.documentId)).toBe(next.toLowerCase());

    const again = await request().get(`/api/auth/verify-email?token=${confirm.token}`).set(as(user.token));
    expect(again.status).toBe(401);
    expect(again.body).toMatchObject({ code: 'TOKEN_EXPIRED' });
    const browserAgain = await request().get(confirm.link.pathname + confirm.link.search);
    expect(browserAgain.status).toBe(302);
    expect(browserAgain.headers.location).toBe(`${OPEN_IN_APP_PATH}?error=TOKEN_EXPIRED`);
    expect(await landing(confirm.link.pathname + confirm.link.search)).toBe('https://nokaru.app/open-in-app/?error=TOKEN_EXPIRED');
    expect(browserAgain.headers['set-cookie']).toBeUndefined();
  });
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
