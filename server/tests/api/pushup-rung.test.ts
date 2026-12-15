/**
 * The push-up ladder's surface on the server (docs/contracts/profile.md `pushupRung`): the profile
 * field, always on (no flag), `get_pushup_rung` and `set_pushup_rung` on the main connector, Claude's
 * marker, the change row and its undo.
 */
import { randomBytes } from 'node:crypto';

import { AREA_TABLE, effectiveAreas } from '../../src/lib/mcp-areas';
import { ownedReaders } from '../../src/lib/owned';
import { PUSHUP_CONSENT_WORDING } from '../../src/lib/pushup-rung';
import { defaultConfig } from '../../src/plugins/end-users-mcp/server/config';
import { CONSENT_AREAS_WORDING_VERSION, CONSENT_GYM_WORDING_VERSION, CONSENT_WRITE_WORDING_VERSION } from '../../src/plugins/end-users-mcp/server/lib/copy';
import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { PUSHUP_RUNGS, Profile } from '../../src/shared/schemas';
import { BOTH, CLIENT, HOST, WRITE_ALL, callTool, errorOf, issueGrant, listTools, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const CHANGE = 'api::mcp-change.mcp-change';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const GYM_MCP = '/api/fitness/gym/mcp';
const GYM_WRITE = { ...WRITE_ALL, gym: 'write' };

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const me = async (u: McpUser) => Profile.parse((await request().get('/api/me').set(as(u.token))).body.profile);
const patch = (u: McpUser, body: unknown) => request().patch('/api/me/profile').set(as(u.token)).send(body as object);
const putProfile = (u: McpUser, extra: Record<string, unknown> = {}) =>
  request()
    .put('/api/me/profile')
    .set(as(u.token))
    .send({ heightCm: 170, birthDate: '1990-01-01', formulaBasis: 'male', activityLevel: 'sedentary', goalWeightKg: 50, startWeightKg: 60, startDate: '2026-01-01', units: 'metric', timezone: 'UTC', theme: 'dark', ...extra });
const list = (u: McpUser, query = '') => request().get(`/api/me/claude-changes${query}`).set(as(u.token));
const undo = (u: McpUser, id: number) => request().post(`/api/me/claude-changes/${id}/undo`).set(as(u.token)).send({});
const rungRows = (u: McpUser) => q(CHANGE).findMany({ where: { owner: { id: u.id }, type: 'pushup_rung' }, orderBy: [{ id: 'asc' }] });
const set = (token: string, rung: unknown) => callTool(token, 'set_pushup_rung', { rung });

describe('the profile field', () => {
  it('is answered null until set; PATCH sets it, null clears it, anything else is 400', async () => {
    const u = await seedUser('rung-field');
    expect((await me(u)).pushupRung).toBeNull();
    expect((await me(u)).pushupRungBy).toBeNull();
    for (const rung of PUSHUP_RUNGS) {
      const res = await patch(u, { pushupRung: rung });
      expect(res.status).toBe(200);
      expect(res.body.pushupRung).toBe(rung);
    }
    expect((await patch(u, { pushupRung: null })).body.pushupRung).toBeNull();
    for (const bad of ['chair', 'Wall', '', 3, true, ['wall']]) {
      expect((await patch(u, { pushupRung: bad })).status).toBe(400);
      expect((await putProfile(u, { pushupRung: bad })).status).toBe(400);
    }
    expect((await me(u)).pushupRung).toBeNull();
  });

  it('a PUT that leaves it out keeps it; one that sends it (null included) sets it', async () => {
    const u = await seedUser('rung-put');
    expect((await patch(u, { pushupRung: 'bench' })).status).toBe(200);
    expect((await putProfile(u)).status).toBe(200);
    expect((await me(u)).pushupRung).toBe('bench');
    expect((await putProfile(u, { pushupRung: 'knees' })).body.pushupRung).toBe('knees');
    expect((await putProfile(u, { pushupRung: null })).body.pushupRung).toBeNull();
  });

  it('a PUT that sends the rung clears Claude’s marker, even when it is the rung Claude set', async () => {
    const u = await seedUser('rung-put-clears');
    expect((await putProfile(u)).status).toBe(200);
    const g = await issueGrant(u, GYM_WRITE);
    okOf(await set(g.raw, 'bench'));
    expect((await me(u)).pushupRungBy).toBe('mcp');
    expect((await putProfile(u, { pushupRung: 'bench' })).status).toBe(200);
    expect(await me(u)).toMatchObject({ pushupRung: 'bench', pushupRungBy: null });
    const [row] = await rungRows(u);
    expect((await undo(u, row.id)).body.error.details.code).toBe('changed_since');
  });

  it('pushupRungBy is server-owned: a PUT or PATCH that sends it applies the rest and leaves the marker as it was', async () => {
    const u = await seedUser('rung-owned');
    // Without a marker: sending `mcp` sets nothing
    const p1 = await patch(u, { pushupRungBy: 'mcp', theme: 'light' });
    expect(p1.status).toBe(200);
    expect(p1.body).toMatchObject({ theme: 'light', pushupRungBy: null });
    expect((await putProfile(u, { pushupRungBy: 'mcp', theme: 'dark' })).body).toMatchObject({ theme: 'dark', pushupRungBy: null });
    // With Claude's marker: sending null (or junk) doesn't clear it
    const g = await issueGrant(u, GYM_WRITE);
    okOf(await set(g.raw, 'desk'));
    expect((await patch(u, { pushupRungBy: null, units: 'imperial' })).body).toMatchObject({ units: 'imperial', pushupRungBy: 'mcp', pushupRung: 'desk' });
    expect((await putProfile(u, { pushupRungBy: 'x', units: 'metric' })).body).toMatchObject({ units: 'metric', pushupRungBy: 'mcp', pushupRung: 'desk' });
  });
});

describe('always on (no flag)', () => {
  it('app-config always announces pushupRung: true, beside the keys older apps already read', async () => {
    const body = (await request().get('/api/app-config')).body;
    expect(body.pushupRung).toBe(true);
    expect(body).toMatchObject({ mcpWater: true, mcpRecipes: true, mcpRecipesArea: true });
  });

  it('gym can be write on the main connector, and its write line names the push-up surface', () => {
    expect(effectiveAreas(GYM_WRITE, false, 'main').gym).toBe('write');
    expect(AREA_TABLE.find((a) => a.id === 'gym')?.writeLine).toMatch(/push-up surface/);
  });

  it('the old variable does nothing: set to off, both tools are still listed and app-config still announces it', async () => {
    process.env.NOKARU_PUSHUP_RUNG = '0';
    try {
      const u = await seedUser('rung-var-off');
      const g = await issueGrant(u, GYM_WRITE);
      const names = (await listTools(g.raw)).map((t) => t.name);
      expect(names).toContain('get_pushup_rung');
      expect(names).toContain('set_pushup_rung');
      expect((await request().get('/api/app-config')).body.pushupRung).toBe(true);
    } finally {
      delete process.env.NOKARU_PUSHUP_RUNG;
    }
  });
});

describe('get_pushup_rung (gym: read)', () => {
  it('answers the rung, its step and of; null reads as step 1', async () => {
    const u = await seedUser('rung-get');
    const g = await issueGrant(u, WRITE_ALL);
    expect(okOf(await callTool(g.raw, 'get_pushup_rung', {}))).toEqual({ rung: null, step: 1, of: 6 });
    await patch(u, { pushupRung: 'counter' });
    expect(okOf(await callTool(g.raw, 'get_pushup_rung', {}))).toEqual({ rung: 'counter', step: 2, of: 6 });
    await patch(u, { pushupRung: 'floor' });
    expect(okOf(await callTool(g.raw, 'get_pushup_rung', {}))).toEqual({ rung: 'floor', step: 6, of: 6 });
    const tool = (await listTools(g.raw)).find((t) => t.name === 'get_pushup_rung');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true });
  });

  it('is listed without gym: read, but a call is area_off and answers no data; the field is refused to a meals or targets grant', async () => {
    const u = await seedUser('rung-hidden');
    await patch(u, { pushupRung: 'counter' });
    const noGym = { ...WRITE_ALL, gym: 'none' };
    const g = await issueGrant(u, noGym);
    // mcp-one-connector.md §4: every tool is listed; the levels decide each call
    const names = (await listTools(g.raw)).map((t) => t.name);
    expect(names).toContain('get_pushup_rung');
    expect(names).toContain('set_pushup_rung');
    const off = await callTool(g.raw, 'get_pushup_rung', {});
    expect(errorOf(off)).toBe('Gym is off for Claude. Turn it on in Nokaru › Settings › Claude access.');
    expect(off.result.structuredContent).toEqual({ say: 'Gym is off for Claude. Turn it on in Nokaru › Settings › Claude access.', status: 'area_off', area: 'gym' });
    expect(JSON.stringify(off.result)).not.toContain('counter');
    const write = await set(g.raw, 'floor');
    expect(write.result.structuredContent).toMatchObject({ status: 'area_off', area: 'gym', say: 'Gym changes are off. Turn them on in Nokaru › Settings › Claude access.' });
    expect((await me(u)).pushupRung).toBe('counter');
    const readers = (areas: Record<string, string>) => ownedReaders(getStrapi())({ userId: u.id, userDocumentId: u.documentId, includeHealthConnect: false, areas });
    await expect(readers({ meals: 'write', targets: 'read' }).profile(['pushupRung'])).rejects.toThrow();
    await expect(readers({ targets: 'read' }).profile(['timezone', 'pushupRung'])).rejects.toThrow();
    await expect(readers({ gym: 'read' }).profile(['pushupRung'])).resolves.toMatchObject({ pushupRung: 'counter' });
    // The gym area reads the rung only, never targets
    await expect(readers({ gym: 'read' }).profile(['pushupRung', 'calorieTarget'])).rejects.toThrow();
    // The marker is never a connector field
    await expect(readers({ gym: 'read', targets: 'read' }).profile(['pushupRungBy'])).rejects.toThrow();
  });
});

