/**
 * Live gym logging through the connector, the server (docs/contracts/mcp-live-gym.md §2, §3, §5–§9,
 * §10 "Server" and Security's): the app's snapshot and command endpoints, the gym connector as its
 * own OAuth resource with its own tools and area level, the tools on the projection, the caps, the
 * audit, the purge and the account. The races are in mcp-live-gym-races.test.ts.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { OWNED_UIDS, deleteAccountData } from '../../src/lib/account-data';
import { EXCLUDED } from '../../src/lib/export/build';
import { readZip } from '../../src/lib/export/zip';
import { AREAS, LIVE_COMMAND, LIVE_SESSION, LIVE_UIDS, NOT_IN_LEGACY, effectiveAreas, legacyAreas, planAreaChange } from '../../src/lib/mcp-areas';
import { LIVE_MAX_PENDING, liveWriters, purgeLive } from '../../src/lib/mcp-live';
import { CONSENT_GYM_WORDING_VERSION } from '../../src/plugins/end-users-mcp/server/lib/copy';
import { hashToken, type AccessGrant } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { BOTH, HOST, MCP, WRITE_ALL, callTool, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, pgSchema, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const GYM_MCP = '/api/fitness/gym/mcp';
const GRANT = 'plugin::end-users-mcp.mcp-grant';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const LIVE_TOOLS = ['workout_status', 'log_set', 'do_later', 'undo_last'];

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

/** A grant on the gym connector, on its wording, and an access token for the gym resource. */
async function issueGym(u: McpUser, level: 'read' | 'write' | 'none' = 'write', opts: { consentVersion?: string; areas?: Record<string, string> } = {}) {
  const areas = opts.areas ?? { gym: level };
  const scope = level === 'write' ? BOTH : 'nokaru.read';
  const grant = await q(GRANT).create({
    data: { user: u.id, clientId: CLIENT, clientHost: 'claude.ai', scope, includeHealthConnect: false, areas, ceiling: areas, connector: 'gym', consentVersion: opts.consentVersion ?? CONSENT_GYM_WORDING_VERSION },
  });
  const raw = randomBytes(32).toString('base64url');
  await q('plugin::end-users-mcp.mcp-token').create({
    data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: grant.id, clientId: CLIENT, resource: `http://${HOST}${GYM_MCP}`, scope, expiresAt: new Date(Date.now() + 3600_000) },
  });
  return { raw, grantId: grant.id as number, documentId: grant.documentId as string };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- read loosely
type Rpc = { status: number; result?: any; error?: { message: string } };
async function rpcAt(path: string, token: string, method: string, params: Record<string, unknown> = {}, name?: string): Promise<Rpc> {
  const req = request()
    .post(path)
    .set('Host', HOST)
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('MCP-Protocol-Version', '2026-07-28')
    .set('Mcp-Method', method);
  if (name) req.set('Mcp-Name', name);
  const res = await req.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }));
  if (res.status !== 200) return { status: res.status };
  return { status: 200, ...(JSON.parse(res.text) as object) };
}
const toolsAt = async (path: string, token: string) => ((await rpcAt(path, token, 'tools/list')).result.tools as Array<{ name: string; annotations: Record<string, unknown> }>).map((t) => t.name).sort();
const gym = (token: string, name: string, args: Record<string, unknown> = {}) => rpcAt(GYM_MCP, token, 'tools/call', { name, arguments: args }, name);
/** A tool's structured answer (never an isError). */
const said = async (token: string, name: string, args: Record<string, unknown> = {}) => {
  const answer = await gym(token, name, args);
  expect(answer.result?.isError).toBeFalsy();
  return answer.result.structuredContent as { say: string; status: string; current: Record<string, unknown> | null; next: Record<string, unknown> | null; pendingOnPhone: number; undid?: string };
};

const ref = (exerciseId: string, setIndex: number) => ({ exerciseId, setIndex });
/** Leg press (a warm-up done, then 3 working sets at 60 lb) and chest press (2 sets at 25 lb). */
const snap = (over: Record<string, unknown> = {}) => ({
  sessionClientId: randomUUID(),
  openedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
  version: 0,
  units: 'lb',
  current: { exerciseId: 'leg-press', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 3, reps: 8, weight: 60 },
  next: { exerciseId: 'chest-press', sets: 2, reps: 10, weight: 25 },
  restEndsAt: null,
  queue: [ref('leg-press', 1), ref('leg-press', 2), ref('leg-press', 3), ref('chest-press', 4), ref('chest-press', 5)],
  exercises: [
    {
      exerciseId: 'leg-press',
      sets: [
        { setIndex: 0, warmup: true, reps: 10, weight: 30, done: true },
        { setIndex: 1, warmup: false, reps: 8, weight: 60, done: false },
        { setIndex: 2, warmup: false, reps: 8, weight: 60, done: false },
        { setIndex: 3, warmup: false, reps: 8, weight: 60, done: false },
      ],
    },
    {
      exerciseId: 'chest-press',
      sets: [
        { setIndex: 4, warmup: false, reps: 10, weight: 25, done: false },
        { setIndex: 5, warmup: false, reps: 10, weight: 25, done: false },
      ],
    },
  ],
  ...over,
});

const put = (u: McpUser, body: unknown) => request().put('/api/me/live-session').set(as(u.token)).send(body as object);
const pendingOf = (u: McpUser, session: string) => request().get(`/api/me/live-commands?session=${session}&status=pending`).set(as(u.token));
const commandsOf = (u: McpUser) => q(LIVE_COMMAND).findMany({ where: { ownerId: u.id }, orderBy: { id: 'asc' } });
const liveAudits = (grantId: number) => q(AUDIT).findMany({ where: { grantId, live: true }, orderBy: { id: 'asc' } });

