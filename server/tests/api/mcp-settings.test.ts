/**
 * Settings › Claude access (docs/contracts/mcp-one-connector.md §3): the app's toggles set a
 * connection's levels, up to each area's highest, with no consented ceiling and no step-up. Raising
 * Gym needs `gymLineShown`; the GET answers the area table, and `ceiling` only for older apps; every
 * change is in the connection's access history.
 */
import { randomBytes } from 'node:crypto';

import { stepUpPasswordByIp } from '../../src/auth/account-security';
import { internalStepUpSecret, isInternalStepUp } from '../../src/lib/step-up';
import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TEST_PASSWORD, as, createUser, shareWithApps } from '../helpers/users';

const GRANT = 'plugin::end-users-mcp.mcp-grant';
const SESSION = 'plugin::end-users.session';
const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const q = (uid: string) => getStrapi().db.query(uid);

type User = { id: number; documentId: string; token: string; email: string };
const userOf = async (made: { documentId: string; token: string; email: string }): Promise<User> => {
  const row = await q('plugin::end-users.user').findOne({ where: { documentId: made.documentId } });
  await shareWithApps(made.documentId);
  return { id: row.id as number, documentId: made.documentId, token: made.token, email: made.email };
};
const member = async () => userOf(await createUser({ role: 'Member' }));

const grantFor = async (u: User, areas: Record<string, string> | null, ceiling: Record<string, string> | null = areas, connector: string | null = null) =>
  (await q(GRANT).create({ data: { user: u.id, clientId: CLIENT, clientHost: 'claude.ai', scope: 'nokaru.read', includeHealthConnect: false, areas, ceiling, connector } })) as { id: number; documentId: string };
const patch = (u: User, id: string, data: Record<string, unknown>, token = u.token) => request().patch(`/api/me/connected-apps/${id}`).set(as(token)).send({ data });
const stored = async (id: number) => (await q(GRANT).findOne({ where: { id } })).areas as Record<string, string>;
const history = (u: User, id: string, query = '') => request().get(`/api/me/connected-apps/${id}/access-history${query}`).set(as(u.token));

/** Makes the user's sessions' last credential check older than the old 10-minute window. */
const ageSessions = async (u: User, minutes = 20) => {
  const at = new Date(Date.now() - minutes * 60_000);
  await getStrapi().db.connection(getStrapi().db.metadata.get(SESSION).tableName).where('user_id', u.documentId).update({ created_at: at });
};

const READ_ALL = { meals: 'read', weights: 'read', days_off: 'read', gym: 'read', steps: 'read', targets: 'read' };

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