describe('the gym voice connector', () => {
  it('lists neither tool, even with gym: write', async () => {
    const u = await seedUser('rung-voice');
    const areas = { gym: 'write' };
    const grant = await q('plugin::end-users-mcp.mcp-grant').create({
      data: { user: u.id, clientId: CLIENT, clientHost: 'claude.ai', scope: BOTH, includeHealthConnect: false, areas, ceiling: areas, connector: 'gym', consentVersion: CONSENT_GYM_WORDING_VERSION },
    });
    const raw = randomBytes(32).toString('base64url');
    await q('plugin::end-users-mcp.mcp-token').create({
      data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: grant.id, clientId: CLIENT, resource: `http://${HOST}${GYM_MCP}`, scope: BOTH, expiresAt: new Date(Date.now() + 3600_000) },
    });
    const res = await request()
      .post(GYM_MCP)
      .set('Host', HOST)
      .set('Authorization', `Bearer ${raw}`)
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .set('MCP-Protocol-Version', '2026-07-28')
      .set('Mcp-Method', 'tools/list')
      .send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } } }));
    expect(res.status).toBe(200);
    const names = (JSON.parse(res.text).result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    expect(names).not.toContain('get_pushup_rung');
    expect(names).not.toContain('set_pushup_rung');
  });
});

