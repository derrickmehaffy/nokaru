/**
 * One connector, with access set in the app: the server PR (docs/contracts/mcp-one-connector.md
 * §10). The plain consent, every tool listed and an off area refused with one fixed answer, fresh
 * levels, the live tools on the main connector, the wording gates gone, the migration and the gym
 * connector's cutoff. The PATCH and the access history are in mcp-settings.test.ts.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';

import { LIVE_UIDS, levelNeededFor, startingLevels } from '../../src/lib/mcp-areas';
import { GYM_CONNECTOR_STOPS_AT, cutOffGymGrant, gymCutoffPassed, gymStopsAt, migrateToOneConnector, sweepGymCutoff } from '../../src/lib/mcp-one-connector';
import { HIDDEN_AT_NONE, SWITCHED_OFF_NOW, TOOL_AREAS, toolAreaOff } from '../../src/lib/mcp-tool-areas';
import { liveReader } from '../../src/lib/mcp-live';
import { hashToken, type AccessGrant } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { DIST_DIR } from '../helpers/env';
import { uuid } from '../helpers/fixtures';
import { BOTH, CLIENT, HOST, MCP, WRITE_ALL, callTool, issueGrant, listTools, okOf, q, rpc, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TEST_PASSWORD, as, createUser } from '../helpers/users';

const GRANT = 'plugin::end-users-mcp.mcp-grant';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const GYM_MCP = '/api/fitness/gym/mcp';
const BASE = '/api/fitness';
const ORIGIN = `http://${HOST}`;
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const DRAFT_G = 'draft-G-one-connector-2026-12-07';
const DRAFT_F = 'draft-F-areas-write-2026-12-05';
const MEALS_OFF = { say: 'Meals changes are off. Turn them on in Nokaru › Settings › Claude access.', status: 'area_off', area: 'meals' };
const STOPS_AT = 'nokaru.gymConnectorStopsAt';

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.oauthRateLimitPerMinute', 100_000);
  getStrapi().config.set('plugin::end-users-mcp.signInRateLimitPerMinute', 100_000);
  getStrapi()
    .plugin('end-users-mcp')
    .service('clients').transport = {
    lookup: async () => [{ address: '160.79.104.10', family: 4 }],
    get: async () => ({
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
      body: JSON.stringify({ client_id: CLIENT, client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }),
    }),
  };
});
afterAll(async () => {
  getStrapi().config.set(STOPS_AT, null);
  await teardownStrapi();
});

const get = (p: string) => request().get(p).set('Host', HOST);
const post = (p: string) => request().post(p).set('Host', HOST);
const csrfOf = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] as string;
const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
const params = (challenge: string, resource = `${ORIGIN}${MCP}`, scope = 'nokaru.read offline_access') => ({
  response_type: 'code',
  client_id: CLIENT,
  redirect_uri: CALLBACK,
  code_challenge: challenge,
  code_challenge_method: 'S256',
  resource,
  scope,
  state: 'st-1',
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

/** A gym-connector grant (from before it closed) and an access token for its resource. */
async function issueGym(u: McpUser, level: 'read' | 'write' = 'write') {
  const grant = await q(GRANT).create({
    data: { user: u.id, clientId: CLIENT, clientHost: 'claude.ai', scope: BOTH, includeHealthConnect: false, areas: { gym: level }, ceiling: { gym: level }, connector: 'gym', consentVersion: 'draft-C-gym-voice-2026-12-02' },
  });
  const raw = randomBytes(32).toString('base64url');
  await q('plugin::end-users-mcp.mcp-token').create({
    data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: grant.id, clientId: CLIENT, resource: `http://${HOST}${GYM_MCP}`, scope: BOTH, expiresAt: new Date(Date.now() + 3600_000) },
  });
  return { raw, grantId: grant.id as number, documentId: grant.documentId as string };
}
const gymList = (raw: string) =>
  post(GYM_MCP)
    .set('Authorization', `Bearer ${raw}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('MCP-Protocol-Version', '2026-07-28')
    .set('Mcp-Method', 'tools/list')
    .send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } } }));

describe('consent: a plain connect (§2)', () => {
  it('the screen offers no choices and says where access is set', async () => {
    const member = await createUser({ role: 'Member' });
    const p = params(pkce().challenge);
    const jar = new Jar();
    const first = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(p)}`));
    jar.take(await post(`${BASE}/authorize/sign-in`).set('Cookie', jar.header).type('form').send({ ...p, csrf: csrfOf(first.text), email: member.email, password: TEST_PASSWORD }));
    const consent = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(p)}`).set('Cookie', jar.header));
    expect(consent.text).toContain('Connect Claude to Nokaru');
    expect(consent.text).toContain('Settings › Claude access');
    expect(consent.text).toContain('Health Connect numbers');
    expect(consent.text).not.toMatch(/type="(radio|checkbox)"/);
  });

  it('a new grant gets exactly the starting levels and both scopes, logged as draft-G; the form’s area fields are ignored', async () => {
    const member = await createUser({ role: 'Member' });
    const { verifier, challenge } = pkce();
    const p = params(challenge);
    const jar = new Jar();
    const first = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(p)}`));
    jar.take(await post(`${BASE}/authorize/sign-in`).set('Cookie', jar.header).type('form').send({ ...p, csrf: csrfOf(first.text), email: member.email, password: TEST_PASSWORD }));
    const consent = jar.take(await get(`${BASE}/authorize?${new URLSearchParams(p)}`).set('Cookie', jar.header));
    const allow = await post(`${BASE}/authorize/consent`)
      .set('Cookie', jar.header)
      .type('form')
      .send({ ...p, csrf: csrfOf(consent.text), decision: 'allow_all', area_meals: 'write', area_gym: 'write', include_health_connect: '1', area_hurt_reports: '1', area_body: 'read' });
    expect(allow.status).toBe(302);
    const code = new URL(allow.headers.location).searchParams.get('code');
    const token = await post(`${BASE}/token`).type('form').send({ grant_type: 'authorization_code', code, client_id: CLIENT, redirect_uri: CALLBACK, code_verifier: verifier, resource: `${ORIGIN}${MCP}` });
    expect(token.status).toBe(200);
    expect(token.body.scope).toBe('nokaru.read nokaru.write offline_access');
    const user = (await q('plugin::end-users.user').findOne({ where: { documentId: member.documentId } })) as { id: number };
    const grant = await q(GRANT).findOne({ where: { user: user.id, revokedAt: null } });
    expect(grant).toMatchObject({ areas: startingLevels(), includeHealthConnect: false, consentVersion: DRAFT_G, scope: 'nokaru.read nokaru.write' });
    expect(startingLevels()).toEqual({
      meals: 'read',
      weights: 'read',
      days_off: 'read',
      gym: 'read',
      checkins: 'read',
      steps: 'read',
      water: 'read',
      targets: 'read',
      recipes: 'read',
      health_connect: 'none',
      hurt_reports: 'none',
      foods: 'none',
      body: 'none',
      // day-tags.md §4: health areas, none until their own switch
      day_tags: 'none',
      sensitive_tags: 'none',
      // mcp-food-profile.md §1: a health area, opt-in, none until the user turns it on
      food_profile: 'none',
      // mcp-set-goal.md §1: a health area, opt-in, none until the user turns it on
      goal: 'none',
    });
  });

  it('the gym connector’s authorize is invalid_request: it takes no new grants', async () => {
    const res = await get(`${BASE}/authorize?${new URLSearchParams(params(pkce().challenge, `${ORIGIN}${GYM_MCP}`))}`);
    expect(res.status).toBe(302);
    const back = new URL(res.headers.location);
    expect(back.searchParams.get('error')).toBe('invalid_request');
  });
});

