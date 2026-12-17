/**
 * GET /api/links/open-in-app (src/api/links): the API's own address for the website's open-in-app
 * page, which auth flows send a browser to; and the origins Better Auth trusts.
 */
import { resolveServerOrigin } from '../../src/plugins/end-users/server/src/engine/better-auth/server-origin';
import { OPEN_IN_APP_URL } from '../../src/lib/site';
import { latestEmail } from '../helpers/mailbox';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TEST_PASSWORD, createUser } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const origin = () => new URL(resolveServerOrigin(getStrapi().config as never)).origin;

describe('GET /api/links/open-in-app', () => {
  it('redirects to the website’s page with no auth, not cached, no referrer', async () => {
    const res = await request().get('/api/links/open-in-app');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://nokaru.app/open-in-app/');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('passes on only an error that is a plain code; the target never comes from the request', async () => {
    expect((await request().get('/api/links/open-in-app?error=TOKEN_EXPIRED')).headers.location).toBe('https://nokaru.app/open-in-app/?error=TOKEN_EXPIRED');
    for (const query of [
      'error=%3Cscript%3E',
      'error=token_expired',
      `error=${'A'.repeat(65)}`,
      'error=A&error=B',
      'next=https://evil.example.test/',
      'callbackURL=https://evil.example.test/',
      'redirect=//evil.example.test',
    ]) {
      const res = await request().get(`/api/links/open-in-app?${query}`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('https://nokaru.app/open-in-app/');
    }
  });

  it('answers GET only', async () => {
    const res = await request().post('/api/links/open-in-app').send({});
    expect([404, 405]).toContain(res.status);
  });
});

describe('trusted origins are the server’s own and TRUSTED_ORIGINS', () => {
  it('a cookie request from an origin that isn’t listed is refused (INVALID_ORIGIN); from the server’s own it isn’t', async () => {
    const user = await createUser({ role: 'Member' });
    const signIn = (from: string) =>
      request().post('/api/auth/sign-in/email').set('Cookie', 'strapi.session_token=x').set('Origin', from).send({ email: user.email, password: TEST_PASSWORD });
    // https://nokaru.app is the web app's origin (web-session.md): its own rules are tests/api/web-session.test.ts
    for (const other of ['https://elsewhere.example.test', 'http://nokaru.app', 'https://www.nokaru.app', 'https://nokaru.app.example.test']) {
      const res = await signIn(other);
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: 'INVALID_ORIGIN' });
    }
    expect((await signIn(origin())).status).not.toBe(403);
  });
});

// QA 3 on #829: a sign-up verification link emailed before the open-in-app path existed carries
// callbackURL=https://nokaru.app/open-in-app/. It succeeds in a browser, so Better Auth's own origin
// check reads that callback: the /verify-email query hook maps it to the path, or it would be 403
describe('an old-format sign-up verification link', () => {
  it('verifies the address and lands on the website’s page through the API', async () => {
    const email = `sam.sample.${Math.random().toString(36).slice(2, 10)}@example.test`;
    expect((await request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email, password: TEST_PASSWORD })).status).toBe(200);
    const mail = await latestEmail(email);
    const link = new URL(mail.links.find((l) => l.includes('/verify-email')) as string);
    link.searchParams.set('callbackURL', OPEN_IN_APP_URL);
    const browser = await request().get(link.pathname + link.search);
    expect(browser.status).toBe(302);
    expect(browser.headers.location).toMatch(/^\/api\/links\/open-in-app(\?|$)/);
    const landed = await request().get(browser.headers.location as string);
    expect(landed.status).toBe(302);
    expect(landed.headers.location).toBe('https://nokaru.app/open-in-app/');
    // The address is verified: it can sign in
    expect((await request().post('/api/auth/sign-in/email').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  });
});
