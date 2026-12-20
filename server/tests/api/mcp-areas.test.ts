/**
 * M7a slice 1a: per-area levels on the grant, enforced in the readers on every call
 * (docs/contracts/mcp-write.md §1–§3). Read-only: no write tool exists yet.
 */
import { randomBytes } from 'node:crypto';

import { AREAS, HEALTH_AREAS, ONE_CONNECTOR_WORDING, UID_AREA, effectiveAreas, legacyAreas, startingLevels, unmappedUids } from '../../src/lib/mcp-areas';
import { AreaDenied, listOwned } from '../../src/lib/owned';
import { HIDDEN_AT_NONE, SWITCHED_OFF_NOW, TOOL_AREAS, offRead, offWrite } from '../../src/lib/mcp-tool-areas';
import { nokaruTools } from '../../src/mcp-tools';
import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, shareWithApps } from '../helpers/users';

const HOST = 'localhost:1337';
const MCP = '/api/fitness/mcp';
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const GRANT = 'plugin::end-users-mcp.mcp-grant';
const PROFILE = { heightCm: 170, birthDate: '1990-01-01', sex: 'male', activityLevel: 'sedentary', goalWeightKg: 70, startWeightKg: 74, startDate: '2026-01-01', units: 'metric', timezone: 'UTC', theme: 'dark', proteinTargetG: 140, stepsTarget: 9000 };

const q = (uid: string) => getStrapi().db.query(uid);
const cid = () => randomBytes(16).toString('hex');
const today = () => new Date().toISOString().slice(0, 10);

type User = { id: number; documentId: string; token: string };
let user: User;

async function seed(name: string): Promise<User> {
  const made = await createUser({ role: 'Member', name });
  const row = await q('plugin::end-users.user').findOne({ where: { documentId: made.documentId } });
  await shareWithApps(made.documentId);
  expect((await request().put('/api/me/profile').set(as(made.token)).send({ data: PROFILE })).status).toBe(200);
  const owner = row.id as number;
  await q('api::meal-entry.meal-entry').create({ data: { owner, clientId: cid(), localDate: today(), eatenAt: new Date(), slot: 'lunch', description: 'Salad', calories: 500, proteinG: 40, source: 'manual', estimateStatus: 'done', items: [] } });
  await q('api::weight-entry.weight-entry').create({ data: { owner, clientId: cid(), localDate: today(), measuredAt: new Date(), weightKg: 64, source: 'manual' } });
  await q('api::weight-entry.weight-entry').create({ data: { owner, clientId: cid(), localDate: today(), measuredAt: new Date(Date.now() - 60_000), weightKg: 64.4, source: 'health_connect' } });
  return { id: owner, documentId: made.documentId, token: made.token };
}

/** A live grant with `areas` (or null: the legacy grant) and an access token for it. */
async function issue(u: User, areas: Record<string, string> | null, includeHealthConnect = false) {
  const grant = await q(GRANT).create({ data: { user: u.id, clientId: CLIENT, clientHost: 'claude.ai', scope: 'nokaru.read', includeHealthConnect, areas, ceiling: areas } });
  const raw = randomBytes(32).toString('base64url');
  await q('plugin::end-users-mcp.mcp-token').create({
    data: { tokenHash: hashToken(raw), kind: 'access', family: cid(), grant: grant.id, clientId: CLIENT, resource: `http://${HOST}${MCP}`, scope: 'nokaru.read', expiresAt: new Date(Date.now() + 3600_000) },
  });
  return { raw, grantId: grant.id as number };
}

const rpc = async (token: string, method: string, params: Record<string, unknown> = {}, name?: string) => {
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
  expect(res.status).toBe(200);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- read loosely
  return JSON.parse(res.text) as { result?: any; error?: { message: string } };
};
const listTools = async (token: string) => ((await rpc(token, 'tools/list')).result.tools as Array<{ name: string }>).map((t) => t.name).sort();
const callTool = (token: string, name: string, args: Record<string, unknown> = {}) => rpc(token, 'tools/call', { name, arguments: args }, name);
/** The fixed answer of an off area (mcp-one-connector.md §4): no data, the same for every user. */
const offOf = async (token: string, name: string, args: Record<string, unknown> = {}) => {
  const res = await callTool(token, name, args);
  expect(res.result?.isError).toBe(true);
  return res.result.structuredContent as { say: string; status: string; area: string };
};
const readOff = (area: Parameters<typeof offRead>[0]) => ({ say: offRead(area), status: 'area_off', area });

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
  user = await seed('Area Sample');
});
afterAll(async () => {
  await teardownStrapi();
});

