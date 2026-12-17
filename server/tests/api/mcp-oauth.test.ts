import { createHash, randomBytes } from 'node:crypto';

import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { totpCode } from '../helpers/totp';
import { TEST_PASSWORD, as, createUser } from '../helpers/users';

const HOST = 'localhost:1337';
const ORIGIN = `http://${HOST}`;
const BASE = '/api/fitness';
const RESOURCE = `${ORIGIN}${BASE}/mcp`;
const CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

const get = (path: string) => request().get(path).set('Host', HOST);
const post = (path: string) => request().post(path).set('Host', HOST);

let member: { email: string; documentId: string };
let pending: { email: string };
let fetches = 0;

beforeAll(async () => {
  await setupStrapi();
  // The flows below make far more than 30 OAuth calls a minute from one address
  getStrapi().config.set('plugin::end-users-mcp.oauthRateLimitPerMinute', 100_000);
  getStrapi().config.set('plugin::end-users-mcp.signInRateLimitPerMinute', 100_000);
  member = await createUser({ role: 'Member' });
  pending = await createUser({ role: 'Pending' });
  const clients = getStrapi().plugin('end-users-mcp').service('clients');
  clients.transport = {
    lookup: async () => [{ address: '160.79.104.10', family: 4 }],
    get: async () => {
      fetches += 1;
      return {
        status: 200,
        headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
        body: JSON.stringify({ client_id: CLIENT_ID, client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }),
      };
    },
  };
});

afterAll(async () => {
  await teardownStrapi();
});