describe('consent and existing grants', () => {
  it('draft-F stays pinned: the one-connector migration keeps gym on for its grants (mcp-one-connector.md §7)', () => {
    expect(CONSENT_AREAS_WORDING_VERSION).toBe('draft-E-areas-2026-12-05');
    expect(CONSENT_WRITE_WORDING_VERSION).toBe('draft-E-areas-write-2026-12-05');
    expect(PUSHUP_CONSENT_WORDING).toEqual({ areas: 'draft-F-areas-2026-12-05', write: 'draft-F-areas-write-2026-12-05' });
  });

  it('an existing gym: read grant isn’t widened by a preset; the app’s Gym toggle (with its line) turns write on (mcp-one-connector.md §3)', async () => {
    const u = await seedUser('rung-widen');
    const g = await issueGrant(u, WRITE_ALL);
    const settings = (data: Record<string, unknown>) => request().patch(`/api/me/connected-apps/${g.documentId}`).set(as(u.token)).send({ data });
    expect((await settings({ preset: 'read_write_all' })).status).toBe(200);
    const stored = async () => (await q('plugin::end-users-mcp.mcp-grant').findOne({ where: { id: g.grantId } })).areas.gym;
    expect(await stored()).toBe('read');
    // Listed, but refused at gym: read, and nothing written
    expect((await set(g.raw, 'desk')).result.structuredContent).toMatchObject({ status: 'area_off', area: 'gym' });
    expect((await me(u)).pushupRung).toBeNull();
    const asked = await settings({ areas: { gym: 'write' } });
    expect(asked.status).toBe(400);
    expect(asked.body.error.details.code).toBe('gym_line_required');
    expect((await settings({ areas: { gym: 'write' }, gymLineShown: true })).status).toBe(200);
    expect(await stored()).toBe('write');
    expect(okOf(await set(g.raw, 'desk'))).toMatchObject({ rung: 'desk', status: 'updated' });
  });
});