describe('tools: always listed, refused when off (§4)', () => {
  let u: McpUser;
  beforeAll(async () => {
    u = await seedUser('Olive Off');
  });

  it('every tool is listed at the starting levels, each description naming what it needs; no listChanged', async () => {
    const g = await issueGrant(u, startingLevels());
    const tools = await listTools(g.raw);
    // Every tool but My foods' (mcp-food-tools.md §1: not listed while foods is at none, as it starts)
    expect(tools.map((t) => t.name).sort()).toEqual(Object.keys(TOOL_AREAS).filter((n) => !HIDDEN_AT_NONE[n] && !SWITCHED_OFF_NOW(n)).sort());
    const desc = (n: string) => (tools.find((t) => t.name === n) as unknown as { description: string }).description;
    expect(desc('log_set')).toMatch(/Needs Gym: write in Nokaru\.$/);
    expect(desc('list_meals')).toMatch(/Needs Meals: read in Nokaru\.$/);
    const discover = await rpc(g.raw, 'server/discover');
    expect(discover.result?.capabilities?.tools?.listChanged).not.toBe(true);
  });

  it('an off area answers one fixed message, the same with or without data and whatever the arguments, and runs nothing', async () => {
    const empty = await seedUser('Nell None');
    await q('api::meal-entry.meal-entry').create({ data: { owner: u.id, clientId: uuid(), localDate: '2026-12-01', eatenAt: '2026-12-01T12:00:00.000Z', description: 'Soup', items: [], calories: 300, proteinG: 10, estimateStatus: 'done' } });
    const before = await q('api::meal-entry.meal-entry').count({});
    const answers = [];
    for (const who of [u, empty]) {
      const g = await issueGrant(who, { ...startingLevels(), meals: 'read' });
      answers.push((await callTool(g.raw, 'log_meal', { description: 'Toast' })).result);
      answers.push((await callTool(g.raw, 'log_meal', {})).result);
      answers.push((await callTool(g.raw, 'log_meal', { nonsense: [1, 2, 3], description: 42 })).result);
      const none = await issueGrant(who, { ...startingLevels(), meals: 'none' });
      const read = (await callTool(none.raw, 'list_meals', { from: '2026-12-01', to: '2026-12-01' })).result;
      expect(read.structuredContent).toEqual({ say: 'Meals is off for Claude. Turn it on in Nokaru › Settings › Claude access.', status: 'area_off', area: 'meals' });
    }
    for (const a of answers) {
      expect(a.isError).toBe(true);
      expect(a.structuredContent).toEqual(MEALS_OFF);
      expect(a.content).toEqual([{ type: 'text', text: MEALS_OFF.say }]);
    }
    expect(await q('api::meal-entry.meal-entry').count({})).toBe(before);
  });

  it('a refused write counts against the write caps and audits area_off (ids only)', async () => {
    const who = await seedUser('Cap Counter');
    getStrapi().config.set('plugin::end-users-mcp.writeCaps', { perGrantPerDay: 2, perUserPerDay: 100 });
    try {
      const g = await issueGrant(who, { ...startingLevels(), meals: 'read' });
      await callTool(g.raw, 'log_meal', { description: 'A' });
      await callTool(g.raw, 'log_meal', { description: 'B' });
      const third = await callTool(g.raw, 'log_meal', { description: 'C' });
      expect(third.result.content[0].text).toMatch(/daily limit/);
      const rows = (await q(AUDIT).findMany({ where: { grantId: g.grantId, tool: 'log_meal' }, orderBy: { id: 'asc' } })) as Array<{ status: string; entryDocumentId: string | null }>;
      expect(rows.map((r) => r.status)).toEqual(['area_off', 'area_off', 'capped']);
      expect(JSON.stringify(rows)).not.toContain('"A"');
    } finally {
      getStrapi().config.set('plugin::end-users-mcp.writeCaps', { perGrantPerDay: 50, perUserPerDay: 100 });
    }
  });

  it('a partial read leaves an off area out; only with every area off is it area_off, naming the first', async () => {
    const g = await issueGrant(u, { meals: 'none', targets: 'none', weights: 'read', gym: 'none', days_off: 'none', steps: 'none' });
    const today = okOf(await callTool(g.raw, 'get_today', {}));
    expect(today).not.toHaveProperty('meals');
    const none = await issueGrant(u, { water: 'read' });
    expect((await callTool(none.raw, 'get_today', {})).result.structuredContent).toMatchObject({ status: 'area_off', area: 'meals' });
  });

  it('a test-only tool in an existing area follows that area’s level, with no reconnect', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the served (dist) copy, which the registry's area check reads
    const served = require(path.join(DIST_DIR, 'src/lib/mcp-tool-areas')) as { TOOL_AREAS: Record<string, unknown> };
    served.TOOL_AREAS.test_water_probe = { all: ['water'] };
    const registry = getStrapi().plugin('end-users-mcp').service('registry');
    registry.registerTool({ name: 'test_water_probe', title: 'Test: water', scope: 'nokaru.read', description: 'Test tool.', annotations: { readOnlyHint: true }, handler: async () => ({ ok: true }) });
    try {
      const g = await issueGrant(u, { water: 'none' });
      expect((await listTools(g.raw)).map((t) => t.name)).toContain('test_water_probe');
      expect((await callTool(g.raw, 'test_water_probe', {})).result.structuredContent).toMatchObject({ status: 'area_off', area: 'water' });
      await q(GRANT).update({ where: { id: g.grantId }, data: { areas: { water: 'read' } } });
      expect(okOf(await callTool(g.raw, 'test_water_probe', {}))).toEqual({ ok: true });
    } finally {
      registry.unregisterTool('test_water_probe');
      delete served.TOOL_AREAS.test_water_probe;
    }
  });

  it('a tool missing from TOOL_AREAS is refused with the fixed sentence, at every level, and never runs (fail closed)', async () => {
    const registry = getStrapi().plugin('end-users-mcp').service('registry');
    let ran = 0;
    registry.registerTool({ name: 'test_unlisted_probe', title: 'Test: unlisted', scope: 'nokaru.read', description: 'Test tool.', annotations: { readOnlyHint: true }, handler: async () => { ran += 1; return { ok: true }; } });
    try {
      const g = await issueGrant(u, WRITE_ALL);
      const result = (await callTool(g.raw, 'test_unlisted_probe', {})).result;
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ say: 'This is off for Claude.', status: 'area_off' });
      expect(ran).toBe(0);
    } finally {
      registry.unregisterTool('test_unlisted_probe');
    }
    expect(toolAreaOff({ name: 'test_unlisted_probe' }, { includeHealthConnect: true, areas: WRITE_ALL })).toEqual({ area: 'none', say: 'This is off for Claude.' });
  });

  it('an area a grant doesn’t list is none, and the GET still lists its toggle', async () => {
    const g = await issueGrant(u, { meals: 'read' });
    const list = await request().get('/api/me/connected-apps').set(as(u.token));
    const app = list.body.apps.find((a: { id: string }) => a.id === g.documentId);
    expect(app.areas.recipes ?? 'none').toBe('none');
    expect(list.body.areaTable.map((r: { id: string }) => r.id)).toContain('recipes');
  });
});

