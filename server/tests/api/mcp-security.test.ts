/**
 * Regressions for the security pre-review of the MCP authorization server (SEC-020 – SEC-027).
 * SEC-020's parallel refresh also runs on Postgres (DATABASE_CLIENT=postgres).
 */
import { createHash, randomBytes } from 'node:crypto';

import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TEST_PASSWORD, createUser } from '../helpers/users';

const HOST = 'localhost:1337';
const ORIGIN = `http://${HOST}`;
const BASE = '/api/fitness';
const RESOURCE = `${ORIGIN}${BASE}/mcp`;
const CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

const get = (path: string) => request().get(path).set('Host', HOST);
const post = (path: string) => request().post(path).set('Host', HOST);
const q = (uid: string) => getStrapi().db.query(uid);

let member: { email: string; documentId: string; id: number };
const fetchedAt: number[] = [];

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.oauthRateLimitPerMinute', 100_000);
  getStrapi().config.set('plugin::end-users-mcp.signInRateLimitPerMinute', 100_000);
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  const made = await createUser({ role: 'Member' });
  const row = await q('plugin::end-users.user').findOne({ where: { documentId: made.documentId } });
  member = { ...made, id: row.id };
  // The metadata document of whatever client ID is asked for (on the allowlisted host)
  getStrapi().plugin('end-users-mcp').service('clients').transport = {
    lookup: async () => [{ address: '160.79.104.10', family: 4 }],
    get: async (url: URL) => (fetchedAt.push(Date.now()), {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
      body: JSON.stringify({ client_id: url.toString(), client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }),
    }),
  };
});

afterAll(async () => {
  await teardownStrapi();
});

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
const params = (challenge: string, over: Record<string, string> = {}) => ({
  response_type: 'code', client_id: CLIENT_ID, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', resource: RESOURCE, scope: 'nokaru.read offline_access', state: 'st', ...over,
});
const csrfOf = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] as string;