describe('the app endpoints (§2, §3)', () => {
  it('take an app session only: an MCP token of either connector is 401', async () => {
    const u = await seedUser('Lena Liveapp');
    const main = await issueGrant(u, WRITE_ALL);
    const g = await issueGym(u);
    const id = randomUUID();
    for (const token of [main.raw, g.raw]) {
      expect((await request().put('/api/me/live-session').set(as(token)).send(snap())).status).toBe(401);
      expect((await request().delete('/api/me/live-session').set(as(token))).status).toBe(401);
      expect((await request().get(`/api/me/live-commands?session=${id}`).set(as(token))).status).toBe(401);
      expect((await request().post(`/api/me/live-commands/${id}/result`).set(as(token)).send({ status: 'applied' })).status).toBe(401);
    }
    // No token at all: the Public role has no such route
    expect([401, 403]).toContain((await request().put('/api/me/live-session').send(snap())).status);
  });

  it('PUT answers voice: true only with a live gym grant at write', async () => {
    const u = await seedUser('Vic Voiceflag');
    expect((await put(u, snap())).body).toEqual({ voice: false });
    await issueGrant(u, WRITE_ALL);
    await issueGym(u, 'read');
    expect((await put(u, snap({ version: 0 }))).body).toEqual({ voice: false });
    const g = await issueGym(u, 'write');
    expect((await put(u, snap())).body).toEqual({ voice: true });
    await getStrapi().plugin('end-users-mcp').service('oauth').revokeGrant(g.grantId);
    expect((await put(u, snap())).body).toEqual({ voice: false });
  });

  it('version is per session: lower is 409 stale_snapshot, equal is 200, a new session starts at 0', async () => {
    const u = await seedUser('Vera Version');
    const s = snap({ version: 3 });
    expect((await put(u, s)).status).toBe(200);
    const lower = await put(u, { ...s, version: 2 });
    expect([lower.status, lower.body.error.details.code]).toEqual([409, 'stale_snapshot']);
    expect((await put(u, { ...s, version: 3 })).status).toBe(200);
    expect((await put(u, { ...s, version: 4 })).status).toBe(200);
    // A new draft (opened later) starts again at 0
    const fresh = snap({ version: 0, openedAt: new Date(Date.now() - 60_000).toISOString() });
    expect((await put(u, fresh)).status).toBe(200);
    const row = await q(LIVE_SESSION).findOne({ where: { ownerId: u.id } });
    expect([row.sessionClientId, row.version]).toEqual([fresh.sessionClientId, 0]);
  });

  it('the newest session takes over: a later openedAt replaces it and refuses the old pending commands; earlier or equal is 409', async () => {
    const u = await seedUser('Theo Takeover');
    const g = await issueGym(u);
    const old = snap({ openedAt: new Date(Date.now() - 30 * 60_000).toISOString() });
    await put(u, old);
    await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 60, confirm: true });

    for (const openedAt of [new Date(Date.now() - 40 * 60_000).toISOString(), old.openedAt]) {
      const refused = await put(u, snap({ openedAt }));
      expect([refused.status, refused.body.error.details.code]).toEqual([409, 'held_by_other_session']);
    }
    expect((await commandsOf(u)).map((c: { status: string }) => c.status)).toEqual(['pending', 'pending']);

    const newer = snap({ openedAt: new Date(Date.now() - 5 * 60_000).toISOString() });
    expect((await put(u, newer)).status).toBe(200);
    expect((await q(LIVE_SESSION).findOne({ where: { ownerId: u.id } })).sessionClientId).toBe(newer.sessionClientId);
    expect((await commandsOf(u)).map((c: { status: string; refusal: string }) => [c.status, c.refusal])).toEqual([
      ['refused', 'not_this_session'],
      ['refused', 'not_this_session'],
    ]);
    // Reported once, in the next answer
    const next = await said(g.raw, 'workout_status');
    expect(next.say).toContain('Your phone didn’t get the last 2 commands. Log them in the app.');
    expect((await said(g.raw, 'workout_status')).say).not.toContain('didn’t get');
  });

  it('any session may replace a stale snapshot (3 hours), and a stale one reads as no workout', async () => {
    const u = await seedUser('Stella Stale');
    const g = await issueGym(u);
    await put(u, snap({ openedAt: new Date(Date.now() - 10 * 60_000).toISOString() }));
    await q(LIVE_SESSION).update({ where: { ownerId: u.id }, data: { receivedAt: new Date(Date.now() - 3 * 3600_000 - 1000) } });
    expect((await said(g.raw, 'workout_status')).status).toBe('no_session');
    const earlier = snap({ openedAt: new Date(Date.now() - 60 * 60_000).toISOString() });
    expect((await put(u, earlier)).status).toBe(200);
    expect((await said(g.raw, 'workout_status')).status).toBe('in_workout');
    // Just under 3 hours is still open
    await q(LIVE_SESSION).update({ where: { ownerId: u.id }, data: { receivedAt: new Date(Date.now() - 3 * 3600_000 + 60_000) } });
    expect((await said(g.raw, 'workout_status')).status).toBe('in_workout');
  });

  it('refuses an openedAt more than 5 minutes ahead, an exerciseId outside the closed set, and any server-owned or extra field', async () => {
    const u = await seedUser('Fay Future');
    const ahead = await put(u, snap({ openedAt: new Date(Date.now() + 6 * 60_000).toISOString() }));
    expect([ahead.status, ahead.body.error.details.code]).toEqual([400, 'opened_in_future']);
    expect((await put(u, snap({ openedAt: new Date(Date.now() + 4 * 60_000).toISOString() }))).status).toBe(200);
    expect((await put(u, snap({ queue: [ref('my-own-lift', 1)] }))).status).toBe(400);
    for (const extra of [{ grantId: 1 }, { status: 'applied' }, { owner: 1 }, { receivedAt: new Date().toISOString() }, { note: 'Leg day' }]) {
      expect((await put(u, snap(extra))).status).toBe(400);
    }
    // The 400 names fields, never a value sent
    const bad = await put(u, snap({ units: 'stone-and-pounds' }));
    expect(JSON.stringify(bad.body)).not.toContain('stone-and-pounds');
  });

  it('DELETE closes the snapshot (only the named session when given) and refuses its pending commands', async () => {
    const u = await seedUser('Dee Delete');
    const g = await issueGym(u);
    const s = snap();
    await put(u, s);
    await said(g.raw, 'do_later', { clientId: randomUUID() });
    expect((await request().delete(`/api/me/live-session?session=${randomUUID()}`).set(as(u.token))).status).toBe(204);
    expect(await q(LIVE_SESSION).findOne({ where: { ownerId: u.id } })).not.toBeNull();
    expect((await request().delete('/api/me/live-session').set(as(u.token))).status).toBe(204);
    expect(await q(LIVE_SESSION).findOne({ where: { ownerId: u.id } })).toBeNull();
    expect((await commandsOf(u)).map((c: { refusal: string }) => c.refusal)).toEqual(['session_closed']);
    expect((await said(g.raw, 'workout_status')).status).toBe('no_session');
  });

  it('pending list and result are owner-scoped; the result takes only the enums and the first write wins', async () => {
    const a = await seedUser('Ana Owner');
    const b = await seedUser('Ben Other');
    const g = await issueGym(a);
    const s = snap();
    await put(a, s);
    const clientId = randomUUID();
    await said(g.raw, 'log_set', { clientId, reps: 8 });

    const listed = await pendingOf(a, s.sessionClientId);
    expect(listed.status).toBe(200);
    expect(listed.body.commands).toHaveLength(1);
    const cmd = listed.body.commands[0];
    expect(Object.keys(cmd).sort()).toEqual(['at', 'clientId', 'expectedSet', 'kind', 'reps', 'sessionClientId', 'undoes', 'unit', 'weight']);
    expect(cmd).toMatchObject({ clientId, kind: 'set_done', expectedSet: ref('leg-press', 1), reps: 8, weight: 60, unit: 'lb' });
    // Another user sees nothing and can't mark it
    expect((await pendingOf(b, s.sessionClientId)).body.commands).toEqual([]);
    expect((await request().post(`/api/me/live-commands/${clientId}/result`).set(as(b.token)).send({ status: 'applied' })).status).toBe(404);

    const post = (body: unknown) => request().post(`/api/me/live-commands/${clientId}/result`).set(as(a.token)).send(body as object);
    for (const body of [
      { status: 'applied', grantId: 9 },
      { status: 'done' },
      { status: 'refused' },
      { status: 'applied', refusal: 'changed' },
      { status: 'refused', refusal: 'because' },
      { status: 'applied', at: new Date().toISOString() },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect((await post({ status: 'refused', refusal: 'already_done' })).body).toEqual({ clientId, status: 'refused', refusal: 'already_done' });
    expect((await post({ status: 'applied' })).body).toEqual({ clientId, status: 'refused', refusal: 'already_done' });
    expect((await pendingOf(a, s.sessionClientId)).body.commands).toEqual([]);
    // The list's query takes only session and status
    expect((await request().get(`/api/me/live-commands?session=${s.sessionClientId}&grantId=1`).set(as(a.token))).status).toBe(400);
    expect((await request().get(`/api/me/live-commands?session=${s.sessionClientId}&status=refused`).set(as(a.token))).status).toBe(400);
    expect((await request().get('/api/me/live-commands?session=nope').set(as(a.token))).status).toBe(400);
  });

  it('a revoked or downgraded grant’s pending commands are never returned or applied: refused invalid on the server', async () => {
    const u = await seedUser('Rory Revoked');
    const keep = await issueGym(u);
    const lose = await issueGym(u);
    const down = await issueGym(u);
    const s = snap();
    await put(u, s);
    await said(keep.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    await said(lose.raw, 'do_later', { clientId: randomUUID() });
    await said(down.raw, 'undo_last', { clientId: randomUUID() });
    await said(down.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 60, confirm: true });
    expect((await said(keep.raw, 'workout_status')).pendingOnPhone).toBe(3);

    await getStrapi().plugin('end-users-mcp').service('oauth').revokeGrant(lose.grantId);
    await q(GRANT).update({ where: { id: down.grantId }, data: { areas: { gym: 'read' } } });
    // The projection already leaves them out
    expect((await said(keep.raw, 'workout_status')).pendingOnPhone).toBe(1);
    const listed = await pendingOf(u, s.sessionClientId);
    expect(listed.body.commands).toHaveLength(1);
    const rows = await commandsOf(u);
    expect(rows.map((r: { grantId: number; status: string; refusal: string | null }) => [r.grantId, r.status, r.refusal])).toEqual([
      [keep.grantId, 'pending', null],
      [lose.grantId, 'refused', 'invalid'],
      [down.grantId, 'refused', 'invalid'],
    ]);
  });
});