describe('the live types need gym write on the main connector (§1)', () => {
  it('presence: a main grant at gym read can’t read what’s open; gym write can; the gym connector keeps read', async () => {
    const u = await seedUser('Rita Read');
    const grant = (areas: Record<string, string>, connector: 'main' | 'gym') =>
      ({ userId: u.id, userDocumentId: 'doc', grantId: 0, clientId: 'c', clientHost: 'claude.ai', scope: [], includeHealthConnect: false, areas, connector }) as unknown as AccessGrant;
    for (const uid of LIVE_UIDS) {
      expect(levelNeededFor(uid, 'main')).toBe('write');
      expect(levelNeededFor(uid, 'gym')).toBe('read');
    }
    expect(levelNeededFor('api::workout-session.workout-session', 'main')).toBe('read');
    await expect(liveReader(getStrapi(), grant({ gym: 'read' }, 'main'))()).rejects.toMatchObject({ status: 'not_allowed' });
    await expect(liveReader(getStrapi(), grant({ gym: 'write' }, 'main'))()).resolves.toBeDefined();
    await expect(liveReader(getStrapi(), grant({ gym: 'read' }, 'gym'))()).resolves.toBeDefined();
  });
});

describe('fresh levels (§3, §10.3)', () => {
  it('lower gym mid-session in the app, and the same token’s next log_set is area_off', async () => {
    const u = await seedUser('Fay Fresh');
    const snap = {
      sessionClientId: randomUUID(),
      openedAt: new Date(Date.now() - 60_000).toISOString(),
      version: 0,
      units: 'lb',
      current: { exerciseId: 'leg-press', setIndex: 0, warmup: false, setNo: 1, setsInExercise: 2, reps: 8, weight: 60 },
      next: null,
      restEndsAt: null,
      queue: [
        { exerciseId: 'leg-press', setIndex: 0 },
        { exerciseId: 'leg-press', setIndex: 1 },
      ],
      exercises: [
        {
          exerciseId: 'leg-press',
          sets: [
            { setIndex: 0, warmup: false, reps: 8, weight: 60, done: false },
            { setIndex: 1, warmup: false, reps: 8, weight: 60, done: false },
          ],
        },
      ],
    };
    expect((await request().put('/api/me/live-session').set(as(u.token)).send(snap)).status).toBe(200);
    const g = await issueGrant(u, { ...WRITE_ALL, gym: 'write' });
    expect(okOf(await callTool(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 })).status).toBe('saved');
    expect((await request().patch(`/api/me/connected-apps/${g.documentId}`).set(as(u.token)).send({ areas: { gym: 'read' } })).status).toBe(200);
    expect((await callTool(g.raw, 'log_set', { clientId: randomUUID(), reps: 8 })).result.structuredContent).toMatchObject({ status: 'area_off', area: 'gym' });
  });
});