async function toConsent(p: Record<string, string>) {
  const jar = new Jar();
  const first = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(p)}`));
  const signIn = jar.take(await post(`${BASE}/authorize/sign-in`).set('Cookie', jar.header).type('form').send({ ...p, csrf: csrfOf(first.text), email: member.email, password: TEST_PASSWORD }));
  expect(signIn.status).toBe(303);
  const consent = jar.take(await get(signIn.headers.location).set('Cookie', jar.header));
  return { jar, consent };
}
async function codeFor(over: Record<string, string> = {}) {
  const { verifier, challenge } = pkce();
  const p = params(challenge, over);
  const { jar, consent } = await toConsent(p);
  const allow = await post(`${BASE}/authorize/consent`).set('Cookie', jar.header).type('form').send({ ...p, csrf: csrfOf(consent.text), decision: 'allow' });
  return { code: new URL(allow.headers.location).searchParams.get('code') as string, verifier, p };
}
const exchange = (code: string, verifier: string, p: Record<string, string>) =>
  post(`${BASE}/token`).type('form').send({ grant_type: 'authorization_code', code, client_id: p.client_id, redirect_uri: p.redirect_uri, code_verifier: verifier, resource: RESOURCE });
async function connect() {
  const { code, verifier, p } = await codeFor();
  const token = await exchange(code, verifier, p);
  expect(token.status).toBe(200);
  return token.body as { access_token: string; refresh_token: string };
}
const refresh = (rt: string) => post(`${BASE}/token`).type('form').send({ grant_type: 'refresh_token', refresh_token: rt, client_id: CLIENT_ID, resource: RESOURCE });
const mcpStatus = async (at: string) => (await post(`${BASE}/mcp`).set('Authorization', `Bearer ${at}`).send({})).status;

describe('SEC-020: concurrent refresh', () => {
  it('two parallel refreshes: the same pair or a retryable 503, never a dead winner or a second live branch', async () => {
    for (let run = 0; run < 8; run += 1) {
      const t = await connect();
      const [a, b] = await Promise.all([refresh(t.refresh_token), refresh(t.refresh_token)]);
      const statuses = [a.status, b.status].sort();
      expect([[200, 200], [200, 503]]).toContainEqual(statuses);
      const winners = [a, b].filter((r) => r.status === 200);
      // Every 200 is the same pair, and it works
      expect(new Set(winners.map((r) => r.body.access_token)).size).toBe(1);
      expect(await mcpStatus(winners[0].body.access_token)).not.toBe(401);
      const loser = [a, b].find((r) => r.status === 503);
      if (loser) expect(loser.headers['retry-after']).toBe('1');
      const next = await refresh(winners[0].body.refresh_token);
      expect(next.status).toBe(200);
    }
  });

  it('reuse after the grace revokes the family durably: a token written into it afterwards is dead too', async () => {
    const t = await connect();
    const first = await refresh(t.refresh_token);
    await q('plugin::end-users-mcp.mcp-token').updateMany({ where: { rotatedAt: { $notNull: true } }, data: { rotatedAt: new Date(Date.now() - 120_000) } });
    expect((await refresh(t.refresh_token)).body.error).toBe('invalid_grant');
    expect(await mcpStatus(first.body.access_token)).toBe(401);
    // A token row written into the revoked family (a refresh racing the revocation) is refused
    const row = await q('plugin::end-users-mcp.mcp-token').findOne({ where: { kind: 'access' }, orderBy: { id: 'desc' }, populate: { grant: true } });
    const raw = randomBytes(32).toString('base64url');
    await q('plugin::end-users-mcp.mcp-token').create({ data: { tokenHash: createHash('sha256').update(raw).digest('hex'), kind: 'access', family: row.family, grant: row.grant.id, clientId: CLIENT_ID, resource: RESOURCE, scope: 'nokaru.read', expiresAt: new Date(Date.now() + 3600_000) } });
    expect(await mcpStatus(raw)).toBe(401);
  });
});

describe('SEC-021: role and ban on refresh', () => {
  it('a demoted or banned user can no longer refresh', async () => {
    for (const change of ['demote', 'ban'] as const) {
      const t = await connect();
      if (change === 'demote') {
        const pending = await q('plugin::end-users.role').findOne({ where: { name: 'Pending' } });
        await q('plugin::end-users.user').update({ where: { id: member.id }, data: { roles: [pending.id] } });
      } else {
        await q('plugin::end-users.user').update({ where: { id: member.id }, data: { banned: true } });
      }
      try {
        expect((await refresh(t.refresh_token)).body.error).toBe('invalid_grant');
        expect(await mcpStatus(t.access_token)).toBe(401);
      } finally {
        const role = await q('plugin::end-users.role').findOne({ where: { name: 'Member' } });
        await q('plugin::end-users.user').update({ where: { id: member.id }, data: { roles: [role.id], banned: false, banExpires: null } });
      }
    }
  });

  it('a ban set through the Document Service revokes every grant of the user', async () => {
    await connect();
    await getStrapi().plugin('end-users').service('user').update(member.documentId, { data: { banned: true } });
    try {
      expect(await q('plugin::end-users-mcp.mcp-grant').count({ where: { user: { id: member.id }, revokedAt: null } })).toBe(0);
    } finally {
      await getStrapi().plugin('end-users').service('user').update(member.documentId, { data: { banned: false } });
    }
  });
});

describe('SEC-022: sign-in limit', () => {
  it('more than 5 sign-in attempts a minute per address and email is 429', async () => {
    getStrapi().config.set('plugin::end-users-mcp.signInRateLimitPerMinute', 5);
    try {
      const p = params(pkce().challenge);
      const jar = new Jar();
      const first = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(p)}`));
      const attempt = () => post(`${BASE}/authorize/sign-in`).set('Cookie', jar.header).type('form').send({ ...p, csrf: csrfOf(first.text), email: 'nobody@example.test', password: 'wrong-password-1' });
      for (let i = 0; i < 5; i += 1) expect((await attempt()).status).toBe(400);
      const sixth = await attempt();
      expect(sixth.status).toBe(429);
      expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      getStrapi().config.set('plugin::end-users-mcp.signInRateLimitPerMinute', 100_000);
    }
  });
});

describe('SEC-023: code replay', () => {
  it('replaying a code revokes the tokens its first exchange issued', async () => {
    const { code, verifier, p } = await codeFor();
    const one = await exchange(code, verifier, p);
    expect(one.status).toBe(200);
    expect((await exchange(code, verifier, p)).body.error).toBe('invalid_grant');
    expect(await mcpStatus(one.body.access_token)).toBe(401);
    expect((await refresh(one.body.refresh_token)).body.error).toBe('invalid_grant');
  });
});

describe('SEC-024: consent from the requested redirect', () => {
  it('DCR registrations mixing a hosted callback and loopback are refused', async () => {
    const res = await post(`${BASE}/register`).send({ client_name: 'Claude', redirect_uris: [CALLBACK, 'http://127.0.0.1/cb'] });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_redirect_uri');
  });

  it('a loopback DCR client is named by where the code goes, with the warning', async () => {
    const reg = await post(`${BASE}/register`).send({ client_name: 'Claude', redirect_uris: ['http://127.0.0.1/cb'] });
    const { consent } = await toConsent(params(pkce().challenge, { client_id: reg.body.client_id, redirect_uri: 'http://127.0.0.1:4444/cb' }));
    // The plain screen (mcp-one-connector.md §2) names where the code goes, and warns
    expect(consent.text).toContain('Connect Claude to Nokaru');
    expect(consent.text).toContain('Access is sent back to 127.0.0.1:4444.');
    expect(consent.text).toContain('Any app on this computer could receive this access.');
    expect(consent.text).toContain('(not verified)');
  });
});