/** Every tool is listed on the main connector, whatever the levels (mcp-one-connector.md §4). */
/** Every tool listed at foods none: all but My foods' (mcp-food-tools.md §1). */
// A tool behind a code switch that's off (mcp-plan-break.md §1) is unlisted too
const ALL_TOOLS = Object.keys(TOOL_AREAS).filter((n) => !HIDDEN_AT_NONE[n] && !SWITCHED_OFF_NOW(n)).sort();

describe('the area table', () => {
  it('every per-user type is mapped to an area (req. 5)', () => {
    expect(unmappedUids()).toEqual([]);
    for (const area of Object.values(UID_AREA)) expect(Object.keys(AREAS)).toContain(area);
  });

  it('every Nokaru tool declares its areas, and only known ones', () => {
    for (const tool of nokaruTools()) {
      const needs = TOOL_AREAS[tool.name];
      expect(needs).toBeDefined();
      for (const area of [...(needs.all ?? []), ...(needs.any ?? [])]) expect(Object.keys(AREAS)).toContain(area);
    }
  });

  it('effective levels: unknown areas and values are none; nothing exceeds its area’s highest; null is the legacy grant', () => {
    expect(effectiveAreas({ meals: 'write', steps: 'write', made_up: 'read', weights: 'admin' }, false)).toEqual({ meals: 'write', steps: 'read' });
    expect(effectiveAreas(null, false)).toEqual(legacyAreas(false));
    expect(effectiveAreas('nope', false)).toEqual({});
    const legacy = legacyAreas(false);
    expect(Object.values(legacy)).not.toContain('write');
    for (const area of HEALTH_AREAS) expect(legacy[area]).toBeUndefined();
    expect(legacyAreas(true).health_connect).toBe('read');
    // Areas the read-only consent wording never named (water, check-ins) are never in the legacy set
    for (const area of ['water', 'checkins'] as const) {
      expect(legacy[area]).toBeUndefined();
      expect(legacyAreas(true)[area]).toBeUndefined();
      expect(effectiveAreas(null, true)[area]).toBeUndefined();
    }
    // The ones it named stay: food, weight, gym, steps, targets, and days off (shown on that screen's tools)
    expect(legacy).toMatchObject({ meals: 'read', weights: 'read', gym: 'read', steps: 'read', targets: 'read', days_off: 'read' });
  });

  it('an area at none (or a type with no area) is refused in the reader itself, so no tool can skip it (req. 6)', async () => {
    await expect(listOwned(getStrapi(), 'api::weight-entry.weight-entry', { userId: user.id, areas: { meals: 'read' } }, { fields: ['localDate'], limit: 5 })).rejects.toBeInstanceOf(AreaDenied);
    await expect(listOwned(getStrapi(), 'api::meal-entry.meal-entry', { userId: user.id, areas: { meals: 'read' } }, { fields: ['localDate'], limit: 5 })).resolves.toBeDefined();
  });
});