describe('the gym connector (§7)', () => {
  it('is its own resource: a token for one connector is refused at the other', async () => {
    const u = await seedUser('Rex Resource');
    const main = await issueGrant(u, WRITE_ALL);
    const g = await issueGym(u);
    expect((await rpcAt(GYM_MCP, main.raw, 'tools/list')).status).toBe(401);
    expect((await rpcAt(MCP, g.raw, 'tools/list')).status).toBe(401);
    // A gym-connector grant behind a token minted for the main resource is refused too
    const raw = randomBytes(32).toString('base64url');
    await q('plugin::end-users-mcp.mcp-token').create({
      data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: g.grantId, clientId: CLIENT, resource: `http://${HOST}${MCP}`, scope: BOTH, expiresAt: new Date(Date.now() + 3600_000) },
    });
    expect((await rpcAt(MCP, raw, 'tools/list')).status).toBe(401);
    const prm = await request().get(`/.well-known/oauth-protected-resource${GYM_MCP}`).set('Host', HOST);
    expect(prm.body).toMatchObject({ resource: `http://${HOST}${GYM_MCP}`, resource_name: 'Nokaru gym' });
  });

  it('the main connector lists every tool, the live ones included; the gym one only its own (mcp-one-connector.md §1, §4)', async () => {
    const u = await seedUser('Lou Lists');
    const main = await issueGrant(u, { ...WRITE_ALL, gym: 'write' });
    const g = await issueGym(u, 'write');
    const r = await issueGym(u, 'read');
    const mainTools = await toolsAt(MCP, main.raw);
    expect(mainTools).toEqual(expect.arrayContaining([...LIVE_TOOLS, 'get_gym', 'set_pushup_rung']));
    expect(await toolsAt(GYM_MCP, g.raw)).toEqual([...LIVE_TOOLS].sort());
    // Listed whatever the level: a gym grant at read lists all four, and its log_set is area_off
    expect(await toolsAt(GYM_MCP, r.raw)).toEqual([...LIVE_TOOLS].sort());
    await put(u, snap());
    const off = await gym(r.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    expect(off.result.structuredContent).toMatchObject({ status: 'area_off', area: 'gym' });
    // A main tool called by name on the gym connector: unknown there, runs nothing
    const other = await gym(g.raw, 'get_gym');
    expect(other.result?.isError === true || Boolean(other.error)).toBe(true);
    expect(await commandsOf(u)).toEqual([]);
  });

  it('the annotations: read-only status, the commands not destructive and idempotent', async () => {
    const u = await seedUser('Ann Annotations');
    const g = await issueGym(u);
    const tools = (await rpcAt(GYM_MCP, g.raw, 'tools/list')).result.tools as Array<{ name: string; annotations: Record<string, unknown> }>;
    for (const t of tools) {
      if (t.name === 'workout_status') expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      else expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    }
  });

  it('a gym grant holds only gym, whatever is stored or a PATCH posts', async () => {
    expect(effectiveAreas({ gym: 'write', meals: 'write', health_connect: 'read' }, true, 'gym')).toEqual({ gym: 'write' });
    expect(effectiveAreas(null, true, 'gym')).toEqual({});

    const u = await seedUser('Pat Patch');
    const g = await issueGym(u, 'read', { areas: { gym: 'read' } });
    await q(GRANT).update({ where: { id: g.grantId }, data: { ceiling: { gym: 'write', meals: 'write' } } });
    const res = await request()
      .patch(`/api/me/connected-apps/${g.documentId}`)
      .set(as(u.token))
      .send({ areas: { gym: 'write', meals: 'write', weights: 'write' }, gymLineShown: true });
    expect(res.status).toBe(200);
    expect(res.body.areas).toEqual({ gym: 'write' });
    expect((await q(GRANT).findOne({ where: { id: g.grantId } })).areas).toEqual({ gym: 'write' });
    // The list shows the grant on its own connector
    const list = await request().get('/api/me/connected-apps').set(as(u.token));
    expect(list.body.apps.find((a: { id: string }) => a.id === g.documentId)).toMatchObject({ connector: 'gym', areas: { gym: 'write' } });
  });

  it('gym write on the main connector runs the live tools and set_pushup_rung; at gym read, workout_status is area_off (mcp-one-connector.md §1)', async () => {
    expect(AREAS.gym).toBe('write');
    expect(effectiveAreas({ gym: 'write' }, false, 'main')).toEqual({ gym: 'write' });
    // A preset never raises gym above read, and raising it needs the app's Gym line (§3)
    const plan = planAreaChange({ current: { gym: 'read' }, requested: {}, preset: 'read_write_all' });
    expect(plan.ok && plan.next.gym).toBe('read');
    expect(planAreaChange({ current: {}, requested: { gym: 'write' } })).toEqual({ ok: false, code: 'gym_line_required' });
    const u = await seedUser('Main Gym Write');
    await put(u, snap());
    const w = await issueGrant(u, { gym: 'write' });
    const status = await rpcAt(MCP, w.raw, 'tools/call', { name: 'workout_status', arguments: {} }, 'workout_status');
    expect(status.result.structuredContent).toMatchObject({ status: 'in_workout' });
    const logged = await rpcAt(MCP, w.raw, 'tools/call', { name: 'log_set', arguments: { clientId: randomUUID(), reps: 8 } }, 'log_set');
    expect(logged.result.structuredContent).toMatchObject({ status: 'saved' });
    expect(await commandsOf(u)).toHaveLength(1);
    const rung = await rpcAt(MCP, w.raw, 'tools/call', { name: 'set_pushup_rung', arguments: { rung: 'wall' } }, 'set_pushup_rung');
    expect(rung.result?.isError).toBeFalsy();
    const r = await issueGrant(u, { gym: 'read' });
    const presence = await rpcAt(MCP, r.raw, 'tools/call', { name: 'workout_status', arguments: {} }, 'workout_status');
    expect(presence.result.structuredContent).toEqual({ say: 'Gym changes are off. Turn them on in Nokaru › Settings › Claude access.', status: 'area_off', area: 'gym' });
    expect(JSON.stringify(presence)).not.toContain('leg');
  });

  it('undo across the two connectors is nothing_to_undo', async () => {
    const u = await seedUser('Una Undo');
    await put(u, snap());
    const main = await issueGrant(u, { gym: 'write' });
    const g = await issueGym(u, 'write');
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 })).status).toBe('saved');
    const undo = await rpcAt(MCP, main.raw, 'tools/call', { name: 'undo_last', arguments: { clientId: randomUUID() } }, 'undo_last');
    expect(undo.result.structuredContent).toMatchObject({ status: 'nothing_to_undo' });
  });

  it('NOT_IN_LEGACY is unchanged and a legacy grant still reads gym, never the live types', async () => {
    expect(NOT_IN_LEGACY).toEqual(['water', 'checkins', 'foods', 'body', 'recipes', 'day_tags', 'sensitive_tags', 'food_profile', 'goal']);
    expect(legacyAreas(false).gym).toBe('read');
    const u = await seedUser('Lee Legacy');
    const legacy = await issueGrant(u, null, 'nokaru.read');
    expect(await toolsAt(MCP, legacy.raw)).toEqual(expect.arrayContaining(['get_gym', 'list_workouts', 'get_next_session']));
  });

  it('no wording gate (mcp-one-connector.md §3): a gym grant on another wording reads and logs at gym write', async () => {
    const u = await seedUser('Wren Wording');
    await put(u, snap());
    const older = await issueGym(u, 'write', { consentVersion: 'draft-B-areas-write-2026-12-01' });
    expect((await said(older.raw, 'workout_status')).status).toBe('in_workout');
    expect((await said(older.raw, 'log_set', { clientId: randomUUID(), reps: 8 })).status).toBe('saved');
  });
});

