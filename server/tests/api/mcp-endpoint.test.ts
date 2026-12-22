import { randomBytes } from 'node:crypto';

import { z } from 'zod';

import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser, roleDocumentId, shareWithApps } from '../helpers/users';
import { legacyAreas } from '../../src/lib/mcp-areas';
import { listOwned } from '../../src/lib/owned';
import { toolAreaOff } from '../../src/lib/mcp-tool-areas';
import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';

const HOST = 'localhost:1337';
const MCP = '/api/fitness/mcp';
const RESOURCE = `http://${HOST}${MCP}`;
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };

type User = { id: number; documentId: string; token: string };
let alice: User;
let bob: User;

const userRow = async (documentId: string) => getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId } });

const issue = async (userId: number, over: { resource?: string } = {}) => {
  const grant = await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').create({ data: { user: userId, clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', clientHost: 'claude.ai', scope: 'nokaru.read' } });
  const raw = randomBytes(32).toString('base64url');
  await getStrapi().db.query('plugin::end-users-mcp.mcp-token').create({
    data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: grant.id, clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', resource: over.resource ?? RESOURCE, scope: 'nokaru.read', expiresAt: new Date(Date.now() + 3600_000) },
  });
  return raw;
};

const rpc = (token: string, body: Record<string, unknown>, headers: Record<string, string> = {}) => {
  let r = request().post(MCP).set('Host', HOST).set('Authorization', `Bearer ${token}`).set('Accept', 'application/json, text/event-stream').set('Content-Type', 'application/json');
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  return r.send(JSON.stringify(body));
};

/** The JSON-RPC message of a response: plain JSON (2026-07-28) or one SSE `data:` line (legacy). */
const messageOf = (res: { headers: Record<string, string>; text: string }) => {
  if (String(res.headers['content-type']).startsWith('text/event-stream')) {
    const line = res.text.split('\n').find((l) => l.startsWith('data: '));
    return JSON.parse((line as string).slice(6));
  }
  return JSON.parse(res.text);
};

const modernCall = (token: string, name: string, args: Record<string, unknown> = {}) =>
  rpc(token, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args, _meta: META } }, { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': name });

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  // This file tests the plugin with its own test_ tools, which have no areas: list them, and keep
  // the app's area rule for every other tool
  getStrapi()
    .plugin('end-users-mcp')
    .service('registry')
    .setAreaCheck((tool: { name: string }, grant: { includeHealthConnect: boolean; areas: unknown }) => (tool.name.startsWith('test_') ? null : toolAreaOff(tool, grant)));
  for (const [key, name] of [['alice', 'Alice Sample'], ['bob', 'Bob Sample']] as const) {
    const made = await createUser({ role: 'Member', name });
    const row = await userRow(made.documentId);
    await shareWithApps(made.documentId);
    const user = { id: row.id, documentId: made.documentId, token: made.token };
    if (key === 'alice') alice = user;
    else bob = user;
  }
  const registry = getStrapi().plugin('end-users-mcp').service('registry');
  registry.registerTool({
    name: 'test_weights',
    title: 'Test: my weights',
    scope: 'nokaru.read',
    description: 'Test tool: the caller’s weight entries, two per page.',
    inputSchema: z.object({ cursor: z.string().optional() }),
    annotations: { readOnlyHint: true },
    handler: async (args: { cursor?: string }, ctx: { read: { list(uid: string, o: Record<string, unknown>): Promise<{ rows: Array<Record<string, unknown>>; next: unknown }> }; cursor(p: unknown): string; position(c: unknown): unknown }) => {
      const after = args.cursor ? (ctx.position(args.cursor) as { value: unknown; id: number }) : null;
      const page = await ctx.read.list('api::weight-entry.weight-entry', { fields: ['weightKg', 'localDate'], orderBy: 'localDate', limit: 2, after });
      return { entries: page.rows.map((r) => ({ date: r.localDate, weightKg: Number(r.weightKg) })), nextCursor: page.next ? ctx.cursor(page.next) : null };
    },
  });
  registry.registerTool({ name: 'test_fail', title: 'Test: fails', scope: 'nokaru.read', description: 'Always fails.', annotations: { readOnlyHint: true }, handler: async () => { throw new Error('boom'); } });
  registry.registerTool({ name: 'test_big', title: 'Test: too big', scope: 'nokaru.read', description: 'Too large.', annotations: { readOnlyHint: true }, handler: async () => ({ text: 'x'.repeat(100_001) }) });

  for (const [user, kg] of [[alice, [60, 59.5, 59, 58.4]], [bob, [70]]] as const) {
    for (const [i, weightKg] of kg.entries()) {
      await getStrapi().db.query('api::weight-entry.weight-entry').create({ data: { owner: user.id, clientId: randomBytes(16).toString('hex'), localDate: `2026-11-2${i}`, measuredAt: new Date(`2026-11-2${i}T08:00:00Z`), weightKg, source: 'manual' } });
    }
  }
});