describe('the Health Connect filter at the starting levels (§10.5)', () => {
  it('imported rows are absent and every Health Connect number is null; with health_connect read they show', async () => {
    const u = await seedUser('Hana Health');
    const day = '2026-11-28';
    const ENRICH = { avgHr: 120, maxHr: 150, activeKcal: 200, distanceM: 3000, from: ['x'], readAt: '2026-11-28T15:00:00.000Z' };
    const base = { owner: u.id, localDate: day, movingSeconds: 1800, pauses: [] };
    await q('api::activity-session.activity-session').create({ data: { ...base, clientId: uuid(), type: 'walk', startedAt: `${day}T14:00:00.000Z`, endedAt: `${day}T14:30:00.000Z`, source: 'nokaru', enrichment: ENRICH, distanceM: 2000, distanceSource: 'health_connect' } });
    await q('api::activity-session.activity-session').create({ data: { ...base, clientId: uuid(), type: 'ride', startedAt: `${day}T17:00:00.000Z`, endedAt: `${day}T17:30:00.000Z`, source: 'health_connect', hcRecordId: 'hc-1', enrichment: ENRICH } });
    await q('api::workout-session.workout-session').create({
      data: { owner: u.id, clientId: uuid(), localDate: day, startedAt: `${day}T08:00:00.000Z`, endedAt: `${day}T09:00:00.000Z`, sequenceNo: 1, planWeek: 1, enrichment: ENRICH, sets: [{ exerciseId: 'goblet-squat', setIndex: 0, warmup: false, weight: 35, unit: 'lb', reps: 10, done: true, hr: { avg: 128, max: 151, recoveryDrop: 24 } }], cardio: [{ kind: 'finisher', minutes: 10, inclinePct: null, speed: null, enrichment: ENRICH }] },
    });
    const at = async (areas: Record<string, string>) => okOf(await callTool((await issueGrant(u, areas)).raw, 'list_workouts', { from: day, to: day }));
    const off = await at(startingLevels());
    expect(off.activities.map((a: { type: string }) => a.type)).toEqual(['walk']);
    expect(off.activities[0]).toMatchObject({ enrichment: null, distanceKm: null });
    expect(off.sessions[0]).toMatchObject({ enrichment: null });
    expect(off.sessions[0].cardio[0].enrichment).toBeNull();
    expect(off.sessions[0].exercises[0].sets[0].hr).toBeNull();
    const on = await at({ ...startingLevels(), health_connect: 'read' });
    expect(on.activities.map((a: { type: string }) => a.type)).toEqual(['walk', 'ride']);
    expect(on.sessions[0].exercises[0].sets[0].hr).toEqual({ avg: 128, max: 151, recoveryDrop: 24 });
  });
});

