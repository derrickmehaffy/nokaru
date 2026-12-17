/**
 * GET /api/links/open-in-app (src/api/links): the API's own address for the website's open-in-app
 * page, which auth flows send a browser to. And the website isn't a trusted origin on its own.
 */
import { resolveServerOrigin } from '../../src/plugins/end-users/server/src/engine/better-auth/server-origin';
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

describe('the website isn’t a trusted origin for cookie requests', () => {
  it('a cookie POST from https://nokaru.app is refused (INVALID_ORIGIN); from the server’s own origin it isn’t', async () => {
    const user = await createUser({ role: 'Member' });
    const signIn = (from: string) =>
      request().post('/api/auth/sign-in/email').set('Cookie', 'strapi.session_token=x').set('Origin', from).send({ email: user.email, password: TEST_PASSWORD });
    const site = await signIn('https://nokaru.app');
    expect(site.status).toBe(403);
    expect(site.body).toMatchObject({ code: 'INVALID_ORIGIN' });
    for (const other of ['https://nokaru.app.evil.example.test', 'http://nokaru.app', 'https://www.nokaru.app']) {
      expect((await signIn(other)).status).toBe(403);
    }
    const own = await signIn(origin());
    expect(own.status).not.toBe(403);
  });
});