afterAll(async () => {
  await teardownStrapi();
});

describe('audience and token misuse', () => {
  it('an end-users session token (the app\'s Bearer) gets 401', async () => {
    const res = await rpc(alice.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toContain('error="invalid_token"');
  });

  it('a token minted for another resource gets 401', async () => {
    const raw = await issue(alice.id, { resource: 'https://other.example.test/api/fitness/mcp' });
    expect((await modernCall(raw, 'test_weights')).status).toBe(401);
  });

  it('a demoted user\'s token (no longer Member) gets 401 at once', async () => {
    const carol = await createUser({ role: 'Member', name: 'Carol Sample' });
    await shareWithApps(carol.documentId);
    const row = await userRow(carol.documentId);
    const raw = await issue(row.id);
    expect((await modernCall(raw, 'test_weights')).status).toBe(200);
    await getStrapi().plugin('end-users').service('user').update(carol.documentId, { data: { roles: { set: [{ documentId: await roleDocumentId('Pending') }] } } });
    expect((await modernCall(raw, 'test_weights')).status).toBe(401);
  });
});

describe('both protocol eras', () => {
  it('2025 legacy: initialize, then tools/list and tools/call (stateless)', async () => {
    const raw = await issue(alice.id);
    const init = messageOf(await rpc(raw, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }));
    expect(init.result.serverInfo.name).toBe('Nokaru');
    const list = messageOf(await rpc(raw, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'MCP-Protocol-Version': '2025-06-18' }));
    const tool = list.result.tools.find((t: { name: string }) => t.name === 'test_weights');
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    expect(tool.title).toBe('Test: my weights');
    const call = messageOf(await rpc(raw, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'test_weights', arguments: {} } }, { 'MCP-Protocol-Version': '2025-06-18' }));
    expect(call.result.structuredContent.entries).toHaveLength(2);
  });

  it('2026-07-28: server/discover, then tools/call with Mcp-Method and Mcp-Name', async () => {
    const raw = await issue(alice.id);
    const discover = messageOf(await rpc(raw, { jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: META } }, { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'server/discover' }));
    expect(discover.result.supportedVersions).toContain('2026-07-28');
    const call = messageOf(await modernCall(raw, 'test_weights'));
    expect(call.result.structuredContent.entries).toHaveLength(2);
  });
});