describe('the cutoff (§7)', () => {
  afterEach(() => getStrapi().config.set(STOPS_AT, null));

  it('ships the 1.9 cutoff: 2027-01-14, 30 days after the 2026-12-15 release (the PM’s cut)', () => {
    expect(GYM_CONNECTOR_STOPS_AT).toBe('2027-01-14T00:00:00Z');
    getStrapi().config.set(STOPS_AT, undefined);
    expect(gymStopsAt(getStrapi())).toBe('2027-01-14T00:00:00.000Z');
    expect(gymCutoffPassed(getStrapi(), new Date('2027-01-13T23:59:59.999Z'))).toBe(false);
    expect(gymCutoffPassed(getStrapi(), new Date('2027-01-14T00:00:00.000Z'))).toBe(true);
  });

  it('with stopsAt null nothing is cut off, and the GET answers null', async () => {
    const u = await seedUser('Nia Null');
    const g = await issueGym(u);
    expect((await gymList(g.raw)).status).toBe(200);
    expect(await sweepGymCutoff(getStrapi())).toBe(0);
    const list = await request().get('/api/me/connected-apps').set(as(u.token));
    expect(list.body.apps.find((a: { id: string }) => a.id === g.documentId)).toMatchObject({ connector: 'gym', stopsAt: null, ceiling: { gym: 'write' } });
  });

  it('a set date shows on gym grants only; past it, a gym token is refused and its grant revoked, with a cutoff row', async () => {
    const u = await seedUser('Cass Cutoff');
    const g = await issueGym(u);
    const main = await issueGrant(u, WRITE_ALL);
    getStrapi().config.set(STOPS_AT, '2099-01-01T00:00:00.000Z');
    const list = await request().get('/api/me/connected-apps').set(as(u.token));
    expect(list.body.apps.find((a: { id: string }) => a.id === g.documentId).stopsAt).toBe('2099-01-01T00:00:00.000Z');
    expect(list.body.apps.find((a: { id: string }) => a.id === main.documentId).stopsAt).toBeNull();
    expect((await gymList(g.raw)).status).toBe(200);
    getStrapi().config.set(STOPS_AT, '2020-01-01T00:00:00.000Z');
    expect((await gymList(g.raw)).status).toBe(401);
    expect((await q(GRANT).findOne({ where: { id: g.grantId } })).revokedAt).not.toBeNull();
    const rows = await q(AUDIT).findMany({ where: { grantId: g.grantId, tool: 'area:gym' } });
    expect(rows).toEqual([expect.objectContaining({ status: 'write->none', scope: 'cutoff' })]);
    // The main grant is untouched
    expect((await listTools(main.raw)).length).toBeGreaterThan(0);
  });

  it('two cutoffs racing on one grant write one history row (QA 3 on #765)', async () => {
    const u = await seedUser('Rae Race');
    const g = await issueGym(u);
    const grant = { id: g.grantId, userId: u.id, clientId: CLIENT, areas: { gym: 'write' } };
    await Promise.all([cutOffGymGrant(getStrapi(), grant), cutOffGymGrant(getStrapi(), grant)]);
    expect((await q(GRANT).findOne({ where: { id: g.grantId } })).revokedAt).not.toBeNull();
    expect(await q(AUDIT).findMany({ where: { grantId: g.grantId, tool: 'area:gym' } })).toEqual([expect.objectContaining({ status: 'write->none', scope: 'cutoff' })]);
    expect((await gymList(g.raw)).status).toBe(401);
  });

  it('the daily sweep ends every live gym grant once the date has passed', async () => {
    const u = await seedUser('Sid Sweep');
    const g = await issueGym(u, 'read');
    getStrapi().config.set(STOPS_AT, '2020-01-01T00:00:00.000Z');
    expect(await sweepGymCutoff(getStrapi())).toBeGreaterThanOrEqual(1);
    expect((await q(GRANT).findOne({ where: { id: g.grantId } })).revokedAt).not.toBeNull();
    expect(await q(AUDIT).findMany({ where: { grantId: g.grantId, tool: 'area:gym' } })).toEqual([expect.objectContaining({ status: 'read->none', scope: 'cutoff' })]);
  });
});

