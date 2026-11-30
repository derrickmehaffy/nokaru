/**
 * SEC-054: turning on two-step sign-in, changing the password and resetting it disconnect every
 * connected app, end to end: the MCP plugin's revoker is registered when Strapi boots, and each
 * change leaves the access token refused on /mcp, the refresh token dead, and revokedAt set on the
 * grant and its tokens.
 */
import { createHash, randomBytes } from 'node:crypto';

import { base32Decode, hotp } from '../../src/auth/account-security';
import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { latestEmail, emailCount } from '../helpers/mailbox';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, TEST_PASSWORD } from '../helpers/users';

const HOST = 'localhost:1337';
const BASE = '/api/end-users-mcp';
const RESOURCE = `http://${HOST}${BASE}/mcp`;
const CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const get = (path: string) => request().get(path).set('Host', HOST);
const post = (path: string) => request().post(path).set('Host', HOST);

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.oauthRateLimitPerMinute', 100_000);
  getStrapi().config.set('plugin::end-users-mcp.signInRateLimitPerMinute', 100_000);
  getStrapi().plugin('end-users-mcp').service('clients').transport = {
    lookup: async () => [{ address: '160.79.104.10', family: 4 }],
    get: async () => ({
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
      body: JSON.stringify({ client_id: CLIENT_ID, client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }),
    }),
  };
});
afterAll(async () => {
  await teardownStrapi();
});

const cookiesOf = (res: { headers: Record<string, unknown> }, jar: Map<string, string>) => {
  const set = res.headers['set-cookie'];
  for (const line of (Array.isArray(set) ? set : set ? [set] : []) as string[]) {
    const [pair] = line.split(';');
    jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
};
const csrfOf = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] as string;

/** The whole OAuth flow for `email`: answers the access and refresh tokens. */
async function connect(email: string) {
  const verifier = randomBytes(32).toString('base64url');
  const p = {
    response_type: 'code', client_id: CLIENT_ID, redirect_uri: CALLBACK, code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256', resource: RESOURCE, scope: 'nokaru.read offline_access', state: 'st',
  };
  const jar = new Map<string, string>();
  const first = await get(`${BASE}/authorize?${new URLSearchParams(p)}`);
  let cookie = cookiesOf(first, jar);
  const signIn = await post(`${BASE}/authorize/sign-in`).set('Cookie', cookie).type('form').send({ ...p, csrf: csrfOf(first.text), email, password: TEST_PASSWORD });
  cookie = cookiesOf(signIn, jar);
  const consent = await get(signIn.headers.location).set('Cookie', cookie);
  cookie = cookiesOf(consent, jar);
  const allow = await post(`${BASE}/authorize/consent`).set('Cookie', cookie).type('form').send({ ...p, csrf: csrfOf(consent.text), decision: 'allow' });
  const code = new URL(allow.headers.location).searchParams.get('code');
  const token = await post(`${BASE}/token`).type('form').send({ grant_type: 'authorization_code', code, client_id: CLIENT_ID, redirect_uri: CALLBACK, code_verifier: verifier, resource: RESOURCE });
  expect(token.status).toBe(200);
  return token.body as { access_token: string; refresh_token: string };
}

const mcpStatus = async (at: string) => (await post(`${BASE}/mcp`).set('Authorization', `Bearer ${at}`).send({})).status;
const refresh = (rt: string) => post(`${BASE}/token`).type('form').send({ grant_type: 'refresh_token', refresh_token: rt, client_id: CLIENT_ID, resource: RESOURCE });

async function expectDisconnected(documentId: string, tokens: { access_token: string; refresh_token: string }) {
  expect(await mcpStatus(tokens.access_token)).toBe(401);
  expect((await refresh(tokens.refresh_token)).status).toBe(400);
  const user = await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] });
  const grants = await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').findMany({ where: { user: { id: user.id } } });
  expect(grants.length).toBeGreaterThan(0);
  for (const g of grants) expect(g.revokedAt).toBeTruthy();
  const live = await getStrapi().db.query('plugin::end-users-mcp.mcp-token').count({ where: { grant: { id: { $in: grants.map((g: { id: number }) => g.id) } }, revokedAt: null } });
  expect(live).toBe(0);
}