describe('the registry', () => {
  const registry = () => getStrapi().plugin('end-users-mcp').service('registry');
  const base = { name: 'test_bad', title: 'Bad', description: 'd', scope: 'nokaru.read', annotations: { readOnlyHint: true }, handler: async () => ({}) };

  it('refuses a tool without readOnlyHint, without a title, destructive, or with a bad name', () => {
    expect(() => registry().registerTool({ ...base, annotations: {} })).toThrow(/readOnlyHint/);
    expect(() => registry().registerTool({ ...base, title: '' })).toThrow(/title/);
    expect(() => registry().registerTool({ ...base, annotations: { readOnlyHint: true, destructiveHint: true } })).toThrow(/destructive/);
    expect(() => registry().registerTool({ ...base, name: 'x'.repeat(65) })).toThrow(/name/);
    expect(() => registry().registerTool({ ...base, name: 'Bad-Name' })).toThrow(/name/);
    expect(() => registry().registerTool({ ...base, scope: undefined })).toThrow(/scope/);
    expect(() => registry().registerTool({ ...base, scope: 'nokaru.write' })).toThrow(/scope/);
  });

  it('each tool declares its scope, but a grant’s scopes no longer hide a tool: its areas do (mcp-one-connector.md §2)', async () => {
    const write = { ...base, name: 'test_write_only', scope: 'nokaru.write', annotations: { readOnlyHint: false, destructiveHint: false } };
    registry().registerTool(write);
    try {
      const raw = await issue(alice.id);
      const list = messageOf(await rpc(raw, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }, { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' }));
      const names = list.result.tools.map((t: { name: string }) => t.name);
      expect(names).toContain('test_weights');
      // A read-only token isn't limited by its scope: the app's area visibility decides (here, the plugin's default)
      expect(names).toContain('test_write_only');
      const meta = await request().get('/.well-known/oauth-protected-resource').set('Host', HOST);
      expect(meta.body.scopes_supported).toEqual(['nokaru.read', 'nokaru.write']);
    } finally {
      registry().unregisterTool('test_write_only');
    }
  });

  it('M7b: a write tool needs the write scope and a declared destructiveHint; a read tool can’t take the write scope', () => {
    const write = { ...base, name: 'test_w', scope: 'nokaru.write', annotations: { readOnlyHint: false, destructiveHint: true } };
    expect(() => registry().registerTool({ ...write, scope: 'nokaru.read' })).toThrow(/write scope/);
    expect(() => registry().registerTool({ ...write, annotations: { readOnlyHint: false } })).toThrow(/destructiveHint/);
    expect(() => registry().registerTool({ ...base, scope: 'nokaru.write' })).toThrow(/read scope/);
    getStrapi().config.set('plugin::end-users-mcp.writeScope', '');
    try {
      expect(() => registry().registerTool(write)).toThrow(/write scope/);
    } finally {
      getStrapi().config.set('plugin::end-users-mcp.writeScope', 'nokaru.write');
    }
  });

  it('SEC-034: a handler’s context holds only the grant, grant-bound readers and cursors; no strapi or db', async () => {
    let seen: Record<string, unknown> | undefined;
    registry().registerTool({ ...base, name: 'test_context', handler: async (_args: unknown, ctx: Record<string, unknown>) => ((seen = ctx), {}) });
    try {
      await modernCall(await issue(alice.id), 'test_context');
      const ctx = seen as Record<string, unknown>;
      expect(Object.keys(ctx).sort()).toEqual(['cursor', 'grant', 'position', 'read', 'write']);
      // A read tool gets no writers (M7b)
      expect(ctx.write).toBeUndefined();
      expect(Object.isFrozen(ctx)).toBe(true);
      const read = ctx.read as Record<string, unknown>;
      // liveStatus: the gym connector's projection (mcp-live-gym.md §5), bound to the grant like the rest
      expect(Object.keys(read).sort()).toEqual(['foodProfile', 'get', 'hiddenRecipes', 'library', 'libraryRecipe', 'list', 'listAll', 'liveStatus', 'profile']);
      expect(Object.isFrozen(read)).toBe(true);
      expect(Object.values(read).every((v) => typeof v === 'function')).toBe(true);
      // Nothing reachable in the context is strapi or a query handle
      const reachable = [ctx, read, ctx.grant];
      for (const o of reachable) for (const key of ['strapi', 'db', 'documents', 'query', 'entityService']) expect(key in (o as object)).toBe(false);
      expect(Object.keys(ctx.grant as object).sort()).toEqual(['areas', 'clientHost', 'clientId', 'connector', 'consentVersion', 'grantId', 'includeHealthConnect', 'scope', 'userDocumentId', 'userId']);
    } finally {
      registry().unregisterTool('test_context');
    }
  });

  it('the text twin always equals the structured content', async () => {
    const call = messageOf(await modernCall(await issue(alice.id), 'test_weights'));
    expect(JSON.parse(call.result.content[0].text)).toEqual(call.result.structuredContent);
  });

  it('owner-scoped: each user sees only their own rows, paged by an opaque cursor', async () => {
    const aliceToken = await issue(alice.id);
    const first = messageOf(await modernCall(aliceToken, 'test_weights')).result.structuredContent;
    expect(first.entries.map((e: { weightKg: number }) => e.weightKg)).toEqual([60, 59.5]);
    const second = messageOf(await modernCall(aliceToken, 'test_weights', { cursor: first.nextCursor })).result.structuredContent;
    expect(second.entries.map((e: { weightKg: number }) => e.weightKg)).toEqual([59, 58.4]);
    expect(second.nextCursor).toBeNull();
    const bobs = messageOf(await modernCall(await issue(bob.id), 'test_weights')).result.structuredContent;
    expect(bobs.entries.map((e: { weightKg: number }) => e.weightKg)).toEqual([70]);
  });

  it('a cursor from another user, a forged one, or garbage is refused (isError, no data)', async () => {
    const first = messageOf(await modernCall(await issue(alice.id), 'test_weights')).result.structuredContent;
    const bobToken = await issue(bob.id);
    for (const cursor of [first.nextCursor, `${first.nextCursor}x`, 'garbage']) {
      const answer = messageOf(await modernCall(bobToken, 'test_weights', { cursor })).result;
      expect(answer.isError).toBe(true);
      expect(answer.structuredContent).toBeUndefined();
      expect(answer.content[0].text).toMatch(/cursor is not valid/);
    }
  });

  it('a failing tool is isError with neutral text; a too-large result is refused; both are audited without data', async () => {
    const raw = await issue(alice.id);
    const failed = messageOf(await modernCall(raw, 'test_fail')).result;
    expect(failed.isError).toBe(true);
    expect(failed.content[0].text).not.toContain('boom');
    const big = messageOf(await modernCall(raw, 'test_big')).result;
    expect(big.isError).toBe(true);
    expect(big.content[0].text).toMatch(/too large/);
    const rows = await getStrapi().db.query('plugin::end-users-mcp.mcp-audit').findMany({ where: { tool: { $in: ['test_fail', 'test_big'] } } });
    expect(rows.map((r: { status: string }) => r.status).sort()).toEqual(['error', 'too_large']);
    expect(JSON.stringify(rows)).not.toContain('xxxxxxxx');
  });
});

describe('per-user rate limit', () => {
  it('past the per-minute limit: 429 with Retry-After', async () => {
    getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 2, perDay: 100_000 });
    try {
      const raw = await issue(bob.id);
      expect((await modernCall(raw, 'test_weights')).status).toBe(200);
      expect((await modernCall(raw, 'test_weights')).status).toBe(200);
      const third = await modernCall(raw, 'test_weights');
      expect(third.status).toBe(429);
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
    }
  });
});

