/** Connected apps and the separate sharing consent (plan D7, M6). */
import { createHash, randomBytes } from 'node:crypto';

import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TEST_PASSWORD, as, createUser } from '../helpers/users';
import { callTool, listTools } from '../helpers/mcp';
import { ONE_CONNECTOR_WORDING, startingLevels } from '../../src/lib/mcp-areas';

const HOST = 'localhost:1337';
const ORIGIN = `http://${HOST}`;
const BASE = '/api/fitness';
const RESOURCE = `${ORIGIN}${BASE}/mcp`;
const CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

const get = (path: string) => request().get(path).set('Host', HOST);
const post = (path: string) => request().post(path).set('Host', HOST);
const q = (uid: string) => getStrapi().db.query(uid);

let member: { email: string; documentId: string; id: number; token: string };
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
  return { allow, code: new URL(allow.headers.location).searchParams.get('code') as string, verifier, p };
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


const me = (path: string) => request().get(path).set(as(member.token));
const apps = async () => (await me('/api/me/connected-apps')).body as { sharing: boolean; apps: Array<{ id: string; clientHost: string; lastUsedAt: string | null; verified: boolean }> };

describe('the consent screen (plain, mcp-one-connector.md §2) and the sharing consent', () => {
  it('the plain screen: no choices on it (no radios, no checkboxes, no presets), Health Connect off, equal Allow and Don’t allow', async () => {
    const { consent } = await toConsent(params(pkce().challenge));
    expect(consent.text).toContain('Connect Claude to Nokaru');
    expect(consent.text).toContain('Claude starts able to read your meals');
    expect(consent.text).toContain('and to change nothing.');
    expect(consent.text).toContain('Nokaru never sells your data or uses it for ads.');
    expect(consent.text).toContain('Settings › Claude access');
    expect(consent.text).toContain('stay off until you turn on the Health Connect toggle in the app');
    expect(consent.text).not.toMatch(/<input type="(radio|checkbox)"/);
    expect(consent.text).not.toMatch(/name="area_|name="include_health_connect"|name="scope_write"/);
    expect(consent.text).not.toMatch(/value="allow_all"|value="allow_custom"|value="write"/);
    expect(consent.text).toMatch(/value="deny">Don’t allow<\/button>/);
    expect(consent.text).toMatch(/value="allow">Allow<\/button>/);
  });

  it('sharing is off at first; Allow on this screen turns it on and logs the consent with its wording version', async () => {
    expect((await apps()).sharing).toBe(false);
    await connect();
    expect((await apps()).sharing).toBe(true);
    const grant = await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').findOne({ where: { user: { id: member.id }, revokedAt: null } });
    // The plain screen is logged as draft-G (mcp-one-connector.md §2)
    expect(grant.consentVersion).toBe(ONE_CONNECTOR_WORDING);
    expect(ONE_CONNECTOR_WORDING).toBe('draft-G-one-connector-2026-12-07');
    expect(grant.consentedAt).toBeTruthy();
  });

  it('a copy override changes the text without a code change', async () => {
    getStrapi().config.set('plugin::end-users-mcp.copy', { 'consent.plain.title': 'Link {resource} to Claude?' });
    try {
      const { consent } = await toConsent(params(pkce().challenge));
      expect(consent.text).toContain('Link Nokaru to Claude?');
    } finally {
      getStrapi().config.set('plugin::end-users-mcp.copy', {});
    }
  });
});

describe('plain consent (mcp-one-connector.md §2): the grant stores the starting levels, whatever the form carries', () => {
  const grantNow = () => getStrapi().db.query('plugin::end-users-mcp.mcp-grant').findOne({ where: { user: { id: member.id }, revokedAt: null }, orderBy: { id: 'desc' } });
  const consentWith = async (fields: Record<string, string>, scope?: string) => {
    const p = params(pkce().challenge, scope === undefined ? {} : { scope });
    const { jar, consent } = await toConsent(p);
    const res = await post(`${BASE}/authorize/consent`).set('Cookie', jar.header).type('form').send({ ...p, csrf: csrfOf(consent.text), ...fields });
    expect(res.status).toBe(302);
    return res;
  };
  const codeScope = async () => (await getStrapi().db.query('plugin::end-users-mcp.mcp-code').findOne({ where: {}, orderBy: { id: 'desc' } })).scope as string;
  const READ_AT_START = ['checkins', 'days_off', 'gym', 'meals', 'recipes', 'steps', 'targets', 'water', 'weights'];

  it('Allow: every non-health area at read, the health areas (and foods, body) none, Health Connect off, both scopes', async () => {
    await consentWith({ decision: 'allow' });
    const g = await grantNow();
    expect(g.areas).toEqual(startingLevels());
    for (const a of READ_AT_START) expect(g.areas[a]).toBe('read');
    expect(g.areas).toMatchObject({ health_connect: 'none', hurt_reports: 'none', foods: 'none', body: 'none' });
    expect(JSON.stringify(g.areas)).not.toContain('write');
    expect(g.includeHealthConnect).toBe(false);
    expect(g.scope).toBe('nokaru.read nokaru.write');
  });

  it.each([
    ['the old Advanced fields', { decision: 'allow_custom', area_meals: 'none', area_weights: 'write', area_gym: 'write', include_health_connect: '1', area_hurt_reports: '1' }],
    ['the old "Read & write all" preset', { decision: 'allow_all', area_meals: 'write', include_health_connect: '1' }],
    ['made-up areas and levels', { decision: 'allow', area_made_up: 'read', area_weights: 'admin', area_health_connect: 'read', area_foods: 'read', area_body: 'read' }],
  ])('fail closed: %s never widen (or narrow) anything; the starting levels are stored', async (_label, fields) => {
    await consentWith(fields);
    const g = await grantNow();
    expect(g.areas).toEqual(startingLevels());
    expect(g.areas).not.toHaveProperty('made_up');
    expect(JSON.stringify(g.areas)).not.toContain('write');
    expect(g.includeHealthConnect).toBe(false);
  });

  it('a re-consent resets the levels to the starting levels: nothing from before is kept', async () => {
    await consentWith({ decision: 'allow' });
    const before = await grantNow();
    await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').update({ where: { id: before.id }, data: { areas: { ...before.areas, meals: 'write', weights: 'none', health_connect: 'read' }, includeHealthConnect: true } });
    await consentWith({ decision: 'allow' });
    const g = await grantNow();
    expect(g.areas).toEqual(startingLevels());
    expect(g.includeHealthConnect).toBe(false);
  });

  it.each([
    ['nokaru.read offline_access', 'nokaru.read nokaru.write offline_access'],
    ['nokaru.read nokaru.write offline_access', 'nokaru.read nokaru.write offline_access'],
    ['nokaru.read', 'nokaru.read nokaru.write'],
  ])('asked for %s: the grant holds both scopes, the code adds offline_access only when asked (levels, not scopes, decide each call)', async (asked, code) => {
    await consentWith({ decision: 'allow' }, asked);
    expect((await grantNow()).scope).toBe('nokaru.read nokaru.write');
    expect(await codeScope()).toBe(code);
  });

  it('deny stores nothing new', async () => {
    const before = await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').count({ where: { user: { id: member.id } } });
    const res = await consentWith({ decision: 'deny' });
    expect(new URL(res.headers.location).searchParams.get('error')).toBe('access_denied');
    expect(await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').count({ where: { user: { id: member.id } } })).toBe(before);
  });

  it('a token can’t refresh into a scope the grant doesn’t hold (invalid_scope)', async () => {
    const { code, verifier, p } = await codeFor();
    const token = await exchange(code, verifier, p);
    expect(token.status).toBe(200);
    const wider = await post(`${BASE}/token`).type('form').send({ grant_type: 'refresh_token', refresh_token: token.body.refresh_token, client_id: CLIENT_ID, resource: RESOURCE, scope: 'nokaru.read nokaru.admin' });
    expect(wider.status).toBe(400);
    expect(wider.body.error).toBe('invalid_scope');
  });

  describe('end to end: consent, token, tools/list, refresh (mcp-one-connector.md §4)', () => {
    // Every main-connector tool, the live gym ones and voice control's (mcp-voice-control.md) included
    const ALL_TOOLS = [
      'add_lift', 'add_past_lift', 'add_past_set', 'change_past_lift', 'create_recipe', 'delete_meal', 'delete_recipe', 'do_later', 'end_workout', 'find_lift', 'find_recipes', 'get_days', 'get_gym', 'get_next_session', 'get_pushup_rung', 'get_recipe',
      'get_month_review', 'get_targets', 'get_today', 'get_weights', 'list_meals', 'list_water', 'list_workouts', 'log_meal', 'log_set', 'log_water', 'log_weight', 'mark_day_off', 'rate_set', 'remove_past_set', 'set_next_weight', 'set_pushup_rung', 'set_recipe_favorite', 'set_recipe_hidden',
      'set_setup_note', 'skip_lift', 'start_workout', 'undo_last', 'update_meal', 'update_past_set', 'update_recipe', 'workout_status',
      // mcp-food-tools.md: the usual tools are listed; the My foods ones aren't at foods none (§1)
      'delete_usual', 'list_usuals', 'log_usual', 'save_usual', 'update_usual',
      // day-tags.md §4
      'get_day_tags', 'tag_day', 'untag_day',
      // mcp-plan-break.md §1: both served, BREAK_WRITES_LIVE being on
      'list_breaks', 'plan_break',
    ].sort();
    const names = async (at: string) => (await listTools(at)).map((t) => t.name).sort();
    /** Authorize (no `scope` param when undefined), consent with `fields`, exchange: the token answer. */
    const connectWith = async (scope: string | undefined, fields: Record<string, string>) => {
      const { verifier, challenge } = pkce();
      const p: Record<string, string> = params(challenge, scope === undefined ? {} : { scope });
      if (scope === undefined) delete p.scope;
      const { jar, consent } = await toConsent(p);
      const res = await post(`${BASE}/authorize/consent`).set('Cookie', jar.header).type('form').send({ ...p, csrf: csrfOf(consent.text), ...fields });
      expect(res.status).toBe(302);
      const token = await exchange(new URL(res.headers.location).searchParams.get('code') as string, verifier, p);
      expect(token.status).toBe(200);
      return token.body as { access_token: string; refresh_token?: string; scope: string };
    };

    it.each([
      ['write asked for', 'nokaru.read nokaru.write offline_access'],
      ['only nokaru.read asked for', 'nokaru.read offline_access'],
      ['no scope param (the base scope)', undefined],
    ])('%s, even with the old "Read & write all" posted: every tool listed, before and after a refresh; a write call is area_off and writes nothing', async (_label, scope) => {
      const token = await connectWith(scope, { decision: 'allow_all', area_meals: 'write' });
      expect(token.scope.split(' ')).toEqual(expect.arrayContaining(['nokaru.read', 'nokaru.write']));
      expect(await names(token.access_token)).toEqual(ALL_TOOLS);
      // Meals starts at read: the write tool is refused with the fixed sentence, and logs nothing
      const meals = await q('api::meal-entry.meal-entry').count({ where: {} });
      const off = await callTool(token.access_token, 'log_meal', { name: 'Rice', kcal: 200 });
      expect(off.result).toMatchObject({ isError: true, structuredContent: { status: 'area_off', area: 'meals', say: 'Meals changes are off. Turn them on in Nokaru › Settings › Claude access.' } });
      expect(await q('api::meal-entry.meal-entry').count({ where: {} })).toBe(meals);
      // The push-up surface: gym starts at read, so set_pushup_rung is off too
      const rung = await callTool(token.access_token, 'set_pushup_rung', { rung: 'floor' });
      expect(rung.result).toMatchObject({ isError: true, structuredContent: { status: 'area_off', area: 'gym' } });
      if (!token.refresh_token) return;
      const again = await refresh(token.refresh_token);
      expect(again.status).toBe(200);
      expect(await names(again.body.access_token)).toEqual(ALL_TOOLS);
    });
  });
});

describe('Settings › Connected apps', () => {
  it('lists the client host and last use, and never a token', async () => {
    await connect();
    const res = await me('/api/me/connected-apps');
    expect(res.status).toBe(200);
    expect(res.body.apps.length).toBeGreaterThan(0);
    expect(res.body.apps[0]).toMatchObject({ clientHost: 'claude.ai', verified: true, scopes: ['nokaru.read', 'nokaru.write'], includeHealthConnect: false });
    expect(res.body.apps[0].lastUsedAt).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toMatch(/token|Hash|family|code/i);
  });

  it('revoking one app leaves the others working', async () => {
    const reg = await post(`${BASE}/register`).send({ client_name: 'Local tool', redirect_uris: [CALLBACK] });
    const a = await connect();
    const { code, verifier, p } = await codeFor({ client_id: reg.body.client_id });
    const b = (await exchange(code, verifier, p)).body;
    const list = await apps();
    const dcr = list.apps.find((x) => !x.verified);
    expect(dcr).toBeDefined();
    expect((await request().delete(`/api/me/connected-apps/${dcr!.id}`).set(as(member.token))).status).toBe(204);
    // The grant, its tokens and its refresh family all die at once
    expect(await mcpStatus(b.access_token)).toBe(401);
    expect((await refresh(b.refresh_token)).body.error).toBe('invalid_grant');
    const family = await getStrapi().db.query('plugin::end-users-mcp.mcp-family').findMany({ where: { grant: { documentId: dcr!.id } } });
    expect(family.length).toBeGreaterThan(0);
    expect(family.every((f: { revokedAt: unknown }) => f.revokedAt)).toBe(true);
    expect(await mcpStatus(a.access_token)).not.toBe(401);
    expect((await refresh(a.refresh_token)).status).toBe(200);
  });

  it('another user’s app, or an unknown id, is 404', async () => {
    const other = await createUser({ role: 'Member', name: 'Eve Sample' });
    const mine = (await apps()).apps[0];
    expect((await request().delete(`/api/me/connected-apps/${mine.id}`).set(as(other.token))).status).toBe(404);
    expect((await request().delete('/api/me/connected-apps/nope').set(as(member.token))).status).toBe(404);
  });

  it('revoke-all ends every connection at once', async () => {
    const t = await connect();
    const res = await request().post('/api/me/connected-apps/revoke-all').set(as(member.token));
    expect(res.status).toBe(200);
    expect(res.body.revoked).toBeGreaterThan(0);
    expect(await mcpStatus(t.access_token)).toBe(401);
    expect((await apps()).apps).toEqual([]);
  });

  it('turning sharing off revokes everything, and the next tool call is a 401', async () => {
    const t = await connect();
    const off = await request().put('/api/me/mcp-sharing').set(as(member.token)).send({ enabled: false });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ sharing: false });
    expect(off.body.revoked).toBeGreaterThan(0);
    expect(await mcpStatus(t.access_token)).toBe(401);
    expect((await refresh(t.refresh_token)).body.error).toBe('invalid_grant');
    expect((await apps()).sharing).toBe(false);
    expect((await request().put('/api/me/mcp-sharing').set(as(member.token)).send({ enabled: 'yes' })).status).toBe(400);
  });

  it('a Pending user can’t list or change Connected apps', async () => {
    const pending = await createUser({ role: 'Pending' });
    for (const res of [
      await request().get('/api/me/connected-apps').set(as(pending.token)),
      await request().put('/api/me/mcp-sharing').set(as(pending.token)).send({ enabled: true }),
      await request().post('/api/me/connected-apps/revoke-all').set(as(pending.token)),
    ]) expect(res.status).toBe(403);
  });

  it('signed out: 401 or 403', async () => {
    expect([401, 403]).toContain((await request().get('/api/me/connected-apps')).status);
  });
});