it('turning on two-step sign-in disconnects every app', async () => {
  const user = await createUser({ role: 'Member' });
  const tokens = await connect(user.email);
  expect(await mcpStatus(tokens.access_token)).not.toBe(401);
  const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
  expect(enable.status).toBe(200);
  const secret = base32Decode(new URL(enable.body.totpURI).searchParams.get('secret')!);
  const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: hotp(secret, Math.floor(Date.now() / 30_000) - 1) });
  expect(confirm.status).toBe(200);
  await expectDisconnected(user.documentId, tokens);
});

it('changing the password disconnects every app', async () => {
  const user = await createUser({ role: 'Member' });
  const tokens = await connect(user.email);
  const changed = await request().post('/api/auth/change-password').set(as(user.token)).send({ currentPassword: TEST_PASSWORD, newPassword: 'another-horse-battery-2' });
  expect(changed.status).toBe(200);
  await expectDisconnected(user.documentId, tokens);
});

it('resetting the password by email disconnects every app', async () => {
  const user = await createUser({ role: 'Member' });
  const tokens = await connect(user.email);
  const before = emailCount(user.email);
  await request().post('/api/auth/request-password-reset').send({ email: user.email });
  const link = (await latestEmail(user.email, { after: before })).links.find((l) => l.includes('/reset-password/'))!;
  const reset = await request().post('/api/auth/reset-password').send({ token: new URL(link).pathname.split('/').pop(), newPassword: 'reset-horse-battery-3' });
  expect(reset.status).toBe(200);
  await expectDisconnected(user.documentId, tokens);
});

/**
 * Security's pre-deploy probes B and F: a token written straight into the store (no OAuth flow),
 * called with tools/list, then two-step enrolment or a reset through the emailed link.
 */
describe('security probes B and F (a token issued directly)', () => {
  const MCP = `${BASE}/mcp`;
  const issue = async (userId: number) => {
    const grant = await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').create({ data: { user: userId, clientId: CLIENT_ID, clientHost: 'claude.ai', scope: 'nokaru.read' } });
    const raw = randomBytes(32).toString('base64url');
    await getStrapi().db.query('plugin::end-users-mcp.mcp-token').create({
      data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: grant.id, clientId: CLIENT_ID, resource: RESOURCE, scope: 'nokaru.read', expiresAt: new Date(Date.now() + 3600_000) },
    });
    return { raw, grantId: grant.id as number };
  };
  const listTools = (token: string) =>
    post(MCP)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }));
  const member = async () => {
    const made = await createUser({ role: 'Member' });
    const row = await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: made.documentId } });
    await getStrapi().plugin('end-users-mcp').service('sharing').turnOn(made.documentId);
    return { ...made, id: row.id as number };
  };
  const revokedAt = async (grantId: number) => (await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').findOne({ where: { id: grantId } }))?.revokedAt;

  beforeAll(() => {
    getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  });

  it('B: turning on two-step sign-in revokes the grant', async () => {
    const u = await member();
    const { raw, grantId } = await issue(u.id);
    expect((await listTools(raw)).status).toBe(200);
    const enable = await request().post('/api/auth/two-factor/enable').set(as(u.token)).send({ password: TEST_PASSWORD });
    const secret = base32Decode(new URL(enable.body.totpURI).searchParams.get('secret')!);
    const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(u.token)).send({ code: hotp(secret, Math.floor(Date.now() / 30_000) - 1) });
    expect(confirm.status).toBe(200);
    expect((await listTools(raw)).status).toBe(401);
    expect(await revokedAt(grantId)).toBeTruthy();
  });

  it('F: a reset through the emailed link revokes the grant', async () => {
    const u = await member();
    const { raw, grantId } = await issue(u.id);
    expect((await listTools(raw)).status).toBe(200);
    const before = emailCount(u.email);
    await request().post('/api/auth/request-password-reset').send({ email: u.email, redirectTo: '/' });
    const mail = await latestEmail(u.email, { after: before });
    const token = /reset-password\/([A-Za-z0-9_-]+)/.exec(mail.text)?.[1] ?? /[?&]token=([A-Za-z0-9_-]+)/.exec(mail.text)?.[1];
    expect(token).toBeTruthy();
    const reset = await request().post('/api/auth/reset-password').send({ token, newPassword: 'reset-horse-battery-9' });
    expect(reset.status).toBe(200);
    expect((await listTools(raw)).status).toBe(401);
    expect(await revokedAt(grantId)).toBeTruthy();
  });
});