describe('GET /api/me/connected-apps', () => {
  it('answers the area table in display order, with highest and preset levels and the lines', async () => {
    const u = await member();
    const body = (await request().get('/api/me/connected-apps').set(as(u.token))).body;
    const ids = (body.areaTable as Array<{ id: string }>).map((r) => r.id);
    expect(ids).toEqual(['meals', 'weights', 'days_off', 'gym', 'checkins', 'steps', 'water', 'targets', 'recipes', 'health_connect', 'hurt_reports', 'day_tags', 'sensitive_tags']);
    const row = (id: string) => (body.areaTable as Array<Record<string, unknown>>).find((r) => r.id === id)!;
    expect(row('meals')).toMatchObject({ label: 'Meals', highest: 'write', presetHighest: 'write', health: false, writeLine: expect.any(String) });
    expect(row('gym')).toMatchObject({ highest: 'write', presetHighest: 'read' });
    expect(row('gym').readLine).toContain('Health Connect');
    expect(row('steps')).toMatchObject({ highest: 'read', presetHighest: 'read', writeLine: null });
    // What Gym: write lets voice do (Security on #801; the site's copy matches it, #757)
    expect(row('gym').writeLine).toBe('In your open workout, log sets, skip or add a lift, change the next weight, and end it once every set is done. Ask to start a workout, see whether you’re working out right now, and change your push-up surface.');
    expect(row('health_connect')).toMatchObject({ health: true, presetHighest: 'none', writeLine: null, readLine: expect.any(String) });
    expect(row('hurt_reports')).toMatchObject({ health: true, presetHighest: 'none' });
  });

  it('per connection: its levels, connector, stopsAt, and a ceiling for older apps (gym capped at its current level, at most read)', async () => {
    const u = await member();
    await grantFor(u, { meals: 'read', gym: 'none' });
    await grantFor(u, { meals: 'read', gym: 'write' });
    await grantFor(u, null);
    await grantFor(u, { gym: 'write' }, { gym: 'write' }, 'gym');
    const apps = (await request().get('/api/me/connected-apps').set(as(u.token))).body.apps as Array<{ areas: Record<string, string>; ceiling: Record<string, string>; connector: string; stopsAt: unknown }>;
    expect(apps).toHaveLength(4);
    for (const a of apps) expect(a.stopsAt).toBeNull();
    const main = apps.filter((a) => a.connector === 'main');
    const off = main.find((a) => a.areas.gym === 'none')!;
    const write = main.find((a) => a.areas.gym === 'write')!;
    const legacy = main.find((a) => a !== off && a !== write)!;
    // Every other area at its highest; gym at its level capped at read
    expect(off.ceiling).toMatchObject({ meals: 'write', water: 'write', steps: 'read', health_connect: 'read', gym: 'none' });
    expect(write.ceiling.gym).toBe('read');
    expect(legacy.ceiling.gym).toBe('read');
    expect(legacy.areas.water).toBeUndefined();
    const gym = apps.find((a) => a.connector === 'gym')!;
    expect(gym.ceiling).toEqual({ gym: 'write' });
    expect(gym.areas).toEqual({ gym: 'write' });
  });
});