describe('SEC-036: sharing is part of standing', () => {
  it('sharing switched off by an admin edit (no route) refuses verify and refresh, and revokes for good', async () => {
    const t = await connect();
    expect(await mcpStatus(t.access_token)).not.toBe(401);
    const profile = await getStrapi().db.query('plugin::end-users.profile').findOne({ where: { user: { id: member.id } } });
    await getStrapi().db.query('plugin::end-users.profile').update({ where: { id: profile.id }, data: { mcpSharing: false } });
    expect(await mcpStatus(t.access_token)).toBe(401);
    expect((await refresh(t.refresh_token)).body.error).toBe('invalid_grant');
    // Durable: sharing on again, the old tokens stay dead
    await getStrapi().db.query('plugin::end-users.profile').update({ where: { id: profile.id }, data: { mcpSharing: true } });
    expect(await mcpStatus(t.access_token)).toBe(401);
    expect(await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').count({ where: { user: { id: member.id }, revokedAt: null } })).toBe(0);
  });
});

// Last in the file: it changes the member's password
describe('SEC-042 follow-up: a new password disconnects connected apps', () => {
  it('changing the password revokes every grant and its tokens', async () => {
    const { access_token, refresh_token } = await connect();
    expect(await mcpStatus(access_token)).not.toBe(401);
    const changed = await request()
      .post('/api/auth/change-password')
      .set(as(member.token))
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'another-horse-battery-2' });
    expect(changed.status).toBe(200);
    expect(await mcpStatus(access_token)).toBe(401);
    expect((await refresh(refresh_token)).status).toBe(400);
    const live = await q('plugin::end-users-mcp.mcp-grant').count({ where: { user: { id: member.id }, revokedAt: null } });
    expect(live).toBe(0);
  });
});