describe('set_pushup_rung (gym: write)', () => {
  afterEach(() => getStrapi().config.set('plugin::end-users-mcp.writeCaps', defaultConfig.writeCaps));

  it('sets the rung with Claude’s marker and a change row; the same rung again writes nothing', async () => {
    const u = await seedUser('rung-set');
    const g = await issueGrant(u, GYM_WRITE);
    const tool = (await listTools(g.raw)).find((t) => t.name === 'set_pushup_rung');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(okOf(await set(g.raw, 'desk'))).toEqual({ rung: 'desk', step: 3, of: 6, status: 'updated' });
    expect(await me(u)).toMatchObject({ pushupRung: 'desk', pushupRungBy: 'mcp' });
    expect(okOf(await set(g.raw, 'desk'))).toEqual({ rung: 'desk', step: 3, of: 6, status: 'unchanged' });
    const rows = await rungRows(u);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tool: 'set_pushup_rung', type: 'pushup_rung', grantId: g.grantId, byClient: 'claude.ai', snapshot: { pushupRung: null, written: 'desk' } });
    // The answer never carries the marker or any other profile field
    expect(Object.keys(okOf(await callTool(g.raw, 'get_pushup_rung', {}))).sort()).toEqual(['of', 'rung', 'step']);
  });

  it('is refused below gym: write, and a bad id or null writes nothing', async () => {
    const u = await seedUser('rung-refused');
    const read = await issueGrant(u, WRITE_ALL);
    expect((await set(read.raw, 'desk')).result.structuredContent).toMatchObject({ status: 'area_off', area: 'gym' });
    const g = await issueGrant(u, GYM_WRITE);
    for (const bad of ['chair', null, '', 'WALL', 4]) errorOf(await set(g.raw, bad));
    expect(await me(u)).toMatchObject({ pushupRung: null, pushupRungBy: null });
    expect(await rungRows(u)).toHaveLength(0);
  });

  it('counts toward the per-grant write cap', async () => {
    getStrapi().config.set('plugin::end-users-mcp.writeCaps', { perGrantPerDay: 2, perUserPerDay: 100 });
    const u = await seedUser('rung-caps');
    const g = await issueGrant(u, GYM_WRITE);
    okOf(await set(g.raw, 'wall'));
    okOf(await set(g.raw, 'counter'));
    errorOf(await set(g.raw, 'desk'));
    expect((await me(u)).pushupRung).toBe('counter');
    expect(await q(AUDIT).count({ where: { grantId: g.grantId, tool: 'set_pushup_rung', status: 'capped' } })).toBe(1);
  });
});