describe('PATCH: toggles, with no ceiling and no step-up', () => {
  it('a raise above the old ceiling is accepted on an old session, with no step-up and no reconsent_required; a lower is immediate', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL, READ_ALL);
    await ageSessions(u);
    const raise = await patch(u, g.documentId, { areas: { meals: 'write', water: 'write' } });
    expect(raise.status).toBe(200);
    expect(await stored(g.id)).toMatchObject({ meals: 'write', water: 'write' });
    expect((await patch(u, g.documentId, { areas: { meals: 'none' } })).status).toBe(200);
    expect((await stored(g.id)).meals).toBe('none');
    // A legacy grant (no stored levels) is raised the same way
    const legacy = await grantFor(u, null);
    expect((await patch(u, legacy.documentId, { areas: { meals: 'write' } })).status).toBe(200);
  });

  it('an older app’s stepUp and healthConnectDisclosureShown are ignored, never echoed', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'none' });
    const res = await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: 'marmalade-971' }, healthConnectDisclosureShown: false });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('marmalade');
  });

  it('areas is a merge: an absent area keeps its level, an echoed unchanged one writes no audit row; the answer is the full levels', async () => {
    const u = await member();
    const g = await grantFor(u, { ...READ_ALL, water: 'write' });
    const res = await patch(u, g.documentId, { areas: { meals: 'read', weights: 'none' } });
    expect(res.status).toBe(200);
    expect(res.body.areas).toMatchObject({ meals: 'read', weights: 'none', water: 'write', gym: 'read', checkins: 'none' });
    const audit = await q('plugin::end-users-mcp.mcp-audit').findMany({ where: { grantId: g.id } });
    expect(audit).toEqual([expect.objectContaining({ tool: 'area:weights', status: 'read->none', scope: 'app', grantId: g.id })]);
  });

  it('several areas, health areas included, change in one PATCH; Health Connect needs no disclosure flag', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL);
    const res = await patch(u, g.documentId, { areas: { health_connect: 'read', hurt_reports: 'read', meals: 'write' } });
    expect(res.status).toBe(200);
    expect(await stored(g.id)).toMatchObject({ health_connect: 'read', hurt_reports: 'read', meals: 'write' });
    expect((await q(GRANT).findOne({ where: { id: g.id } })).includeHealthConnect).toBe(true);
  });

  it('presets never touch the health areas, and read_write_all leaves gym at read', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'read', gym: 'read', health_connect: 'read' });
    const res = await patch(u, g.documentId, { preset: 'read_write_all' });
    expect(res.status).toBe(200);
    expect(res.body.areas).toMatchObject({ meals: 'write', weights: 'write', water: 'write', recipes: 'write', gym: 'read', steps: 'read', health_connect: 'read', hurt_reports: 'none' });
    const lower = await patch(u, g.documentId, { preset: 'read_only' });
    expect(lower.body.areas).toMatchObject({ meals: 'read', gym: 'read', health_connect: 'read' });
  });

  it('raising gym needs gymLineShown (by areas or a preset); lowering gym needs nothing', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'read', gym: 'none' });
    for (const data of [{ areas: { gym: 'read' } }, { preset: 'read_only' }, { preset: 'read_write_all' }, { areas: { meals: 'write', gym: 'write' } }]) {
      const res = await patch(u, g.documentId, data);
      expect(res.status).toBe(400);
      expect(res.body.error.details.code).toBe('gym_line_required');
    }
    // All or nothing: meals didn't move either
    expect(await stored(g.id)).toMatchObject({ meals: 'read', gym: 'none' });
    expect((await patch(u, g.documentId, { areas: { gym: 'write' }, gymLineShown: true })).status).toBe(200);
    expect((await patch(u, g.documentId, { areas: { gym: 'read' } })).status).toBe(200);
    expect((await stored(g.id)).gym).toBe('read');
  });

  it('a 1.8-style preset on a gym:none grant (gym echoed at none, other areas raised) is accepted', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'read', gym: 'none' });
    // 1.8 builds the preset on the phone as min(its highest, ceiling) and PATCHes the whole map
    const ceiling = (await request().get('/api/me/connected-apps').set(as(u.token))).body.apps[0].ceiling as Record<string, string>;
    expect(ceiling.gym).toBe('none');
    const res = await patch(u, g.documentId, { areas: { meals: 'write', weights: 'write', days_off: 'write', gym: ceiling.gym, steps: 'read', targets: 'read' } });
    expect(res.status).toBe(200);
    expect(res.body.ceiling.gym).toBe('none');
  });

  it('unknown areas or levels, or above an area’s highest, are 400 invalid_areas with nothing changed; another user’s grant is 404', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL);
    for (const areas of [{ made_up: 'read' }, { steps: 'write' }, { meals: 'admin' }, { meals: 'write', steps: 'write' }]) {
      expect((await patch(u, g.documentId, { areas })).body.error.details.code).toBe('invalid_areas');
    }
    expect(await stored(g.id)).toEqual(READ_ALL);
    const other = await member();
    expect((await patch(other, g.documentId, { areas: { meals: 'none' } })).status).toBe(404);
  });

  it('a gym-connector grant holds only gym: other areas sent are dropped', async () => {
    const u = await member();
    const g = await grantFor(u, { gym: 'none' }, { gym: 'write' }, 'gym');
    const res = await patch(u, g.documentId, { areas: { gym: 'write', meals: 'write' }, gymLineShown: true });
    expect(res.status).toBe(200);
    expect(await stored(g.id)).toEqual({ gym: 'write' });
  });
});