describe('the tools (§5, §6, §8)', () => {
  it('without an open snapshot: "not in a workout", which still counts', async () => {
    const u = await seedUser('Nia Nosession');
    const g = await issueGym(u);
    const answer = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    expect(answer).toMatchObject({ status: 'no_session', say: 'You’re not in a workout. Start it in the app first.', current: null, pendingOnPhone: 0 });
    expect(await liveAudits(g.grantId)).toHaveLength(1);
    expect(await commandsOf(u)).toEqual([]);
  });

  it('logs from the projection: "done" twice is set 1 then set 2, before the phone catches up; at is the server time', async () => {
    const u = await seedUser('Paz Projection');
    const g = await issueGym(u);
    await put(u, snap());
    const status = await said(g.raw, 'workout_status');
    expect(status.say).toBe('Leg press, set 1 of 3: 8 at 60 pounds.');
    const before = Date.now();
    const first = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    expect(first.status).toBe('saved');
    expect(first.say).toBe('Saved 8 at 60 pounds; your phone will show it when you open Nokaru. Next: set 2 of 3: 8 at 60 pounds.');
    const second = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 9 });
    expect(second.current).toMatchObject({ exerciseId: 'leg-press', setIndex: 3, setNo: 3 });
    expect(second.pendingOnPhone).toBe(2);
    const third = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 10 });
    expect(third.say).toContain('That was the last set of leg press. Next: chest press, 2 sets of 10 at 25 pounds.');
    const rows = await commandsOf(u);
    expect(rows.map((r: { setIndex: number }) => r.setIndex)).toEqual([1, 2, 3]);
    for (const r of rows) {
      expect(r.grantId).toBe(g.grantId);
      expect(new Date(r.at).getTime()).toBeGreaterThanOrEqual(before - 1000);
      expect(new Date(r.at).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    }
    const status2 = await said(g.raw, 'workout_status');
    expect(status2.say).toContain('Chest press, set 1 of 2: 10 at 25 pounds.');
    expect(status2.say).toContain('Your phone hasn’t caught up yet');
  });

  it('a client can’t set the server’s fields: grantId, status, refusal, at, sessionClientId or the set are refused', async () => {
    const u = await seedUser('Cal Clientfields');
    const g = await issueGym(u);
    await put(u, snap());
    for (const extra of [{ grantId: 1 }, { status: 'applied' }, { refusal: 'invalid' }, { at: '2026-01-01T00:00:00Z' }, { sessionClientId: randomUUID() }, { expectedSet: ref('leg-press', 3) }]) {
      const answer = await gym(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, ...extra });
      expect(answer.result?.isError === true || Boolean(answer.error)).toBe(true);
    }
    expect(await commandsOf(u)).toEqual([]);
  });

  it('a repeated clientId answers the first result and writes once; another grant’s clientId is refused', async () => {
    const u = await seedUser('Ida Idempotent');
    const g = await issueGym(u);
    const h = await issueGym(u);
    await put(u, snap());
    const clientId = randomUUID();
    await said(g.raw, 'log_set', { clientId, reps: 8 });
    const again = await said(g.raw, 'log_set', { clientId, reps: 12, weight: 90 });
    expect(again.status).toBe('saved');
    expect(await commandsOf(u)).toHaveLength(1);
    expect((await gym(h.raw, 'log_set', { clientId, reps: 8 })).result.isError).toBe(true);
    expect(await commandsOf(u)).toHaveLength(1);
  });

  it('the same numbers within 60 seconds ask first (never merged), and confirm logs it', async () => {
    const u = await seedUser('Remy Repeat');
    const g = await issueGym(u);
    await put(u, snap());
    await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 60 });
    const asked = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 60 });
    expect(asked).toMatchObject({ status: 'needs_confirmation', say: 'You logged 8 at 60 pounds a moment ago. Log another set?' });
    expect(await commandsOf(u)).toHaveLength(1);
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 60, confirm: true })).status).toBe('saved');
    expect(await commandsOf(u)).toHaveLength(2);
    // Past 60 seconds it isn't a repeat
    await q(LIVE_COMMAND).updateMany({ where: { ownerId: u.id }, data: { at: new Date(Date.now() - 61_000) } });
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 60 })).status).toBe('saved');
  });

  it('the plausibility check asks first (a tenfold slip, 25% off the plan, reps 0 or 31); confirm logs it', async () => {
    const u = await seedUser('Pia Plausible');
    const g = await issueGym(u);
    await put(u, snap());
    const tenfold = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 6 });
    expect(tenfold).toMatchObject({ status: 'needs_confirmation', say: '6 pounds, not 60? Tell me to log it, or say the right weight.' });
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 75 })).status).toBe('needs_confirmation');
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 0 })).status).toBe('needs_confirmation');
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 31 })).status).toBe('needs_confirmation');
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 0 })).status).toBe('needs_confirmation');
    // 6 kg on a 60 lb plan is converted first: 13.2 lb, far from the plan (asked), not a tenfold slip of 6
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 6, unit: 'kg' })).say).toBe('6 kilograms, not 27.22? Tell me to log it, or say the right weight.');
    // 60 lb said as 27 kg is near the plan: no question
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 27, unit: 'kg' })).status).toBe('saved');
    expect(await commandsOf(u)).toHaveLength(1);
    expect((await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 6, confirm: true })).status).toBe('saved');
    expect((await commandsOf(u)).map((c: { weight: number; unit: string }) => [Number(c.weight), c.unit])).toEqual([
      [27, 'kg'],
      [6, 'lb'],
    ]);
    // Every attempt counted, the questions included
    expect(await liveAudits(g.grantId)).toHaveLength(8);
  });

  it('do_later moves the lift to the end', async () => {
    const u = await seedUser('Dov Dolater');
    const g = await issueGym(u);
    await put(u, snap());
    const answer = await said(g.raw, 'do_later', { clientId: randomUUID() });
    expect(answer.say).toBe('Moved leg press to later. Next: chest press, 2 sets of 10 at 25 pounds.');
    expect(answer.current).toMatchObject({ exerciseId: 'chest-press', setIndex: 4 });
  });

  it('app-config answers liveVariant: true, so the app sends variant only to a server that takes it', async () => {
    expect((await request().get('/api/app-config')).body.liveVariant).toBe(true);
  });

  it('an assisted lift (#1125): its weight is said as help, marked help: true, and a drop set is more help', async () => {
    const u = await seedUser('Ash Assisted');
    const g = await issueGym(u);
    const pull = (setIndex: number) => ({ setIndex, warmup: false, reps: 8, weight: 40, done: false });
    const press = (setIndex: number) => ({ setIndex, warmup: false, reps: 10, weight: 25, done: false });
    // The pull-down slot, done on the assisted pull-up machine (40 lb of help), then chest press
    await put(
      u,
      snap({
        // The phone takes voice weight changes (set_next_weight), as mcp-voice-control.test's sessions do
        accepts: ['set_weight'],
        current: { exerciseId: 'lat-pulldown', variant: 'assisted-pullup', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 3, reps: 8, weight: 40 },
        next: { exerciseId: 'chest-press', sets: 2, reps: 10, weight: 25 },
        queue: [ref('lat-pulldown', 1), ref('lat-pulldown', 2), ref('lat-pulldown', 3), ref('chest-press', 4), ref('chest-press', 5)],
        exercises: [
          { exerciseId: 'lat-pulldown', variant: 'assisted-pullup', sets: [pull(1), pull(2), pull(3)] },
          { exerciseId: 'chest-press', sets: [press(4), press(5)] },
        ],
      })
    ).expect(200);
    const status = await said(g.raw, 'workout_status');
    expect(status.say).toContain('set 1 of 3: 8 with 40 pounds of help.');
    expect(status.current).toMatchObject({ variant: 'assisted-pullup', help: true });
    // The loaded lift next isn't help
    expect(status.next).not.toHaveProperty('help');

    // A drop set is more help: 55 lb (well above the plan) is saved without asking
    const drop = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8, weight: 55, tag: 'drop' });
    expect(drop.status).toBe('saved');
    expect(drop.say).toContain('Saved 8 with 55 pounds of help');
    // Less help is harder: a "drop" at 25 lb is asked about, in help words
    const harder = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 7, weight: 25, tag: 'drop' });
    expect(harder.status).toBe('needs_confirmation');
    expect(harder.say).toBe('25 pounds of help, not 40? Tell me to log it, or say the right amount of help.');

    // set_next_weight says help too (a voice-control tool: the main connector serves it, not the gym one)
    const main = await issueGrant(u, { ...WRITE_ALL, gym: 'write' }, BOTH);
    const changed = okOf(await callTool(main.raw, 'set_next_weight', { clientId: randomUUID(), weight: 35 })) as { status: string; say: string };
    expect(changed.status).toBe('saved');
    expect(changed.say).toContain('now has 35 pounds of help for the sets left');
  });

  it('a variant (1.9.1) is said in place of the slot’s lift; every key stays exerciseId (App 2’s #817)', async () => {
    const u = await seedUser('Vic Variant');
    const g = await issueGym(u);
    const curl = (setIndex: number) => ({ setIndex, warmup: false, reps: 8, weight: 60, done: false });
    const press = (setIndex: number) => ({ setIndex, warmup: false, reps: 10, weight: 25, done: false });
    // The leg curl slot, done lying: current, then chest press next
    await put(
      u,
      snap({
        current: { exerciseId: 'seated-leg-curl', variant: 'lying-leg-curl', setIndex: 1, warmup: false, setNo: 1, setsInExercise: 2, reps: 8, weight: 60 },
        next: { exerciseId: 'chest-press', sets: 2, reps: 10, weight: 25 },
        queue: [ref('seated-leg-curl', 1), ref('seated-leg-curl', 2), ref('chest-press', 4), ref('chest-press', 5)],
        exercises: [
          { exerciseId: 'seated-leg-curl', variant: 'lying-leg-curl', sets: [curl(1), curl(2)] },
          { exerciseId: 'chest-press', sets: [press(4), press(5)] },
        ],
      })
    ).expect(200);
    const status = await said(g.raw, 'workout_status');
    expect(status.say).toBe('Lying leg curl, set 1 of 2: 8 at 60 pounds.');
    expect(status.current).toMatchObject({ exerciseId: 'seated-leg-curl', variant: 'lying-leg-curl', exercise: 'Lying leg curl', setIndex: 1 });
    await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    // 9, not 8: the same numbers within a minute ask first (the repeat guard)
    const last = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 9 });
    expect(last.say).toContain('That was the last set of lying leg curl. Next: chest press, 2 sets of 10 at 25 pounds.');
    expect(last.current).toMatchObject({ exerciseId: 'chest-press', setIndex: 4 });

    // The variant on the lift after: "Next:" names it, and do_later moves the slot's key. A new user
    // each time: replacing a session refuses its pending commands, and the next answer says so
    const u2 = await seedUser('Vic Varianttwo');
    const g2 = await issueGym(u2);
    await put(
      u2,
      snap({
        current: { exerciseId: 'chest-press', setIndex: 4, warmup: false, setNo: 1, setsInExercise: 2, reps: 10, weight: 25 },
        next: { exerciseId: 'seated-leg-curl', variant: 'lying-leg-curl', sets: 2, reps: 8, weight: 60 },
        queue: [ref('chest-press', 4), ref('chest-press', 5), ref('seated-leg-curl', 1), ref('seated-leg-curl', 2)],
        exercises: [
          { exerciseId: 'chest-press', sets: [press(4), press(5)] },
          { exerciseId: 'seated-leg-curl', variant: 'lying-leg-curl', sets: [curl(1), curl(2)] },
        ],
      })
    ).expect(200);
    const later = await said(g2.raw, 'do_later', { clientId: randomUUID() });
    expect(later.say).toBe('Moved chest press to later. Next: lying leg curl, 2 sets of 8 at 60 pounds.');
    expect(later.current).toMatchObject({ exerciseId: 'seated-leg-curl', variant: 'lying-leg-curl', setIndex: 1 });
    const again = await said(g2.raw, 'do_later', { clientId: randomUUID() });
    expect(again.say).toBe('Moved lying leg curl to later. Next: chest press, 2 sets of 10 at 25 pounds.');

    // A variant equal to exerciseId says the lift as before; "user" or free text is 400
    const u3 = await seedUser('Vic Variantthree');
    const g3 = await issueGym(u3);
    await put(u3, snap({ current: { ...snap().current, variant: 'leg-press' } })).expect(200);
    const same = await said(g3.raw, 'workout_status');
    expect(same.say).toBe('Leg press, set 1 of 3: 8 at 60 pounds.');
    expect(same.current).not.toHaveProperty('variant');
    for (const bad of ['user', 'Lying leg curl']) {
      await put(u3, snap({ current: { ...snap().current, variant: bad } })).expect(400);
    }
  });

  it('a user exercise is "this exercise", and no user text reaches say', async () => {
    const u = await seedUser('Uma Userlift');
    const g = await issueGym(u);
    await put(
      u,
      snap({
        current: null,
        next: null,
        queue: [ref('user', 0), ref('user', 1)],
        exercises: [{ exerciseId: 'user', sets: [0, 1].map((setIndex) => ({ setIndex, warmup: false, reps: 12, weight: 40, done: false })) }],
      })
    );
    expect((await said(g.raw, 'workout_status')).say).toBe('This exercise, set 1 of 2: 12 at 40 pounds.');
    expect((await said(g.raw, 'do_later', { clientId: randomUUID() })).say).toBe('Moved this exercise to later. It’s the only lift left.');
  });

  it('undo_last under each of its conditions', async () => {
    const u = await seedUser('Una Undo');
    const g = await issueGym(u);
    const other = await issueGym(u);
    await put(u, snap());
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('nothing_to_undo');
    // Another grant's set is never this grant's to undo
    await said(other.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('nothing_to_undo');

    const a = randomUUID();
    const b = randomUUID();
    await said(g.raw, 'log_set', { clientId: a, reps: 8 });
    await said(g.raw, 'log_set', { clientId: b, reps: 9 });
    // The phone refused b (it already had that set): it's skipped, and a is the one undone
    await request().post(`/api/me/live-commands/${b}/result`).set(as(u.token)).send({ status: 'refused', refusal: 'already_done' });
    const undo = await said(g.raw, 'undo_last', { clientId: randomUUID() });
    expect(undo).toMatchObject({ status: 'saved', undid: a });
    expect(undo.say).toContain('Took back leg press, set 2 of 3');
    // The projection puts it back at the front, never twice
    expect(undo.current).toMatchObject({ setIndex: 2 });
    // One level only: an undo is never undone, and a is already undone
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('nothing_to_undo');

    // An applied set is undone; one older than 10 minutes isn't
    const c = randomUUID();
    await said(g.raw, 'log_set', { clientId: c, reps: 8, weight: 60, confirm: true });
    await request().post(`/api/me/live-commands/${c}/result`).set(as(u.token)).send({ status: 'applied' });
    await q(LIVE_COMMAND).updateMany({ where: { clientId: c }, data: { at: new Date(Date.now() - 10 * 60_000 - 1000) } });
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('nothing_to_undo');
    await q(LIVE_COMMAND).updateMany({ where: { clientId: c }, data: { at: new Date(Date.now() - 9 * 60_000) } });
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).undid).toBe(c);

    // A finished session: nothing
    await request().delete('/api/me/live-session').set(as(u.token));
    expect((await said(g.raw, 'undo_last', { clientId: randomUUID() })).status).toBe('no_session');

    // The undo's audit row names the command it reverted; no row carries a number or an exercise
    const rows = await liveAudits(g.grantId);
    expect(rows.filter((r: { revertedId: string | null }) => r.revertedId).map((r: { revertedId: string }) => r.revertedId)).toEqual([a, c]);
    for (const r of rows) {
      expect(r.tool).toMatch(/^(log_set|do_later|undo_last)$/);
      for (const v of [r.status, r.entryDocumentId, r.revertedId, r.scope, r.clientId]) {
        expect(String(v ?? '')).not.toMatch(/leg-press|chest-press|\b(8|9|60)\b/);
      }
    }
  });

  it('the refusals the phone made are reported once, in the next answer', async () => {
    const u = await seedUser('Rae Report');
    const g = await issueGym(u);
    await put(u, snap());
    const a = randomUUID();
    await said(g.raw, 'log_set', { clientId: a, reps: 8 });
    await request().post(`/api/me/live-commands/${a}/result`).set(as(u.token)).send({ status: 'refused', refusal: 'already_done' });
    expect((await said(g.raw, 'workout_status')).say).toMatch(/^Your phone already had that set, so I didn’t add another\./);
    expect((await said(g.raw, 'workout_status')).say).not.toContain('already had');
  });
});