describe('the change list and undo', () => {
  it('lists rung changes only with include=pushup_rung, with from and to', async () => {
    const u = await seedUser('rung-list');
    await patch(u, { pushupRung: 'counter' });
    const g = await issueGrant(u, GYM_WRITE);
    okOf(await set(g.raw, 'desk'));
    expect((await list(u)).body.changes).toHaveLength(0);
    expect((await list(u, '?include=gym')).body.changes).toHaveLength(0);
    for (const query of ['?include=pushup_rung', '?include=gym,pushup_rung', '?include=pushup_rung,gym']) {
      const res = await list(u, query);
      expect(res.status).toBe(200);
      expect(res.body.changes).toHaveLength(1);
      expect(res.body.changes[0]).toMatchObject({ type: 'pushup_rung', tool: 'set_pushup_rung', undoable: true, undoneAt: null, clientId: null, pushupRung: { from: 'counter', to: 'desk' } });
    }
    for (const query of ['?include=pushup_rung,pushup_rung', '?include=rung', '?include=', '?include=gym&include=pushup_rung']) expect((await list(u, query)).status).toBe(400);
  });

  it('undo restores the earlier rung exactly, null included, and clears the marker; once only', async () => {
    const u = await seedUser('rung-undo');
    const g = await issueGrant(u, GYM_WRITE);
    okOf(await set(g.raw, 'bench'));
    const [row] = await rungRows(u);
    const res = await undo(u, row.id);
    expect(res.status).toBe(200);
    expect(await me(u)).toMatchObject({ pushupRung: null, pushupRungBy: null });
    expect((await undo(u, row.id)).body.error.details.code).toBe('already_undone');

    await patch(u, { pushupRung: 'knees' });
    okOf(await set(g.raw, 'floor'));
    const rows = await rungRows(u);
    expect((await undo(u, rows[rows.length - 1].id)).status).toBe(200);
    expect(await me(u)).toMatchObject({ pushupRung: 'knees', pushupRungBy: null });
  });

  it('another profile field’s change leaves it undoable; an app write of the rung makes it stale', async () => {
    const u = await seedUser('rung-stale');
    const g = await issueGrant(u, GYM_WRITE);
    okOf(await set(g.raw, 'desk'));
    await patch(u, { goalWeightKg: 55, theme: 'light' });
    const [row] = await rungRows(u);
    expect((await list(u, '?include=pushup_rung')).body.changes[0].undoable).toBe(true);
    expect((await undo(u, row.id)).status).toBe(200);

    okOf(await set(g.raw, 'bench'));
    // The app writes the same rung back: the marker goes, so the undo is stale
    await patch(u, { pushupRung: 'bench' });
    expect((await me(u)).pushupRungBy).toBeNull();
    const rows = await rungRows(u);
    const last = rows[rows.length - 1];
    expect((await list(u, '?include=pushup_rung')).body.changes[0]).toMatchObject({ id: last.id, undoable: false });
    const refused = await undo(u, last.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.code).toBe('changed_since');
    expect((await me(u)).pushupRung).toBe('bench');
  });

  it('an app write that lands between the undo’s check and its restore is kept: changed_since (compare-and-set)', async () => {
    const u = await seedUser('rung-race');
    const g = await issueGrant(u, GYM_WRITE);
    okOf(await set(g.raw, 'desk'));
    const [row] = await rungRows(u);
    // The app's PATCH doesn't take the rung lock, so it can commit after the undo has read the
    // profile (rungStateOf) and before the restore. Stand that in: the app's write commits first,
    // and the undo's read still sees what was there before it
    expect((await patch(u, { pushupRung: 'floor' })).status).toBe(200);
    const profiles = getStrapi().plugin('end-users').service('profile') as { findForUser(id: string, query?: unknown): Promise<Record<string, unknown> | null> };
    const original = profiles.findForUser.bind(profiles);
    const spy = jest.spyOn(profiles, 'findForUser').mockImplementation(async (id, query) => {
      const found = await original(id, query);
      return found && 'pushupRungBy' in found ? { ...found, pushupRung: 'desk', pushupRungBy: 'mcp' } : found;
    });
    const refused = await Promise.resolve(undo(u, row.id)).finally(() => spy.mockRestore());
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.code).toBe('changed_since');
    expect(await me(u)).toMatchObject({ pushupRung: 'floor', pushupRungBy: null });
    expect((await rungRows(u))[0].undoneAt).toBeNull();
  });

  it('a newer rung change makes an older one stale (A → B → A never revives the first)', async () => {
    const u = await seedUser('rung-aba');
    const g = await issueGrant(u, GYM_WRITE);
    okOf(await set(g.raw, 'wall'));
    okOf(await set(g.raw, 'counter'));
    okOf(await set(g.raw, 'wall'));
    const [first, , third] = await rungRows(u);
    const items = (await list(u, '?include=pushup_rung')).body.changes as Array<{ id: number; undoable: boolean }>;
    expect(items.map((i) => [i.id, i.undoable])).toEqual([
      [third.id, true],
      [expect.any(Number), false],
      [first.id, false],
    ]);
    expect((await undo(u, first.id)).body.error.details.code).toBe('changed_since');
    expect(await me(u)).toMatchObject({ pushupRung: 'wall', pushupRungBy: 'mcp' });
    expect((await undo(u, third.id)).status).toBe(200);
    expect(await me(u)).toMatchObject({ pushupRung: 'counter', pushupRungBy: null });
  });

  it('another user can’t list or undo it', async () => {
    const u = await seedUser('rung-owner');
    const other = await seedUser('rung-other');
    const g = await issueGrant(u, GYM_WRITE);
    okOf(await set(g.raw, 'desk'));
    const [row] = await rungRows(u);
    expect((await list(other, '?include=pushup_rung')).body.changes).toHaveLength(0);
    expect((await undo(other, row.id)).status).toBe(404);
    expect((await me(u)).pushupRung).toBe('desk');
  });
});

describe('the rung ids', () => {
  it('are the six surfaces, easiest first', () => {
    expect(PUSHUP_RUNGS).toEqual(['wall', 'counter', 'desk', 'bench', 'knees', 'floor']);
  });
});

