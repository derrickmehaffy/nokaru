/**
 * Regressions for the security re-test of the MCP stack (SEC-032, SEC-033), from security's probe.
 * A file of its own, so the per-host CIMD fetch budgets start fresh.
 */
import { randomBytes } from 'node:crypto';

import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser, shareWithApps } from '../helpers/users';
import { isPublicAddress } from '../../src/plugins/end-users-mcp/server/lib/ip-policy';
import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';

const HOST = 'localhost:1337';
const MCP = '/api/end-users-mcp/mcp';
const RESOURCE = `http://${HOST}${MCP}`;
const CID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const q = (uid: string) => getStrapi().db.query(uid);

let alice: { id: number };
let bob: { id: number };
let _fetched = 0;

const issue = async (userId: number) => {
  const grant = await q('plugin::end-users-mcp.mcp-grant').create({ data: { user: userId, clientId: CID, clientHost: 'claude.ai', scope: 'nokaru.read' } });
  const raw = randomBytes(32).toString('base64url');
  await q('plugin::end-users-mcp.mcp-token').create({ data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: grant.id, clientId: CID, resource: RESOURCE, scope: 'nokaru.read', expiresAt: new Date(Date.now() + 3600_000) } });
  return raw;
};
const call = (token: string) =>
  request().post(MCP).set('Host', HOST).set('Authorization', `Bearer ${token}`).set('Accept', 'application/json, text/event-stream').set('Content-Type', 'application/json')
    .set('MCP-Protocol-Version', '2026-07-28').set('Mcp-Method', 'tools/call').set('Mcp-Name', 'retest_ping')
    .send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'retest_ping', arguments: {}, _meta: META } }));
const audits = () => q('plugin::end-users-mcp.mcp-audit').count({ where: { tool: 'retest_ping' } });

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  for (const [key, name] of [['alice', 'Alice Sample'], ['bob', 'Bob Sample']] as const) {
    const made = await createUser({ role: 'Member', name });
    const row = await q('plugin::end-users.user').findOne({ where: { documentId: made.documentId } });
    await shareWithApps(made.documentId);
    if (key === 'alice') alice = { id: row.id };
    else bob = { id: row.id };
  }
  getStrapi().plugin('end-users-mcp').service('registry').registerTool({ name: 'retest_ping', title: 'Ping', description: 'test', scope: 'nokaru.read', annotations: { readOnlyHint: true }, handler: async () => ({ pong: true }) });
  getStrapi().plugin('end-users-mcp').service('clients').transport = {
    lookup: async () => [{ address: '160.79.104.10', family: 4 }],
    get: async (url: URL) => {
      _fetched += 1;
      return url.href === CID
        ? { status: 200, headers: { 'cache-control': 'max-age=3600' }, body: JSON.stringify({ client_id: CID, client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }) }
        : { status: 404, headers: {}, body: '' };
    },
  };
});

afterAll(async () => {
  await teardownStrapi();
});

describe('SEC-033: a batch can’t ride in on another content type', () => {
  it.each(['text/plain', 'application/x-www-form-urlencoded', null])('Content-Type %s: refused (415), no tool runs', async (type) => {
    const raw = await issue(alice.id);
    const batch = JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: 'retest_ping', arguments: {} } })));
    const before = await audits();
    let r = request().post(MCP).set('Host', HOST).set('Authorization', `Bearer ${raw}`).set('Accept', 'application/json, text/event-stream');
    if (type) r = r.set('Content-Type', type);
    const res = await r.send(batch);
    expect(res.status).toBe(415);
    expect(await audits()).toBe(before);
  });

  it('application/json with a charset still works, and a JSON batch is still 400', async () => {
    const raw = await issue(alice.id);
    const ok = await call(raw);
    expect(ok.status).toBe(200);
    const batch = await request().post(MCP).set('Host', HOST).set('Authorization', `Bearer ${raw}`).set('Content-Type', 'application/json; charset=utf-8').send(JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]));
    expect(batch.status).toBe(400);
  });
});