describe('the migration (§7, §10.9)', () => {
  const store = () => getStrapi().store({ type: 'core', name: 'nokaru', key: 'one-connector-migration' });
  const grantOf = async (u: McpUser, areas: Record<string, string> | null, consentVersion: string | null) => {
    const g = await issueGrant(u, areas);
    await q(GRANT).update({ where: { id: g.grantId }, data: { consentVersion } });
    return g;
  };
  const areasOf = async (id: number) => (await q(GRANT).findOne({ where: { id } })).areas;
  const rowsOf = async (id: number) => q(AUDIT).findMany({ where: { grantId: id, tool: { $startsWith: 'area:' } } });

  it('lowers gym only: write → read on draft-F, none on older wordings; audited; never twice', async () => {
    const u = await seedUser('Mig Ration');
    const fWrite = await grantOf(u, { ...WRITE_ALL, gym: 'write', recipes: 'write' }, DRAFT_F);
    const fRead = await grantOf(u, { ...WRITE_ALL, gym: 'read' }, DRAFT_F);
    const gRead = await grantOf(u, startingLevels(), DRAFT_G);
    const eRead = await grantOf(u, { ...WRITE_ALL, gym: 'read' }, 'draft-E-areas-write-2026-12-05');
    const eWrite = await grantOf(u, { ...WRITE_ALL, gym: 'write' }, 'draft-E-areas-write-2026-12-05');
    const legacy = await grantOf(u, null, 'draft-A-2026-11-29');
    const off = await grantOf(u, { ...WRITE_ALL, gym: 'none' }, 'draft-B-areas-2026-12-01');
    const gym = await issueGym(u, 'write');
    await store().delete({});

    await migrateToOneConnector(getStrapi());

    expect(await areasOf(fWrite.grantId)).toEqual({ ...WRITE_ALL, gym: 'read', recipes: 'write' });
    expect(await areasOf(fRead.grantId)).toEqual({ ...WRITE_ALL, gym: 'read' });
    expect(await areasOf(gRead.grantId)).toEqual(startingLevels());
    expect((await areasOf(eRead.grantId)).gym).toBe('none');
    expect((await areasOf(eWrite.grantId)).gym).toBe('none');
    // A legacy grant gets its levels in effect stored, gym off
    expect(await areasOf(legacy.grantId)).toMatchObject({ meals: 'read', weights: 'read', gym: 'none', targets: 'read' });
    expect(await areasOf(off.grantId)).toEqual({ ...WRITE_ALL, gym: 'none' });
    expect(await areasOf(gym.grantId)).toEqual({ gym: 'write' });

    expect(await rowsOf(fWrite.grantId)).toEqual([expect.objectContaining({ tool: 'area:gym', status: 'write->read', scope: 'migration' })]);
    expect(await rowsOf(eRead.grantId)).toEqual([expect.objectContaining({ status: 'read->none', scope: 'migration' })]);
    expect(await rowsOf(eWrite.grantId)).toEqual([expect.objectContaining({ status: 'write->none', scope: 'migration' })]);
    for (const g of [fRead, gRead, off, gym]) expect(await rowsOf(g.grantId)).toEqual([]);
    const history = await request().get(`/api/me/connected-apps/${fWrite.documentId}/access-history`).set(as(u.token));
    expect(history.body.history).toEqual([expect.objectContaining({ area: 'gym', from: 'write', to: 'read', reason: 'migration' })]);

    // The user turns Gym changes back on (1.9, with its line); a second run changes nothing
    expect((await request().patch(`/api/me/connected-apps/${fWrite.documentId}`).set(as(u.token)).send({ areas: { gym: 'write' }, gymLineShown: true })).status).toBe(200);
    expect(await migrateToOneConnector(getStrapi())).toBe(0);
    expect((await areasOf(fWrite.grantId)).gym).toBe('write');
    expect(await rowsOf(eRead.grantId)).toHaveLength(1);
  });

  it('an old-wording grant lowered to none reads gym types again once a 1.9 app raises it; a 1.8-style PATCH can’t', async () => {
    const u = await seedUser('Ola Old');
    const day = '2026-11-21';
    await q('api::activity-session.activity-session').create({ data: { owner: u.id, clientId: uuid(), localDate: day, type: 'run', startedAt: `${day}T07:00:00.000Z`, endedAt: `${day}T07:30:00.000Z`, movingSeconds: 1800, pauses: [], source: 'nokaru' } });
    const g = await grantOf(u, { ...WRITE_ALL, gym: 'read' }, 'draft-B-areas-2026-12-01');
    await store().delete({});
    await migrateToOneConnector(getStrapi());
    expect((await callTool(g.raw, 'list_workouts', { from: day, to: day })).result.structuredContent).toMatchObject({ status: 'area_off', area: 'gym' });
    const patch = (data: Record<string, unknown>) => request().patch(`/api/me/connected-apps/${g.documentId}`).set(as(u.token)).send(data);
    expect((await patch({ preset: 'read_only' })).body.error.details.code).toBe('gym_line_required');
    expect((await patch({ areas: { gym: 'none', meals: 'read' } })).status).toBe(200);
    expect((await patch({ areas: { gym: 'read' }, gymLineShown: true })).status).toBe(200);
    expect(okOf(await callTool(g.raw, 'list_workouts', { from: day, to: day })).activities.map((a: { type: string }) => a.type)).toEqual(['run']);
  });
});