describe('access history', () => {
  it('lists the connection’s changes newest first, paged, with ids and levels only; another user’s is 404', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL);
    await patch(u, g.documentId, { areas: { meals: 'write' } });
    await patch(u, g.documentId, { areas: { meals: 'none', weights: 'none' } });
    const first = await history(u, g.documentId, '?limit=2');
    expect(first.status).toBe(200);
    expect(first.body.history).toHaveLength(2);
    for (const row of first.body.history) {
      expect(Object.keys(row).sort()).toEqual(['area', 'at', 'from', 'reason', 'to']);
      expect(row.reason).toBe('app');
    }
    expect(first.body.nextBefore).toEqual(expect.any(Number));
    const rest = await history(u, g.documentId, `?before=${first.body.nextBefore}`);
    expect(rest.body.history).toEqual([expect.objectContaining({ area: 'meals', from: 'read', to: 'write' })]);
    expect(rest.body.nextBefore).toBeNull();
    const other = await member();
    expect((await history(other, g.documentId)).status).toBe(404);
  });

  it('a migration or cutoff row says so; tool calls on the grant are never listed', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL);
    const audit = getStrapi().plugin('end-users-mcp').service('audit');
    await audit.record({ userId: u.id, grantId: g.id, clientId: CLIENT, tool: 'area:gym', status: 'read->none', scope: 'migration' });
    await audit.record({ userId: u.id, grantId: g.id, clientId: CLIENT, tool: 'get_today', status: 'ok', scope: 'nokaru.read' });
    const rows = (await history(u, g.documentId)).body.history;
    expect(rows).toEqual([expect.objectContaining({ area: 'gym', from: 'read', to: 'none', reason: 'migration' })]);
  });
});

describe('only an app session, and nothing echoed or logged', () => {
  it('an MCP access token is refused on the PATCH, the GET, the history and the step-up endpoint', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL);
    const raw = randomBytes(32).toString('base64url');
    await q('plugin::end-users-mcp.mcp-token').create({
      data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: g.id, clientId: CLIENT, resource: 'http://localhost:1337/api/fitness/mcp', scope: 'nokaru.read nokaru.write', expiresAt: new Date(Date.now() + 3600_000) },
    });
    expect((await patch(u, g.documentId, { areas: { meals: 'write' } }, raw)).status).toBe(401);
    expect((await request().get('/api/me/connected-apps').set(as(raw))).status).toBe(401);
    expect((await request().get(`/api/me/connected-apps/${g.documentId}/access-history`).set(as(raw))).status).toBe(401);
    expect((await request().post('/api/auth/nokaru/step-up').set('Authorization', `Bearer ${raw}`).send({ secret: TEST_PASSWORD })).status).toBe(404);
    expect(await stored(g.id)).toEqual(READ_ALL);
  });

  it('the step-up endpoint stays internal: a direct call is a fixed 404, with or without a session, a guessed header or a spoofed address (QA 1 on #262)', async () => {
    const u = await member();
    for (const headers of [{}, { 'x-nokaru-step-up': 'guess' }, { 'x-nokaru-step-up': '0'.repeat(64), 'X-Forwarded-For': '203.0.113.9' }]) {
      const res = await request().post('/api/auth/nokaru/step-up').set(as(u.token)).set(headers).send({ secret: TEST_PASSWORD });
      expect(res.status).toBe(404);
      expect(res.text).toBe('');
    }
    expect((await request().post('/api/auth/nokaru/step-up').send({ secret: TEST_PASSWORD })).status).toBe(404);
  });

  it('the per-IP limiter counts across users from one address', async () => {
    const ip = '203.0.113.77';
    for (let i = 0; i < 25; i++) await stepUpPasswordByIp.fail(ip);
    expect(await stepUpPasswordByIp.blocked(ip)).toBe(true);
    await stepUpPasswordByIp.reset(ip);
    expect(await stepUpPasswordByIp.blocked(ip)).toBe(false);
  });

  it('the internal secret is compared in constant time and only the exact value passes', () => {
    const secret = internalStepUpSecret();
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(isInternalStepUp(secret)).toBe(true);
    expect(isInternalStepUp(secret.slice(0, -1))).toBe(false);
    expect(isInternalStepUp(`${secret}0`)).toBe(false);
    expect(isInternalStepUp(undefined)).toBe(false);
  });
});