describe('tools follow the levels (req. 1 and 4)', () => {
  it('a legacy grant (null areas) runs every read tool its screen named, as before; nothing added since (recipes, water) and no write', async () => {
    const { raw } = await issue(user, null);
    expect(await listTools(raw)).toEqual(ALL_TOOLS);
    expect((await callTool(raw, 'get_weights', { from: today(), to: today() })).result.isError).toBeFalsy();
    expect(await offOf(raw, 'find_recipes')).toEqual(readOff('recipes'));
    expect(await offOf(raw, 'list_water', { from: today(), to: today() })).toEqual(readOff('water'));
    expect(await offOf(raw, 'log_weight', { clientId: cid(), kg: 64 })).toEqual({ say: offWrite('weights'), status: 'area_off', area: 'weights' });
  });

  it('meals only: the meal tools, and get_today without the other areas’ parts (absent, never empty)', async () => {
    const { raw } = await issue(user, { meals: 'read' });
    expect(await listTools(raw)).toEqual(ALL_TOOLS);
    expect((await callTool(raw, 'list_meals', { from: today(), to: today() })).result.isError).toBeFalsy();
    expect(await offOf(raw, 'get_targets')).toEqual(readOff('targets'));
    const out = (await callTool(raw, 'get_today')).result.structuredContent;
    expect(Object.keys(out).sort()).toEqual(['date', 'eaten', 'meals']);
    const days = (await callTool(raw, 'get_days', { from: today(), to: today() })).result.structuredContent;
    expect(Object.keys(days).sort()).toEqual(['days']);
    expect(Object.keys(days.days[0]).sort()).toEqual(['calories', 'date', 'mealsLogged', 'proteinG']);
  });

  it('steps only: get_today has the actual steps and no target (the target is the targets area’s)', async () => {
    await q('api::daily-step.daily-step').create({ data: { owner: user.id, clientId: cid(), localDate: today(), steps: 3210, source: 'manual' } });
    const { raw } = await issue(user, { steps: 'read' });
    expect(await offOf(raw, 'list_meals', { from: today(), to: today() })).toEqual(readOff('meals'));
    const out = (await callTool(raw, 'get_today')).result.structuredContent;
    expect(out).toEqual({ date: today(), steps: { actual: 3210 } });
    const withTargets = (await callTool((await issue(user, { steps: 'read', targets: 'read' })).raw, 'get_today')).result.structuredContent;
    expect(withTargets.steps).toEqual({ actual: 3210, target: 9000 });
  });

  it('the shape depends only on the grant, never on whether data exists', async () => {
    const empty = await seed('Empty Sample');
    await q('api::meal-entry.meal-entry').deleteMany({ where: { owner: empty.id } });
    await q('api::weight-entry.weight-entry').deleteMany({ where: { owner: empty.id } });
    const areas = { meals: 'read', weights: 'read', targets: 'read' };
    const a = (await callTool((await issue(user, areas)).raw, 'get_today')).result.structuredContent;
    const b = (await callTool((await issue(empty, areas)).raw, 'get_today')).result.structuredContent;
    expect(Object.keys(b).sort()).toEqual(Object.keys(a).sort());
    expect(b.weight).toBeNull();
  });

  it('a tool whose area is off runs nothing and returns no data: only the fixed area_off answer', async () => {
    const { raw } = await issue(user, { meals: 'read' });
    const res = await callTool(raw, 'get_weights', { from: today(), to: today() });
    const text = JSON.stringify(res);
    expect(res.result.structuredContent).toEqual(readOff('weights'));
    expect(res.result.content).toEqual([{ type: 'text', text: offRead('weights') }]);
    expect(text).not.toMatch(/64\.4|weightKg/);
  });

  it('targets none: get_targets is area_off; tools still work out dates from the time zone', async () => {
    const { raw } = await issue(user, { meals: 'read', gym: 'read' });
    expect(await offOf(raw, 'get_targets')).toEqual(readOff('targets'));
    expect((await callTool(raw, 'list_meals', { from: today(), to: today() })).result.isError).toBeFalsy();
    expect((await callTool(raw, 'get_next_session')).result.isError).toBeFalsy();
  });
});

describe('Health Connect composes with the type’s own area (req. 7)', () => {
  it('weights without health_connect: HC rows stay out; with it they come back', async () => {
    const weights = async (areas: Record<string, string>) =>
      ((await callTool((await issue(user, areas)).raw, 'get_weights', { from: today(), to: today() })).result.structuredContent.entries as Array<{ source: string }>).map((e) => e.source).sort();
    expect(await weights({ weights: 'read' })).toEqual(['manual']);
    expect(await weights({ weights: 'read', health_connect: 'read' })).toEqual(['health_connect', 'manual']);
    // health_connect alone grants no weights
    expect(await offOf((await issue(user, { health_connect: 'read' })).raw, 'get_weights', { from: today(), to: today() })).toEqual(readOff('weights'));
  });
});