describe('caps (§8)', () => {
  it('20 a minute per grant; the cap refusal is sayable and doesn’t count', async () => {
    const u = await seedUser('Max Minute');
    const g = await issueGym(u);
    for (let i = 0; i < 20; i += 1) await gym(g.raw, 'do_later', { clientId: randomUUID() });
    const capped = await gym(g.raw, 'do_later', { clientId: randomUUID() });
    expect(capped.result.isError).toBe(true);
    expect(capped.result.content[0].text).toBe('That’s the limit for now. Log the rest in the app.');
    expect(await liveAudits(g.grantId)).toHaveLength(20);
    // A minute later, room again
    await q(AUDIT).updateMany({ where: { grantId: g.grantId, live: true }, data: { createdAt: new Date(Date.now() - 61_000) } });
    expect((await said(g.raw, 'do_later', { clientId: randomUUID() })).status).toBe('no_session');
  });

  it('150 a day per grant and 300 a day per user across grants (UTC); M7 write caps are separate', async () => {
    const u = await seedUser('Day Capper');
    const g = await issueGym(u);
    const h = await issueGym(u);
    const earlier = new Date(Math.max(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()), Date.now() - 3600_000));
    const rows = (grantId: number, n: number) =>
      Array.from({ length: n }, () => q(AUDIT).create({ data: { user: u.id, grantId, clientId: CLIENT, tool: 'log_set', status: 'saved', live: true, write: false, createdAt: earlier } }));
    await Promise.all(rows(g.grantId, 150));
    expect((await gym(g.raw, 'do_later', { clientId: randomUUID() })).result.isError).toBe(true);
    expect((await said(h.raw, 'do_later', { clientId: randomUUID() })).status).toBe('no_session');
    await Promise.all(rows(h.grantId, 149));
    const third = await issueGym(u);
    expect((await gym(third.raw, 'do_later', { clientId: randomUUID() })).result.isError).toBe(true);
    // Live attempts never count against M7's write caps
    const main = await issueGrant(u, WRITE_ALL);
    expect((await rpcAt(MCP, main.raw, 'tools/call', { name: 'log_weight', arguments: { clientId: randomUUID(), kg: 60 } }, 'log_weight')).result.isError).toBeFalsy();
  });

  it('50 pending per session', async () => {
    const u = await seedUser('Pen Pending');
    const g = await issueGym(u);
    const s = snap();
    await put(u, s);
    const at = new Date();
    for (let i = 0; i < LIVE_MAX_PENDING; i += 1) {
      await q(LIVE_COMMAND).create({ data: { owner: u.id, ownerId: u.id, clientId: randomUUID(), grantId: g.grantId, sessionClientId: s.sessionClientId, kind: 'do_later', at, status: 'pending' } });
    }
    const answer = await said(g.raw, 'do_later', { clientId: randomUUID() });
    expect(answer).toMatchObject({ status: 'limit', say: 'That’s the limit for now. Log the rest in the app.' });
    expect(await commandsOf(u)).toHaveLength(LIVE_MAX_PENDING);
    expect(await liveAudits(g.grantId)).toHaveLength(1);
  });
});