describe('SEC-032: the cached client metadata fallback', () => {
  const clients = () => getStrapi().plugin('end-users-mcp').service('clients');

  it('a malformed https client_id is a client error, not a crash', async () => {
    await expect(clients().resolve('https://')).rejects.toMatchObject({ code: 'invalid_client' });
  });

  it('a flood of unknown IDs can’t stop the known client refreshing; a 30-day-stale row is never served', async () => {
    await q('plugin::end-users-mcp.mcp-client').deleteMany({ where: { clientId: CID } });
    // 30 days past expiry, listing a redirect the live document no longer has
    await q('plugin::end-users-mcp.mcp-client').create({ data: { clientId: CID, kind: 'cimd', clientName: 'Old', clientHost: 'claude.ai', redirectUris: ['https://claude.ai/OLD_callback'], fetchedAt: new Date(Date.now() - 31 * 86_400_000), expiresAt: new Date(Date.now() - 30 * 86_400_000) } });
    let refused = 0;
    for (let i = 0; i < 12; i += 1) await clients().resolve(`https://claude.ai/spam-${i}`).catch(() => (refused += 1));
    expect(refused).toBe(12);
    const known = await clients().resolve(CID);
    expect(known.redirectUris).toEqual([CALLBACK]);

    // With the known share spent too, the 30-day-stale row is refused (past maxCacheSeconds)
    const expireOld = () => q('plugin::end-users-mcp.mcp-client').update({ where: { clientId: CID }, data: { redirectUris: ['https://claude.ai/OLD_callback'], expiresAt: new Date(Date.now() - 30 * 86_400_000) } });
    for (let i = 0; i < 3; i += 1) {
      await expireOld();
      await clients().resolve(CID).catch(() => undefined);
    }
    await expireOld();
    await expect(clients().resolve(CID)).rejects.toMatchObject({ code: 'invalid_client' });
  });

  it('a host taken off the allowlist stops working at once, even with a live cached row', async () => {
    await q('plugin::end-users-mcp.mcp-client').updateMany({ where: { clientId: CID }, data: { expiresAt: new Date(Date.now() + 3600_000), redirectUris: [CALLBACK] } });
    expect((await clients().resolve(CID)).clientId).toBe(CID);
    getStrapi().config.set('plugin::end-users-mcp.allowedClientIdHosts', ['other.example.test']);
    try {
      await expect(clients().resolve(CID)).rejects.toMatchObject({ code: 'invalid_client' });
    } finally {
      getStrapi().config.set('plugin::end-users-mcp.allowedClientIdHosts', ['claude.ai']);
    }
  });
});

describe('SEC-033: standing and addresses', () => {
  it('a ban written straight to the database, then lifted, doesn’t bring the old token back', async () => {
    const raw = await issue(bob.id);
    expect((await call(raw)).status).toBe(200);
    await q('plugin::end-users.user').update({ where: { id: bob.id }, data: { banned: true } });
    expect((await call(raw)).status).toBe(401);
    await q('plugin::end-users.user').update({ where: { id: bob.id }, data: { banned: false } });
    expect((await call(raw)).status).toBe(401);
  });

  it('::/96 blocks only IPv4-compatible addresses, never public IPv4', () => {
    expect(['8.8.8.8', '160.79.104.10', '2606:4700::1'].every(isPublicAddress)).toBe(true);
    expect(['::7f00:1', '::ffff:127.0.0.1', '10.1.1.1'].some(isPublicAddress)).toBe(false);
    // A mapped public address is the public address
    expect(isPublicAddress('::ffff:8.8.8.8')).toBe(true);
  });
});

describe('SEC-034: the body rules hold on every path spelling that reaches the endpoint', () => {
  it.each(['/api/end-users-mcp/mcp', '/API/End-Users-MCP/MCP', '/api/end-users-mcp/mcp/', '/api/end-users-mcp/mcp//', '/api//end-users-mcp/mcp', '/api/end-users-mcp/%6Dcp', '/api/end-users-mcp/mc%70', '/api/end-users-mcp/./mcp', '/api/end-users-mcp/mcp?x=1', '/api/end-users-mcp/mcp;x', '/api/end-users-mcp/mcp.json'])(
    '%s: a big body and a text/plain batch never run a tool',
    async (path) => {
      const raw = await issue(alice.id);
      const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'retest_ping', arguments: { pad: 'x'.repeat(200_000) }, _meta: META } });
      const batch = JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'retest_ping', arguments: {} } }]);
      const send = (body: string, type: string) =>
        request().post(path).set('Host', HOST).set('Authorization', `Bearer ${raw}`).set('Accept', 'application/json, text/event-stream').set('Content-Type', type).set('MCP-Protocol-Version', '2026-07-28').send(body);
      const before = await audits();
      expect((await send(big, 'application/json')).status).not.toBe(200);
      expect((await send(batch, 'text/plain')).status).not.toBe(200);
      expect(await audits()).toBe(before);
    }
  );
});