describe('an edited Health Connect weigh-in is still Health Connect data (SEC-069)', () => {
  it('source manual with an externalId: hidden without health_connect, shown with it; a plain manual one always shown', async () => {
    const u = await seed('HC edit reader');
    const W = 'api::weight-entry.weight-entry';
    // App 2's P3: an imported weigh-in the user edited is manual and keeps its HC record id
    await q(W).create({ data: { owner: u.id, clientId: cid(), localDate: today(), measuredAt: new Date(Date.now() - 120_000), weightKg: 63.6, source: 'manual', externalId: 'hc-weight-edited-1' } });
    const kg = async (areas: Record<string, string>) =>
      ((await callTool((await issue(u, areas)).raw, 'get_weights', { from: today(), to: today() })).result.structuredContent.entries as Array<{ weightKg: number }>).map((e) => e.weightKg).sort();
    expect(await kg({ weights: 'read' })).toEqual([64]);
    expect(await kg({ weights: 'read', health_connect: 'read' })).toEqual([63.6, 64, 64.4]);
  });
});

describe('levels are read on every call (req. 1)', () => {
  it('a downgrade in the database reaches a live token on its next call', async () => {
    const { raw, grantId } = await issue(user, { meals: 'read', weights: 'read' });
    expect((await callTool(raw, 'get_weights', { from: today(), to: today() })).result.isError).toBeFalsy();
    await q(GRANT).update({ where: { id: grantId }, data: { areas: { meals: 'read' } } });
    expect(await offOf(raw, 'get_weights', { from: today(), to: today() })).toEqual(readOff('weights'));
  });

  it('a malformed stored areas value (a string, an array) reads as none, never as the legacy set', async () => {
    // Written JSON-encoded straight to the column: valid JSON that isn't an object, on SQLite and
    // Postgres alike (Postgres refuses a bare string in a json column)
    const { tableName } = getStrapi().db.metadata.get(GRANT);
    for (const bad of ['meals', ['meals'], 42]) {
      const { raw, grantId } = await issue(user, null);
      await getStrapi().db.connection(tableName).where('id', grantId).update({ areas: JSON.stringify(bad) });
      expect(await offOf(raw, 'list_meals', { from: today(), to: today() })).toEqual(readOff('meals'));
      expect(await offOf(raw, 'get_weights', { from: today(), to: today() })).toEqual(readOff('weights'));
      // Every area off: even the combining tool is area_off, naming its first area
      expect(await offOf(raw, 'get_today')).toEqual(readOff('meals'));
    }
    // A stored null is still the legacy grant
    expect((await callTool((await issue(user, null)).raw, 'get_weights', { from: today(), to: today() })).result.isError).toBeFalsy();
  });

  it('a revoked grant keeps no areas or ceiling, and its token is dead (SEC-054)', async () => {
    const { raw, grantId } = await issue(user, { meals: 'read' });
    await getStrapi().plugin('end-users-mcp').service('oauth').revokeGrant(grantId);
    const row = await q(GRANT).findOne({ where: { id: grantId } });
    expect(row).toMatchObject({ areas: {}, ceiling: {} });
    expect(row.revokedAt).not.toBeNull();
    const res = await request().post(MCP).set('Host', HOST).set('Authorization', `Bearer ${raw}`).set('Accept', 'application/json, text/event-stream').set('Content-Type', 'application/json').send('{}');
    expect(res.status).toBe(401);
  });

  it('a re-consent resets the levels to the starting levels (the plain screen, mcp-one-connector.md §2): nothing from before is kept', async () => {
    const fresh = await seed('Consent Sample');
    const { grantId } = await issue(fresh, { meals: 'write', weights: 'write', health_connect: 'read' });
    const plain = getStrapi().plugin('end-users-mcp').service('registry').plainConsent('main') as { areas: Record<string, string>; wording: string; healthConnect: boolean };
    expect(plain.areas).toEqual(startingLevels());
    await getStrapi()
      .plugin('end-users-mcp')
      .service('grants')
      .upsert({ userId: fresh.id, clientId: CLIENT, clientHost: 'claude.ai', scope: 'nokaru.read nokaru.write', includeHealthConnect: plain.healthConnect, areas: plain.areas, plainWording: plain.wording });
    const row = await q(GRANT).findOne({ where: { id: grantId } });
    expect(row).toMatchObject({ areas: startingLevels(), includeHealthConnect: false, consentVersion: ONE_CONNECTOR_WORDING });
  });
});