describe('retention, the account and export (§3, §9)', () => {
  it('the daily purge takes commands older than 7 days, and old snapshots', async () => {
    const u = await seedUser('Pru Purge');
    const g = await issueGym(u);
    await put(u, snap());
    await said(g.raw, 'do_later', { clientId: randomUUID() });
    await said(g.raw, 'do_later', { clientId: randomUUID() });
    const [first] = await commandsOf(u);
    await q(LIVE_COMMAND).update({ where: { id: first.id }, data: { at: new Date(Date.now() - 8 * 86_400_000) } });
    const done = await purgeLive(getStrapi());
    expect(done.commands).toBeGreaterThanOrEqual(1);
    expect(await commandsOf(u)).toHaveLength(1);
    await q(LIVE_SESSION).update({ where: { ownerId: u.id }, data: { receivedAt: new Date(Date.now() - 8 * 86_400_000) } });
    await purgeLive(getStrapi());
    expect(await q(LIVE_SESSION).findOne({ where: { ownerId: u.id } })).toBeNull();
  });

  it('both types go with the account, have no Content API, and the export leaves them out (export.md §3)', async () => {
    expect(OWNED_UIDS).toEqual(expect.arrayContaining([LIVE_SESSION, LIVE_COMMAND]));
    const u = await seedUser('Del Deleted');
    const g = await issueGym(u);
    await put(u, snap());
    await said(g.raw, 'do_later', { clientId: randomUUID() });
    await getStrapi().db.transaction(async ({ trx }: { trx: never }) => deleteAccountData(getStrapi(), u.id, trx));
    expect(await q(LIVE_SESSION).count({ where: { ownerId: u.id } })).toBe(0);
    expect(await q(LIVE_COMMAND).count({ where: { ownerId: u.id } })).toBe(0);
    for (const path of ['/api/live-sessions', '/api/live-commands']) expect([403, 404]).toContain((await request().get(path).set(as(u.token))).status);
    // §9: not exported (transient). The export lists them under excluded.live_gym and writes no file for them
    expect([...EXCLUDED.live_gym.uids].sort()).toEqual([...LIVE_UIDS].sort());
    const v = await seedUser('Exa Exported');
    await put(v, snap());
    const res = await request()
      .post('/api/me/export')
      .set(as(v.token))
      .buffer(true)
      .parse(((r: { on(e: string, cb: (c?: Buffer) => void): void }, cb: (err: Error | null, body: Buffer) => void) => {
        const chunks: Buffer[] = [];
        r.on('data', (c) => chunks.push(c as Buffer));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      }) as never);
    expect(res.status).toBe(200);
    const files = readZip(res.body as Buffer);
    expect([...files.keys()].filter((n) => /live/.test(n))).toEqual([]);
    expect(JSON.parse(files.get('manifest.json')!.toString()).excluded).toHaveProperty('live_gym');
  });

  it('one snapshot per owner, enforced by the database', async () => {
    const u = await seedUser('Uno Unique');
    const first = await put(u, snap());
    expect(first.status).toBe(200);
    expect(await q(LIVE_SESSION).count({ where: { ownerId: u.id } })).toBe(1);
    // Below Strapi's query layer, straight to the table: the database itself refuses a second row
    const knex = getStrapi().db.connection;
    const now = new Date().toISOString();
    // Diagnostics for a full-suite flake: name the table's indexes in the failure, so a run that
    // somehow lacks the unique index says so instead of only "did not throw"
    const indexes =
      knex.client.config.client === 'sqlite' || String(knex.client.config.client).includes('sqlite')
        ? JSON.stringify(await knex.raw("select name, sql from sqlite_master where tbl_name = 'live_sessions' and type = 'index'"))
        : JSON.stringify((await knex.raw("select indexname, indexdef from pg_indexes where tablename = 'live_sessions' and schemaname = ?", [pgSchema()])).rows);
    let inserted = false;
    try {
      await knex('live_sessions').insert({ document_id: randomUUID(), owner_id: u.id, session_client_id: randomUUID(), opened_at: now, version: 0, snapshot: JSON.stringify(snap()), received_at: now, created_at: now, updated_at: now });
      inserted = true;
    } catch (error) {
      expect(String((error as Error).message)).toMatch(/unique|duplicate/i);
    }
    expect({ inserted, indexes }).toEqual({ inserted: false, indexes: expect.stringContaining('owner_id') });
  });

  it('the writers are bound to one tool each', () => {
    const w = liveWriters(getStrapi())({} as AccessGrant, 'log_set');
    expect(Object.keys(w)).toEqual(['logSet']);
    expect(Object.keys(liveWriters(getStrapi())({} as AccessGrant, 'log_weight'))).toEqual([]);
  });
});

