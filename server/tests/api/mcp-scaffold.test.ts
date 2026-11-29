import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const MCP = '/api/end-users-mcp/mcp';
const TYPES = ['mcp-client', 'mcp-grant', 'mcp-code', 'mcp-token', 'mcp-audit'].map((t) => `plugin::end-users-mcp.${t}`);

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

describe('end-users-mcp: Host and Origin guard (no publicUrl: local only)', () => {
  it('a local Host with no Origin passes the guard (then the bearer gate: 401)', async () => {
    const res = await request().post(MCP).send({});
    expect(res.status).toBe(401);
  });

  it('a foreign Host is 403 (DNS rebinding)', async () => {
    const res = await request().post(MCP).set('Host', 'evil.example.test').send({});
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'forbidden', error_description: 'Host not allowed' });
  });

  it('a foreign Origin is 403, and no CORS header is sent', async () => {
    const res = await request().post(MCP).set('Origin', 'https://evil.example.test').send({});
    expect(res.status).toBe(403);
    expect(res.body.error_description).toBe('Origin not allowed');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('a local Origin passes', async () => {
    const res = await request().post(MCP).set('Origin', 'http://localhost:6274').send({});
    expect(res.status).toBe(401);
  });

  it('a malformed Origin is 403', async () => {
    const res = await request().post(MCP).set('Origin', 'not a url').send({});
    expect(res.status).toBe(403);
  });
});

describe('end-users-mcp: GET and DELETE are never served', () => {
  it.each(['get', 'delete'] as const)('%s is 405 with Allow: POST', async (method) => {
    const res = await request()[method](MCP);
    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe('POST');
  });

  it('the guard runs before the 405 (a foreign Host is still 403)', async () => {
    const res = await request().get(MCP).set('Host', 'evil.example.test');
    expect(res.status).toBe(403);
  });
});

describe('end-users-mcp: the private stores', () => {
  it('the five types exist, hidden from the content manager and the content-type builder', () => {
    for (const uid of TYPES) {
      const ct = getStrapi().contentType(uid as never) as unknown as { pluginOptions: Record<string, { visible: boolean }> };
      expect(ct).toBeDefined();
      expect(ct.pluginOptions['content-manager'].visible).toBe(false);
      expect(ct.pluginOptions['content-type-builder'].visible).toBe(false);
    }
  });

  it('no Content API route reads them', async () => {
    for (const path of ['mcp-clients', 'mcp-grants', 'mcp-codes', 'mcp-tokens', 'mcp-audits']) {
      const res = await request().get(`/api/end-users-mcp/${path}`);
      expect(res.status).toBe(404);
    }
  });
});

describe('end-users-mcp: the audit log', () => {
  it('writes only its fields: no arguments, results or tokens', async () => {
    const audit = getStrapi().plugin('end-users-mcp').service('audit');
    await audit.record({
      clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      tool: 'get_day_summary',
      scope: 'nokaru.read',
      status: 'ok',
      latencyMs: 12,
      resultChars: 340,
      arguments: { food: 'argument-marker' },
      result: 'secret health data',
      token: 'abc',
    } as never);
    const rows = await getStrapi().db.query('plugin::end-users-mcp.mcp-audit').findMany({});
    expect(rows).toHaveLength(1);
    const text = JSON.stringify(rows[0]);
    expect(text).not.toContain('secret health data');
    expect(text).not.toContain('argument-marker');
    expect(rows[0]).toMatchObject({ tool: 'get_day_summary', status: 'ok', latencyMs: 12, resultChars: 340 });
  });

  it('a failed write never throws', async () => {
    const audit = getStrapi().plugin('end-users-mcp').service('audit');
    await expect(audit.record({ status: 'ok', userId: 999999 })).resolves.toBeUndefined();
  });
});