describe('SEC-025: CIMD fetches per host', () => {
  it('per host, at most 7 fetches a minute for unknown client IDs; a known client keeps its own share', async () => {
    // Claude's own client is known (cached) before the unknown budget is spent
    expect((await get(`${BASE}/authorize?${new URLSearchParams(params(pkce().challenge))}`)).status).toBe(200);
    const statuses: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const res = await get(`${BASE}/authorize?${new URLSearchParams(params(pkce().challenge, { client_id: `https://claude.ai/oauth/sec025-${i}` }))}`);
      statuses.push(res.status);
    }
    // 7 unknown fetches a minute (one may have gone to Claude's own first fetch, when this test runs alone)
    expect(statuses.filter((s) => s === 200).length).toBeGreaterThanOrEqual(6);
    expect(statuses[7]).toBe(400);

    // The known client refreshes from its own share
    await q('plugin::end-users-mcp.mcp-client').updateMany({ where: { clientId: CLIENT_ID }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const before = fetchedAt.length;
    expect((await get(`${BASE}/authorize?${new URLSearchParams(params(pkce().challenge))}`)).status).toBe(200);
    expect(fetchedAt.length).toBe(before + 1);
  });
});

describe('SEC-026: housekeeping', () => {
  it('the purge removes expired codes, tokens, registrations and old audit rows, and keeps live ones', async () => {
    const live = await connect();
    const old = new Date(Date.now() - 400 * 86_400_000);
    await q('plugin::end-users-mcp.mcp-code').updateMany({ where: {}, data: { expiresAt: old } });
    const expired = randomBytes(32).toString('base64url');
    const grant = await q('plugin::end-users-mcp.mcp-grant').findOne({ where: { user: { id: member.id }, revokedAt: null } });
    await q('plugin::end-users-mcp.mcp-token').create({ data: { tokenHash: createHash('sha256').update(expired).digest('hex'), kind: 'access', family: 'old', grant: grant.id, clientId: CLIENT_ID, resource: RESOURCE, scope: 'nokaru.read', expiresAt: old } });
    await q('plugin::end-users-mcp.mcp-audit').create({ data: { status: 'ok', tool: 'old_tool' } });
    await getStrapi().db.connection(getStrapi().db.metadata.get('plugin::end-users-mcp.mcp-audit').tableName).where({ tool: 'old_tool' }).update({ created_at: old });
    const done = await getStrapi().plugin('end-users-mcp').service('maintenance').purge();
    expect(done.codes).toBeGreaterThan(0);
    expect(done.tokens).toBeGreaterThanOrEqual(1);
    expect(done.audits).toBe(1);
    expect(await mcpStatus(live.access_token)).not.toBe(401);
  });

  it('the rate limiter forgets idle keys', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createRateLimiter } = require('../../src/plugins/end-users-mcp/server/lib/rate-limit');
    const limiter = createRateLimiter({ max: 5, windowMs: 1000 });
    for (let i = 0; i < 100; i += 1) limiter.consume(`k${i}`, 0);
    expect(limiter.size()).toBe(100);
    limiter.prune(5000);
    expect(limiter.size()).toBe(0);
  });

  it('deleting the account deletes its grants, codes and tokens, and anonymises its audit rows', async () => {
    const other = await createUser({ role: 'Member', name: 'Dana Sample' });
    const row = await q('plugin::end-users.user').findOne({ where: { documentId: other.documentId } });
    const g = await q('plugin::end-users-mcp.mcp-grant').create({ data: { user: row.id, clientId: CLIENT_ID, clientHost: 'claude.ai', scope: 'nokaru.read' } });
    await q('plugin::end-users-mcp.mcp-token').create({ data: { tokenHash: randomBytes(32).toString('hex'), kind: 'access', family: 'dana', grant: g.id, clientId: CLIENT_ID, resource: RESOURCE, scope: 'nokaru.read', expiresAt: new Date(Date.now() + 3600_000) } });
    const audit = await q('plugin::end-users-mcp.mcp-audit').create({ data: { user: row.id, status: 'ok', tool: 'get_today' } });
    await getStrapi().plugin('end-users').service('user').delete(other.documentId);
    expect(await q('plugin::end-users-mcp.mcp-grant').count({ where: { id: g.id } })).toBe(0);
    expect(await q('plugin::end-users-mcp.mcp-token').count({ where: { family: 'dana' } })).toBe(0);
    const kept = await q('plugin::end-users-mcp.mcp-audit').findOne({ where: { id: audit.id }, populate: { user: true } });
    expect(kept).not.toBeNull();
    expect(kept.user).toBeNull();
  });
});

describe('SEC-027', () => {
  it('codes live 60 s by default, and ::/96 is not public', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    expect(require('../../src/plugins/end-users-mcp/server/config').defaultConfig.codeTtl).toBe(60);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { isPublicAddress } = require('../../src/plugins/end-users-mcp/server/lib/ip-policy');
    expect(isPublicAddress('::8.8.8.8')).toBe(false);
    expect(isPublicAddress('8.8.8.8')).toBe(true);
  });
});