it('app-config announces liveCommands: true', async () => {
  expect((await request().get('/api/app-config')).body.liveCommands).toBe(true);
});

describe('supersets (supersets.md §4, #956)', () => {
  /** Leg press and chest press paired (group 1), sets alternating, then a lone leg-press set. */
  const paired = (over: Record<string, unknown> = {}) => {
    const base = snap();
    return snap({
      queue: [ref('leg-press', 1), ref('chest-press', 4), ref('leg-press', 2), ref('chest-press', 5), ref('leg-press', 3)],
      exercises: (base.exercises as Array<Record<string, unknown>>).map((e) => ({ ...e, group: 1 })),
      ...over,
    });
  };

  it('the snapshot takes a group 1–11, and refuses 0 or 12', async () => {
    const u = await seedUser('Paula Paired');
    expect((await put(u, paired())).status).toBe(200);
    const with12 = paired({ exercises: (snap().exercises as Array<Record<string, unknown>>).map((e) => ({ ...e, group: 12 })) });
    expect((await put(u, with12)).status).toBe(400);
    const with0 = paired({ exercises: (snap().exercises as Array<Record<string, unknown>>).map((e) => ({ ...e, group: 0 })) });
    expect((await put(u, with0)).status).toBe(400);
  });

  it('workout_status names the partner, then back to the current lift', async () => {
    const u = await seedUser('Petra Partner');
    const g = await issueGym(u);
    await put(u, paired());
    const out = await said(g.raw, 'workout_status');
    expect(out.status).toBe('in_workout');
    expect(out.say).toMatch(/Then [^.]*chest press[^.]*, then back to [^.]*leg press/i);
  });

  it('after a set, the partner is next by name, and "the last set of" waits for the group to end', async () => {
    const u = await seedUser('Pia Pairlog');
    const g = await issueGym(u);
    await put(u, paired());
    const out = await said(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 });
    expect(out.say).toMatch(/Next: [^,]*chest press[^,]*, set 1 of 2: 10 at 25 pounds\./i);
    expect(out.say).not.toContain('That was the last set of');
  });

  it('do_later on a paired lift moves both lifts’ queued sets', async () => {
    const u = await seedUser('Pam Pairlater');
    const g = await issueGym(u);
    const s = paired({
      queue: [ref('leg-press', 1), ref('chest-press', 4), ref('leg-press', 2), ref('chest-press', 5), ref('leg-press', 3)],
      exercises: [...(snap().exercises as Array<Record<string, unknown>>).map((e) => ({ ...e, group: 1 })), { exerciseId: 'seated-row', sets: [{ setIndex: 6, warmup: false, reps: 12, weight: 40, done: false }] }],
    });
    (s.queue as Array<unknown>).push(ref('seated-row', 6));
    await put(u, s);
    const out = await said(g.raw, 'do_later', { clientId: randomUUID() });
    expect(out.current).toMatchObject({ exerciseId: 'seated-row' });
  });
});
