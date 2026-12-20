/** Helpers for the connector's write tests (M7b): users, grants with areas, and MCP calls. */
import { randomBytes } from 'node:crypto';

import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { getStrapi, request } from './strapi';
import { as, createUser, shareWithApps } from './users';

export const HOST = 'localhost:1337';
export const MCP = '/api/fitness/mcp';
export const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
export const BOTH = 'nokaru.read nokaru.write';
export const WRITE_ALL = { meals: 'write', weights: 'write', days_off: 'write', gym: 'read', checkins: 'read', steps: 'read', water: 'read', targets: 'read', health_connect: 'none', hurt_reports: 'none' };
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };

export const q = (uid: string) => getStrapi().db.query(uid);
export const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export type McpUser = { id: number; documentId: string; token: string; tz: string };

export async function seedUser(name: string, timezone = 'UTC'): Promise<McpUser> {
  const made = await createUser({ role: 'Member', name });
  const row = await q('plugin::end-users.user').findOne({ where: { documentId: made.documentId } });
  await shareWithApps(made.documentId);
  const profile = { heightCm: 170, birthDate: '1990-01-01', sex: 'male', activityLevel: 'sedentary', goalWeightKg: 50, startWeightKg: 60, startDate: '2026-01-01', units: 'metric', timezone, theme: 'dark' };
  const res = await request().put('/api/me/profile').set(as(made.token)).send({ data: profile });
  if (res.status !== 200) throw new Error(`profile: ${res.status}`);
  return { id: row.id as number, documentId: made.documentId, token: made.token, tz: timezone };
}

/** A live grant with `areas` and an access token of `scope` for it. */
export async function issueGrant(u: McpUser, areas: Record<string, string> | null, scope = BOTH, clientHost = 'claude.ai') {
  const grant = await q('plugin::end-users-mcp.mcp-grant').create({ data: { user: u.id, clientId: CLIENT, clientHost, scope, includeHealthConnect: false, areas, ceiling: areas } });
  const raw = randomBytes(32).toString('base64url');
  await q('plugin::end-users-mcp.mcp-token').create({
    data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: grant.id, clientId: CLIENT, resource: `http://${HOST}${MCP}`, scope, expiresAt: new Date(Date.now() + 3600_000) },
  });
  return { raw, grantId: grant.id as number, documentId: grant.documentId as string };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- read loosely
export type RpcAnswer = { result?: any; error?: { message: string } };

export const rpc = async (token: string, method: string, params: Record<string, unknown> = {}, name?: string): Promise<RpcAnswer> => {
  const req = request()
    .post(MCP)
    .set('Host', HOST)
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('MCP-Protocol-Version', '2026-07-28')
    .set('Mcp-Method', method);
  if (name) req.set('Mcp-Name', name);
  const res = await req.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }));
  if (res.status !== 200) throw new Error(`MCP ${method}: HTTP ${res.status}`);
  return JSON.parse(res.text) as RpcAnswer;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- read loosely
export const listTools = async (token: string) => (await rpc(token, 'tools/list')).result.tools as Array<{ name: string; annotations: any; inputSchema: any }>;
export const callTool = (token: string, name: string, args: Record<string, unknown>) => rpc(token, 'tools/call', { name, arguments: args }, name);
export const okOf = (answer: RpcAnswer) => {
  expect(answer.result?.isError).toBeFalsy();
  return answer.result.structuredContent;
};
export const errorOf = (answer: RpcAnswer): string => {
  if (answer.error) return answer.error.message;
  expect(answer.result?.isError).toBe(true);
  return answer.result.content[0].text as string;
};