describe('SEC-029/030/031: batches, body size, Health Connect in owned reads', () => {
  it('a JSON-RPC batch is refused (4xx) and runs no tool, whatever the limit', async () => {
    const raw = await issue(alice.id);
    const before = await getStrapi().db.query('plugin::end-users-mcp.mcp-audit').count({});
    const batch = Array.from({ length: 50 }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: 'test_weights', arguments: {} } }));
    const res = await request().post(MCP).set('Host', HOST).set('Authorization', `Bearer ${raw}`).set('Accept', 'application/json, text/event-stream').set('Content-Type', 'application/json').send(JSON.stringify(batch));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/Batch/);
    expect(await getStrapi().db.query('plugin::end-users-mcp.mcp-audit').count({})).toBe(before);
  });

  it('a body over 64 KB is refused unread (413)', async () => {
    const raw = await issue(alice.id);
    const res = await modernCall(raw, 'test_weights', { cursor: 'x'.repeat(900_000) });
    expect(res.status).toBe(413);
  });

  it('the cap holds on path variants the router accepts, and a compressed body is refused', async () => {
    const raw = await issue(alice.id);
    const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'test_weights', arguments: { cursor: 'x'.repeat(100_000) }, _meta: META } });
    for (const path of [`${MCP}/`, MCP.toUpperCase(), `${MCP}//`]) {
      const res = await request().post(path).set('Host', HOST).set('Authorization', `Bearer ${raw}`).set('Content-Type', 'application/json').send(big);
      expect([413, 404, 405]).toContain(res.status);
      expect(res.status).not.toBe(200);
    }
    const gz = await request().post(MCP).set('Host', HOST).set('Authorization', `Bearer ${raw}`).set('Content-Type', 'application/json').set('Content-Encoding', 'gzip').send(Buffer.from([0x1f, 0x8b]));
    expect(gz.status).toBe(415);
  });

  it('a banned Member gets 401 on tools/call', async () => {
    const dan = await createUser({ role: 'Member', name: 'Dan Sample' });
    await shareWithApps(dan.documentId);
    const row = await userRow(dan.documentId);
    const raw = await issue(row.id);
    expect((await modernCall(raw, 'test_weights')).status).toBe(200);
    await getStrapi().db.query('plugin::end-users.user').update({ where: { id: row.id }, data: { banned: true } });
    expect((await modernCall(raw, 'test_weights')).status).toBe(401);
  });

  it('listOwned leaves Health Connect rows out unless the grant shares them, and refuses a caller-set source', async () => {
    await getStrapi().db.query('api::weight-entry.weight-entry').create({ data: { owner: bob.id, clientId: randomBytes(16).toString('hex'), localDate: '2026-11-25', measuredAt: new Date('2026-11-25T08:00:00Z'), weightKg: 71, source: 'health_connect' } });
    const sources = async (includeHealthConnect: boolean) =>
      (await listOwned(getStrapi(), 'api::weight-entry.weight-entry', { userId: bob.id, areas: legacyAreas(includeHealthConnect) }, { fields: ['source'], limit: 50 })).rows.map((r) => r.source).sort();
    expect(await sources(false)).toEqual(['manual']);
    expect(await sources(true)).toEqual(['health_connect', 'manual']);
    await expect(listOwned(getStrapi(), 'api::weight-entry.weight-entry', { userId: bob.id, areas: legacyAreas(false) }, { fields: ['source'], where: { source: 'health_connect' }, limit: 5 })).rejects.toThrow(/source/);
  });
});