/** Cookies kept across requests, by name. */
class Jar {
  private cookies = new Map<string, string>();
  take<T extends { headers: Record<string, unknown> }>(res: T): T {
    const set = res.headers['set-cookie'];
    for (const line of (Array.isArray(set) ? set : set ? [set] : []) as string[]) {
      const [pair] = line.split(';');
      const at = pair.indexOf('=');
      this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return res;
  }
  get header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

const authorizeParams = (challenge: string, over: Record<string, string | undefined> = {}) => {
  const p: Record<string, string | undefined> = {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: RESOURCE,
    scope: 'nokaru.read offline_access',
    state: 'st-123',
    ...over,
  };
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as Record<string, string>;
};

const csrfOf = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] as string;

/** Signs in on the authorize page and lands on the consent screen. Answers the jar, the consent HTML and the params. */
async function toConsent(email: string, params: Record<string, string>) {
  const jar = new Jar();
  const first = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(params)}`));
  expect(first.status).toBe(200);
  expect(first.text).toContain('Sign in');
  const signIn = jar.take(
    await post(`${BASE}/authorize/sign-in`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(first.text), email, password: TEST_PASSWORD })
  );
  expect(signIn.status).toBe(303);
  const consent = jar.take(await get(signIn.headers.location).set('Cookie', jar.header));
  return { jar, consent };
}

describe('the connector pages in a real browser: Referrer-Policy same-origin, so form POSTs carry the page\u2019s Origin', () => {
  it('every page sends same-origin, as a header and as the meta tag (never no-referrer)', async () => {
    const { challenge } = pkce();
    const params = authorizeParams(challenge);
    const jar = new Jar();
    const signInPage = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(params)}`));
    const errorPage = await get(`${BASE}/authorize?${new URLSearchParams({ ...params, redirect_uri: 'https://evil.example.test/cb' })}`);
    for (const res of [signInPage, errorPage]) {
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['referrer-policy']).toBe('same-origin');
      expect(res.text).toContain('<meta name="referrer" content="same-origin">');
      expect(res.text).not.toContain('no-referrer');
    }
  });

  it('the sign-in form POST with the page\u2019s own Origin passes; Origin: null is still refused', async () => {
    const { challenge } = pkce();
    const params = authorizeParams(challenge);
    const jar = new Jar();
    const first = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(params)}`));
    const form = { ...params, csrf: csrfOf(first.text), email: member.email, password: TEST_PASSWORD };
    // What a no-referrer page made the browser send: refused, and stays refused
    const nul = await post(`${BASE}/authorize/sign-in`).set('Cookie', jar.header).set('Origin', 'null').type('form').send(form);
    expect(nul.status).toBe(403);
    expect(nul.body).toEqual({ error: 'forbidden', error_description: 'Origin not allowed' });
    // What a same-origin page makes it send: on to the consent step
    const ok = await post(`${BASE}/authorize/sign-in`).set('Cookie', jar.header).set('Origin', ORIGIN).type('form').send(form);
    expect(ok.status).toBe(303);
    expect(ok.headers.location).toContain(`${BASE}/authorize`);
  });
});

/** The whole flow: consent allowed, code exchanged. Answers the token response. */
async function connect(over: { params?: Record<string, string | undefined>; healthConnect?: boolean } = {}) {
  const { verifier, challenge } = pkce();
  const params = authorizeParams(challenge, over.params);
  const { jar, consent } = await toConsent(member.email, params);
  expect(consent.status).toBe(200);
  const allow = await post(`${BASE}/authorize/consent`)
    .set('Cookie', jar.header)
    .type('form')
    .send({ ...params, csrf: csrfOf(consent.text), decision: 'allow', ...(over.healthConnect ? { include_health_connect: '1' } : {}) });
  expect(allow.status).toBe(302);
  const back = new URL(allow.headers.location);
  const token = await post(`${BASE}/token`).type('form').send({ grant_type: 'authorization_code', code: back.searchParams.get('code'), client_id: params.client_id, redirect_uri: params.redirect_uri, code_verifier: verifier, resource: RESOURCE });
  return { back, token, verifier, params };
}

describe('the authorization flow with a client ID metadata document', () => {
  it('sign-in, consent, code, tokens; the access token opens the MCP endpoint', async () => {
    const { back, token } = await connect();
    expect(`${back.origin}${back.pathname}`).toBe(CALLBACK);
    expect(back.searchParams.get('state')).toBe('st-123');
    expect(back.searchParams.get('iss')).toBe(ORIGIN);
    expect(token.status).toBe(200);
    expect(token.headers['cache-control']).toBe('no-store');
    // mcp-one-connector.md §2: the plain consent grants both scopes (levels decide each call), plus offline_access when asked
    expect(token.body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'nokaru.read nokaru.write offline_access' });
    expect(token.body.refresh_token).toEqual(expect.any(String));
    const mcp = await post(`${BASE}/mcp`).set('Authorization', `Bearer ${token.body.access_token}`).send({});
    expect([401, 403]).not.toContain(mcp.status);
  });

  it('the consent screen names the client by its client_id host and the redirect host; no loopback warning', async () => {
    const { consent } = await toConsent(member.email, authorizeParams(pkce().challenge));
    expect(consent.text).toContain('Connect Claude to Nokaru');
    expect(consent.text).toContain('It calls itself “Claude”.');
    expect(consent.text).toContain('Access is sent back to claude.ai.');
    expect(consent.text).not.toContain('Any app on this computer');
    expect(consent.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(consent.headers['content-security-policy']).toMatch(/form-action 'self' https:\/\/claude\.ai/);
    expect(consent.headers['x-frame-options']).toBe('DENY');
    expect(consent.text).not.toMatch(/<script/);
    // The plain screen (mcp-one-connector.md §2): no choices on it at all, Health Connect stays off until the app's toggle
    expect(consent.text).not.toMatch(/<input type="(checkbox|radio)"/);
    expect(consent.text).toContain('stay off until you turn on the Health Connect toggle in the app');
  });

  it('the metadata document is cached: a second authorize does not fetch again', async () => {
    const before = fetches;
    await get(`${BASE}/authorize?${new URLSearchParams(authorizeParams(pkce().challenge))}`);
    expect(fetches).toBe(before);
  });

  it('consent is per client: Health Connect stays off even when the form ticks it, and a deny goes back with access_denied and iss', async () => {
    await connect({ healthConnect: true });
    const grants = await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').findMany({ where: { clientId: CLIENT_ID } });
    expect(grants).toHaveLength(1);
    // mcp-one-connector.md §2: a ticked include_health_connect is ignored; only the app's toggle turns it on
    expect(grants[0].includeHealthConnect).toBe(false);
    expect(grants[0].areas).toMatchObject({ health_connect: 'none' });

    const params = authorizeParams(pkce().challenge);
    const { jar, consent } = await toConsent(member.email, params);
    const deny = await post(`${BASE}/authorize/consent`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(consent.text), decision: 'deny' });
    const back = new URL(deny.headers.location);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('iss')).toBe(ORIGIN);
    expect(back.searchParams.get('code')).toBeNull();
  });

  it('a Pending user cannot grant access', async () => {
    const { consent } = await toConsent(pending.email, authorizeParams(pkce().challenge));
    expect(consent.status).toBe(403);
    expect(consent.text).toContain('waiting for approval');
  });

  it('a wrong password shows a generic error', async () => {
    const params = authorizeParams(pkce().challenge);
    const jar = new Jar();
    const first = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(params)}`));
    const res = await post(`${BASE}/authorize/sign-in`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(first.text), email: member.email, password: 'wrong-password-123' });
    expect(res.status).toBe(400);
    expect(res.text).toContain('Email or password is incorrect.');
  });

  describe('an account with two-step sign-in', () => {
    const totp = totpCode;
    const enrolled = async () => {
      const user = await createUser({ role: 'Member' });
      const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
      expect(enable.status).toBe(200);
      const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: await totp(enable.body.totpURI) });
      expect(confirm.status).toBe(200);
      return { ...user, totpURI: enable.body.totpURI as string, backupCodes: enable.body.backupCodes as string[] };
    };
    /** The password step: answers the jar (with the challenge cookie), the code page and the params. */
    const toCode = async (email: string) => {
      const params = authorizeParams(pkce().challenge);
      const jar = new Jar();
      const first = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(params)}`));
      const page = jar.take(await post(`${BASE}/authorize/sign-in`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(first.text), email, password: TEST_PASSWORD }));
      return { jar, page, params };
    };

    it('asks for the authenticator code, then shows the consent screen', async () => {
      const user = await enrolled();
      const { jar, page, params } = await toCode(user.email);
      expect(page.status).toBe(200);
      expect(page.text).toContain('Enter your sign-in code');
      expect(page.headers.location).toBeUndefined();
      expect(jar.header).toContain('two_factor');
      const ok = jar.take(
        await post(`${BASE}/authorize/two-factor`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(page.text), method: 'totp', code: await totp(user.totpURI, 1) })
      );
      expect(ok.status).toBe(303);
      const consent = await get(ok.headers.location).set('Cookie', jar.header);
      expect(consent.status).toBe(200);
      expect(consent.text).toContain('Connect Claude to Nokaru');
    });

    it('a wrong code shows the code page again with an error, and no session', async () => {
      const user = await enrolled();
      const { jar, page, params } = await toCode(user.email);
      const wrong = String((Number(await totp(user.totpURI, 1)) + 1) % 1_000_000).padStart(6, '0');
      const res = jar.take(await post(`${BASE}/authorize/two-factor`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(page.text), method: 'totp', code: wrong }));
      expect(res.status).toBe(400);
      expect(res.text).toContain('That code didn’t work');
      const again = await get(`${BASE}/authorize?${new URLSearchParams(params)}`).set('Cookie', jar.header);
      expect(again.text).toContain('Sign in');
      expect(again.text).not.toContain('Connect Claude to Nokaru');
    });

    it('a backup code works once, from the backup page', async () => {
      const user = await enrolled();
      const { jar, page, params } = await toCode(user.email);
      const link = /href="([^"]*method=backup[^"]*)"/.exec(page.text)![1].replace(/&amp;/g, '&');
      const backupPage = jar.take(await get(link).set('Cookie', jar.header));
      expect(backupPage.text).toContain('Enter one of your backup codes');
      const ok = jar.take(
        await post(`${BASE}/authorize/two-factor`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(backupPage.text), method: 'backup', code: user.backupCodes[0] })
      );
      expect(ok.status).toBe(303);
      const second = await toCode(user.email);
      const reused = await post(`${BASE}/authorize/two-factor`)
        .set('Cookie', second.jar.header)
        .type('form')
        .send({ ...second.params, csrf: csrfOf(second.page.text), method: 'backup', code: user.backupCodes[0] });
      expect(reused.status).toBe(400);
    });

    it('a session that skipped the second factor gets the sign-in page with a two-step notice, never consent', async () => {
      const user = await createUser({ role: 'Member' });
      const params = authorizeParams(pkce().challenge);
      const { jar } = await toConsent(user.email, params);
      // Two-step sign-in turned on after this password-only session was made
      await getStrapi().db.query('plugin::end-users.user').update({ where: { documentId: user.documentId }, data: { twoFactorEnabled: true } });
      const res = await get(`${BASE}/authorize?${new URLSearchParams(params)}`).set('Cookie', jar.header);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.text).toContain('Two-step sign-in is on for this account. Sign in again');
      expect(res.text).not.toContain('Connect Claude to Nokaru');
      // Posting the consent form anyway gives no code
      const allow = await post(`${BASE}/authorize/consent`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(res.text), decision: 'allow' });
      expect(allow.headers.location ?? '').not.toContain('code=');
    });
  });

  it('a form without the CSRF cookie is refused', async () => {
    const params = authorizeParams(pkce().challenge);
    const res = await post(`${BASE}/authorize/sign-in`).type('form').send({ ...params, csrf: 'x'.repeat(43), email: member.email, password: TEST_PASSWORD });
    expect(res.status).toBe(403);
  });
});

describe('authorize request errors', () => {
  it('an unknown client or an unregistered redirect gets a page, never a redirect', async () => {
    for (const over of [{ client_id: 'https://evil.example.test/client' }, { client_id: 'dcr_unknown' }, { redirect_uri: 'https://evil.example.test/cb' }]) {
      const res = await get(`${BASE}/authorize?${new URLSearchParams(authorizeParams(pkce().challenge, over))}`);
      expect(res.status).toBe(400);
      expect(res.headers.location).toBeUndefined();
    }
  });

  it.each<[string, Record<string, string | undefined>, string]>([
    ['no PKCE', { code_challenge: undefined }, 'invalid_request'],
    ['plain PKCE', { code_challenge_method: 'plain' }, 'invalid_request'],
    ['no resource', { resource: undefined }, 'invalid_target'],
    ['another resource', { resource: 'https://other.example.test/mcp' }, 'invalid_target'],
    ['an unknown scope', { scope: 'nokaru.admin' }, 'invalid_scope'],
    ['a token response type', { response_type: 'token' }, 'unsupported_response_type'],
  ])('%s: redirected with the error, state and iss', async (_name, over, error) => {
    const res = await get(`${BASE}/authorize?${new URLSearchParams(authorizeParams(pkce().challenge, over))}`);
    expect(res.status).toBe(302);
    const back = new URL(res.headers.location);
    expect(back.searchParams.get('error')).toBe(error);
    expect(back.searchParams.get('state')).toBe('st-123');
    expect(back.searchParams.get('iss')).toBe(ORIGIN);
  });
});

describe('the token endpoint', () => {
  it('a wrong or missing PKCE verifier fails, and the code is then spent', async () => {
    const { verifier, challenge } = pkce();
    const params = authorizeParams(challenge);
    const { jar, consent } = await toConsent(member.email, params);
    const allow = await post(`${BASE}/authorize/consent`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(consent.text), decision: 'allow' });
    const code = new URL(allow.headers.location).searchParams.get('code');
    const exchange = (v?: string) => post(`${BASE}/token`).type('form').send({ grant_type: 'authorization_code', code, client_id: CLIENT_ID, redirect_uri: CALLBACK, ...(v ? { code_verifier: v } : {}) });
    const wrong = await exchange(pkce().verifier);
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toBe('invalid_grant');
    // Single use: the right verifier after a failed attempt is too late
    expect((await exchange(verifier)).body.error).toBe('invalid_grant');
  });

  it('a code is single use', async () => {
    const { back, token, verifier, params } = await connect();
    expect(token.status).toBe(200);
    const again = await post(`${BASE}/token`).type('form').send({ grant_type: 'authorization_code', code: back.searchParams.get('code'), client_id: params.client_id, redirect_uri: params.redirect_uri, code_verifier: verifier });
    expect(again.body.error).toBe('invalid_grant');
  });

  it('an expired code fails', async () => {
    const { verifier, challenge } = pkce();
    const params = authorizeParams(challenge);
    const { jar, consent } = await toConsent(member.email, params);
    const allow = await post(`${BASE}/authorize/consent`).set('Cookie', jar.header).type('form').send({ ...params, csrf: csrfOf(consent.text), decision: 'allow' });
    await getStrapi().db.query('plugin::end-users-mcp.mcp-code').updateMany({ where: {}, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await post(`${BASE}/token`).type('form').send({ grant_type: 'authorization_code', code: new URL(allow.headers.location).searchParams.get('code'), client_id: CLIENT_ID, redirect_uri: CALLBACK, code_verifier: verifier });
    expect(res.body).toMatchObject({ error: 'invalid_grant', error_description: 'code expired' });
  });

  it('refresh: rotation; a retry within the grace gets the same pair; reuse after the grace revokes the family', async () => {
    const { token } = await connect();
    const refresh = (rt: string) => post(`${BASE}/token`).type('form').send({ grant_type: 'refresh_token', refresh_token: rt, client_id: CLIENT_ID, resource: RESOURCE });
    const first = await refresh(token.body.refresh_token);
    expect(first.status).toBe(200);
    expect(first.body.refresh_token).not.toBe(token.body.refresh_token);
    const retry = await refresh(token.body.refresh_token);
    expect(retry.body).toEqual(first.body);

    // Past the grace, the old refresh token is reuse: the whole family goes
    await getStrapi().db.query('plugin::end-users-mcp.mcp-token').updateMany({ where: { rotatedAt: { $notNull: true } }, data: { rotatedAt: new Date(Date.now() - 120_000) } });
    const reuse = await refresh(token.body.refresh_token);
    expect(reuse.body.error).toBe('invalid_grant');
    expect((await refresh(first.body.refresh_token)).body.error).toBe('invalid_grant');
    const mcp = await post(`${BASE}/mcp`).set('Authorization', `Bearer ${first.body.access_token}`).send({});
    expect(mcp.status).toBe(401);
  });

  it('a dead refresh token, or one for another client or resource, gets invalid_grant or invalid_target', async () => {
    const { token } = await connect();
    const send = (body: Record<string, string>) => post(`${BASE}/token`).type('form').send({ grant_type: 'refresh_token', ...body });
    expect((await send({ refresh_token: 'nope', client_id: CLIENT_ID })).body.error).toBe('invalid_grant');
    expect((await send({ refresh_token: token.body.refresh_token, client_id: 'dcr_other' })).body.error).toBe('invalid_grant');
    expect((await send({ refresh_token: token.body.refresh_token, client_id: CLIENT_ID, resource: 'https://other.example.test/mcp' })).body.error).toBe('invalid_target');
  });

  it('no offline_access: no refresh token', async () => {
    const { token } = await connect({ params: { scope: 'nokaru.read' } });
    expect(token.body.refresh_token).toBeUndefined();
    expect(token.body.scope).toBe('nokaru.read nokaru.write');
  });

  it('an unknown grant type is unsupported_grant_type', async () => {
    const res = await post(`${BASE}/token`).type('form').send({ grant_type: 'client_credentials' });
    expect(res.body.error).toBe('unsupported_grant_type');
  });

  it('revoke: the refresh token takes its family, always 200', async () => {
    const { token } = await connect();
    expect((await post(`${BASE}/revoke`).type('form').send({ token: token.body.refresh_token, client_id: CLIENT_ID })).status).toBe(200);
    expect((await post(`${BASE}/mcp`).set('Authorization', `Bearer ${token.body.access_token}`).send({})).status).toBe(401);
    expect((await post(`${BASE}/revoke`).type('form').send({ token: 'unknown', client_id: CLIENT_ID })).status).toBe(200);
  });
});

describe('dynamic client registration (fallback)', () => {
  it('a claude.ai callback registers; the flow works; a loopback-only client gets the warning', async () => {
    const reg = await post(`${BASE}/register`).send({ client_name: 'Claude', redirect_uris: [CALLBACK] });
    expect(reg.status).toBe(201);
    expect(reg.body).toMatchObject({ token_endpoint_auth_method: 'none', redirect_uris: [CALLBACK], response_types: ['code'] });
    const { token } = await connect({ params: { client_id: reg.body.client_id } });
    expect(token.status).toBe(200);

    const local = await post(`${BASE}/register`).send({ client_name: 'Local tool', redirect_uris: ['http://127.0.0.1/callback'] });
    const { consent } = await toConsent(member.email, authorizeParams(pkce().challenge, { client_id: local.body.client_id, redirect_uri: 'http://127.0.0.1:53682/callback' }));
    expect(consent.text).toContain('Any app on this computer could receive this access.');
    expect(consent.text).toContain('(not verified)');
  });

  it('other redirect hosts, secrets and other grant types are refused', async () => {
    for (const body of [
      { redirect_uris: ['https://evil.example.test/cb'] },
      { redirect_uris: [CALLBACK], token_endpoint_auth_method: 'client_secret_basic' },
      { redirect_uris: [CALLBACK], grant_types: ['client_credentials'] },
      { redirect_uris: [] },
    ]) {
      const res = await post(`${BASE}/register`).send(body);
      expect(res.status).toBe(400);
    }
  });

  it('an expired registration is unknown', async () => {
    const reg = await post(`${BASE}/register`).send({ redirect_uris: [CALLBACK] });
    await getStrapi().db.query('plugin::end-users-mcp.mcp-client').updateMany({ where: { clientId: reg.body.client_id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await get(`${BASE}/authorize?${new URLSearchParams(authorizeParams(pkce().challenge, { client_id: reg.body.client_id }))}`);
    expect(res.status).toBe(400);
  });
});

describe('rate limits', () => {
  it('the OAuth endpoints are limited per IP: 429 with Retry-After', async () => {
    getStrapi().config.set('plugin::end-users-mcp.oauthRateLimitPerMinute', 2);
    try {
      const send = () => post(`${BASE}/register`).send({ redirect_uris: [CALLBACK] });
      expect((await send()).status).toBe(201);
      expect((await send()).status).toBe(201);
      const third = await send();
      expect(third.status).toBe(429);
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      getStrapi().config.set('plugin::end-users-mcp.oauthRateLimitPerMinute', 100_000);
    }
  });
});

// docs/contracts/web-session.md §2 and §4: the connector's pages never read the web cookie, and a
// sign-in on them makes a `connector` session
describe('the web session and the connector', () => {
  it('a sign-in on the authorize page is a connector session; the web cookie alone leaves the page signed out', async () => {
    const { jar } = await toConsent(member.email, authorizeParams(pkce().challenge));
    const sessionCookie = jar.header.split('; ').find((p) => /session_token=/.test(p))!;
    const signed = sessionCookie.slice(sessionCookie.indexOf('=') + 1);
    const row = await getStrapi().db.query('plugin::end-users.session').findOne({ where: { token: decodeURIComponent(signed).split('.')[0] } });
    expect(row).toMatchObject({ kind: 'connector' });

    const web = await request().post('/api/auth/sign-in/email').set('Origin', 'https://nokaru.app').set('X-Nokaru-Web', '1').send({ email: member.email, password: TEST_PASSWORD });
    const line = ([] as string[]).concat(web.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-nokaru.web='))!;
    const page = await get(`${BASE}/authorize?${new URLSearchParams(authorizeParams(pkce().challenge))}`).set('Cookie', line.split(';')[0]);
    expect(page.status).toBe(200);
    expect(page.text).toContain('Sign in');
    expect(page.text).not.toContain('name="decision"');
  });
});
