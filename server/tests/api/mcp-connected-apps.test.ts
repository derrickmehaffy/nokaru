/** Connected apps and the separate sharing consent (plan D7, M6). */
import { createHash, randomBytes } from 'node:crypto';

import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TEST_PASSWORD, as, createUser } from '../helpers/users';
import { listTools } from '../helpers/mcp';
import { CONSENT_AREAS_WORDING_VERSION, CONSENT_WRITE_WORDING_VERSION } from '../../src/plugins/end-users-mcp/server/lib/copy';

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

describe('the consent screen (Draft A) and the sharing consent', () => {
  it('Draft A, per area (M7a): no write opt-in, Health Connect off with its disclosure, equal Allow and Don’t allow', async () => {
    const { consent } = await toConsent(params(pkce().challenge));
    expect(consent.text).toContain('Let claude.ai use your Nokaru data?');
    expect(consent.text).toContain('It can’t change anything.');
    expect(consent.text).toContain('Nokaru never sells your data or uses it for ads.');
    expect(consent.text).toContain('Settings › Claude access');
    expect(consent.text).not.toMatch(/add or change|nokaru\.write|name="scope_write"/i);
    expect(consent.text).toContain('Include Health Connect data');
    expect(consent.text).toContain('Steps and workouts that Nokaru reads from Health Connect will also be available to Claude');
    expect(consent.text).toMatch(/<input type="checkbox" name="include_health_connect" value="1">/);
    expect(consent.text).toMatch(/value="deny">Don’t allow<\/button>/);
    expect(consent.text).toMatch(/value="allow">Allow \(read only\)<\/button>/);
    // Advanced: a choice per non-health area, read by default; the health areas are checkboxes only
    expect(consent.text).toMatch(/<input type="radio" name="area_meals" value="read" checked>/);
    expect(consent.text).toMatch(/<input type="radio" name="area_meals" value="none">/);
    expect(consent.text).not.toMatch(/name="area_health_connect"|name="area_hurt_reports" value="read"/);
    expect(consent.text).toMatch(/<input type="checkbox" name="area_hurt_reports" value="1">/);
    expect(consent.text).not.toMatch(/value="write"/);
    expect(consent.text).toMatch(/value="allow_custom">Allow my choices<\/button>/);
  });

  it('sharing is off at first; Allow on this screen turns it on and logs the consent with its wording version', async () => {
    expect((await apps()).sharing).toBe(false);
    await connect();
    expect((await apps()).sharing).toBe(true);
    const grant = await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').findOne({ where: { user: { id: member.id }, revokedAt: null } });
    expect(grant.consentVersion).toBe(CONSENT_AREAS_WORDING_VERSION);
    expect(grant.consentedAt).toBeTruthy();
  });

  it('a copy override changes the text without a code change', async () => {
    getStrapi().config.set('plugin::end-users-mcp.copy', { 'consent.title': 'Connect {client} to {resource}?' });
    try {
      const { consent } = await toConsent(params(pkce().challenge));
      expect(consent.text).toContain('Connect claude.ai to Nokaru?');
    } finally {
      getStrapi().config.set('plugin::end-users-mcp.copy', {});
    }
  });
});

describe('per-area consent (M7a slice 1b): the grant stores exactly what was picked', () => {
  const grantNow = () => getStrapi().db.query('plugin::end-users-mcp.mcp-grant').findOne({ where: { user: { id: member.id }, revokedAt: null }, orderBy: { id: 'desc' } });
  const consentWith = async (fields: Record<string, string>) => {
    const { verifier, challenge } = pkce();
    const p = params(challenge);
    const { jar, consent } = await toConsent(p);
    const res = await post(`${BASE}/authorize/consent`).set('Cookie', jar.header).type('form').send({ ...p, csrf: csrfOf(consent.text), ...fields });
    expect(res.status).toBe(302);
    void verifier;
    return res;
  };
  const NON_HEALTH = ['checkins', 'days_off', 'gym', 'meals', 'recipes', 'steps', 'targets', 'water', 'weights'];

  it('"Allow (read only)": every non-health area at read, health areas none; the ceiling is the same; Advanced fields are ignored', async () => {
    await consentWith({ decision: 'allow', area_meals: 'none', area_gym: 'none' });
    const g = await grantNow();
    expect(Object.keys(g.areas).sort()).toEqual([...NON_HEALTH, 'health_connect', 'hurt_reports'].sort());
    for (const a of NON_HEALTH) expect(g.areas[a]).toBe('read');
    expect(g.areas).toMatchObject({ health_connect: 'none', hurt_reports: 'none' });
    expect(g.ceiling).toEqual(g.areas);
    expect(g.includeHealthConnect).toBe(false);
  });

  it('"Allow my choices": each area as picked; health areas only by their own checkbox', async () => {
    await consentWith({ decision: 'allow_custom', area_meals: 'read', area_weights: 'none', area_gym: 'read', include_health_connect: '1' });
    const g = await grantNow();
    expect(g.areas).toMatchObject({ meals: 'read', weights: 'none', gym: 'read', health_connect: 'read', hurt_reports: 'none' });
    // An area missing from the form is none, not read
    expect(g.areas.steps).toBe('none');
    expect(g.includeHealthConnect).toBe(true);
    expect(g.ceiling).toEqual(g.areas);
  });

  it('fail closed: write (not offered yet), an unknown level, or a made-up area never widen anything', async () => {
    await consentWith({ decision: 'allow_custom', area_meals: 'write', area_weights: 'admin', area_made_up: 'read', area_health_connect: 'read' });
    const g = await grantNow();
    expect(g.areas).toMatchObject({ meals: 'none', weights: 'none', health_connect: 'none' });
    expect(g.areas).not.toHaveProperty('made_up');
    expect(JSON.stringify(g.areas)).not.toContain('write');
  });

  it('a re-consent replaces the levels: nothing from before is kept', async () => {
    await consentWith({ decision: 'allow_custom', area_meals: 'read', area_weights: 'read' });
    await consentWith({ decision: 'allow_custom', area_meals: 'read', area_weights: 'none' });
    const g = await grantNow();
    expect(g.areas).toMatchObject({ meals: 'read', weights: 'none' });
    expect(g.ceiling).toMatchObject({ meals: 'read', weights: 'none' });
  });

  it('deny stores nothing new', async () => {
    const before = await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').count({ where: { user: { id: member.id } } });
    const res = await consentWith({ decision: 'deny' });
    expect(new URL(res.headers.location).searchParams.get('error')).toBe('access_denied');
    expect(await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').count({ where: { user: { id: member.id } } })).toBe(before);
  });
});

describe('write consent (M7b): offered only when asked for, granted only when picked', () => {
  const WRITABLE = ['days_off', 'meals', 'recipes', 'water', 'weights'];
  const grantNow = () => getStrapi().db.query('plugin::end-users-mcp.mcp-grant').findOne({ where: { user: { id: member.id }, revokedAt: null }, orderBy: { id: 'desc' } });
  const consentWith = async (scope: string, fields: Record<string, string>) => {
    const p = params(pkce().challenge, { scope });
    const { jar, consent } = await toConsent(p);
    const res = await post(`${BASE}/authorize/consent`).set('Cookie', jar.header).type('form').send({ ...p, csrf: csrfOf(consent.text), ...fields });
    expect(res.status).toBe(302);
    const code = new URL(res.headers.location).searchParams.get('code');
    return { res, consent, code };
  };
  const codeScope = async () => (await getStrapi().db.query('plugin::end-users-mcp.mcp-code').findOne({ where: {}, orderBy: { id: 'desc' } })).scope as string;

  it('without the write scope asked for: no write level, no "Read & write" button', async () => {
    const { consent } = await toConsent(params(pkce().challenge, { scope: 'nokaru.read offline_access' }));
    expect(consent.text).not.toMatch(/value="write"/);
    expect(consent.text).not.toMatch(/value="allow_all"/);
    expect(consent.text).not.toContain('With write,');
  });

  it('with it asked for: write only on the writable areas, the second preset, and the write wording', async () => {
    const { consent } = await toConsent(params(pkce().challenge, { scope: 'nokaru.read nokaru.write offline_access' }));
    for (const area of WRITABLE) expect(consent.text).toMatch(new RegExp(`name="area_${area}" value="write"`));
    for (const area of ['gym', 'steps', 'targets', 'checkins']) expect(consent.text).not.toMatch(new RegExp(`name="area_${area}" value="write"`));
    expect(consent.text).toMatch(/value="allow_all">Allow \(read &amp; write\)<\/button>/);
    expect(consent.text).toContain('can’t change your weights, water, days off or targets');
    // draft-E (the 1.8 cut): one write wording names water and recipes together
    expect(consent.text).toContain('log meals, weigh-ins, water and days off, add recipes, and change or delete meals and your own recipes');
    expect(consent.text).toContain('or the recipe library');
  });

  it('"Read & write all": the writable areas at write, the rest at read, health none; the write scope is granted and logged', async () => {
    await consentWith('nokaru.read nokaru.write offline_access', { decision: 'allow_all', include_health_connect: '' });
    const g = await grantNow();
    for (const area of WRITABLE) expect(g.areas[area]).toBe('write');
    for (const area of ['gym', 'steps', 'targets', 'checkins']) expect(g.areas[area]).toBe('read');
    expect(g.areas).toMatchObject({ health_connect: 'none', hurt_reports: 'none' });
    expect(g.ceiling).toEqual(g.areas);
    expect(g.scope).toBe('nokaru.read nokaru.write');
    expect(g.consentVersion).toBe(CONSENT_WRITE_WORDING_VERSION);
    expect(CONSENT_WRITE_WORDING_VERSION).toBe('draft-E-areas-write-2026-12-05');
    expect(CONSENT_AREAS_WORDING_VERSION).toBe('draft-E-areas-2026-12-05');
    expect(await codeScope()).toBe('nokaru.read nokaru.write offline_access');
  });

  it('"Read only", even when write was asked for: no write level and no write scope', async () => {
    await consentWith('nokaru.read nokaru.write offline_access', { decision: 'allow', area_meals: 'write' });
    const g = await grantNow();
    expect(JSON.stringify(g.areas)).not.toContain('write');
    expect(g.scope).toBe('nokaru.read');
    expect(g.consentVersion).toBe(CONSENT_AREAS_WORDING_VERSION);
    expect(await codeScope()).toBe('nokaru.read offline_access');
  });

  it('Advanced: write where picked and allowed; never above an area’s highest, never on a health area', async () => {
    await consentWith('nokaru.read nokaru.write', { decision: 'allow_custom', area_weights: 'write', area_meals: 'read', area_gym: 'write', area_hurt_reports: 'write', include_health_connect: '1' });
    const g = await grantNow();
    expect(g.areas).toMatchObject({ weights: 'write', meals: 'read', gym: 'none', hurt_reports: 'none', health_connect: 'read' });
    expect(g.scope).toBe('nokaru.read nokaru.write');
  });

  it('write asked for by a form without the scope in the request is never granted', async () => {
    await consentWith('nokaru.read', { decision: 'allow_all', area_weights: 'write' });
    const g = await grantNow();
    expect(JSON.stringify(g.areas)).not.toContain('write');
    expect(g.scope).toBe('nokaru.read');
  });

  it('a token granted read only can’t refresh into the write scope (invalid_scope)', async () => {
    // Asked for write, picked "Read only": the token is read-only
    const { code, verifier, p } = await codeFor({ scope: 'nokaru.read nokaru.write offline_access' });
    const token = await exchange(code, verifier, p);
    expect(token.status).toBe(200);
    expect(token.body.scope).toBe('nokaru.read offline_access');
    const wider = await post(`${BASE}/token`).type('form').send({ grant_type: 'refresh_token', refresh_token: token.body.refresh_token, client_id: CLIENT_ID, resource: RESOURCE, scope: 'nokaru.read nokaru.write' });
    expect(wider.status).toBe(400);
    expect(wider.body.error).toBe('invalid_scope');
  });
  describe('end to end: consent, token, tools/list, refresh (Claude listed only the read tools, 2026-12-01)', () => {
    const READ_TOOLS = ['find_recipes', 'get_days', 'get_gym', 'get_next_session', 'get_recipe', 'get_targets', 'get_today', 'get_weights', 'list_meals', 'list_water', 'list_workouts'];
    const WRITE_TOOLS = ['create_recipe', 'delete_meal', 'delete_recipe', 'log_meal', 'log_water', 'log_weight', 'mark_day_off', 'update_meal', 'update_recipe'];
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
      ['"Read & write all"', { decision: 'allow_all' }, [...READ_TOOLS, ...WRITE_TOOLS]],
      ['Advanced, meals at write', { decision: 'allow_custom', area_meals: 'write', area_weights: 'read' }, ['delete_meal', 'get_days', 'get_today', 'get_weights', 'list_meals', 'log_meal', 'update_meal']],
    ])('write asked for, %s: the write tools are listed, and still are after a refresh', async (_label, fields, expected) => {
      const token = await connectWith('nokaru.read nokaru.write offline_access', fields);
      expect(token.scope).toBe('nokaru.read nokaru.write offline_access');
      expect(await names(token.access_token)).toEqual([...expected].sort());
      const again = await refresh(token.refresh_token as string);
      expect(again.status).toBe(200);
      expect(again.body.scope).toBe('nokaru.read nokaru.write offline_access');
      expect(await names(again.body.access_token)).toEqual([...expected].sort());
    });

    it.each([
      ['only nokaru.read asked for', 'nokaru.read offline_access'],
      ['no scope param (the base scope)', undefined],
    ])('%s, even with "Read & write all" posted: exactly the read tools, before and after a refresh', async (_label, scope) => {
      const token = await connectWith(scope, { decision: 'allow_all', area_meals: 'write' });
      expect(token.scope.split(' ')).not.toContain('nokaru.write');
      expect(await names(token.access_token)).toEqual(READ_TOOLS);
      if (!token.refresh_token) return;
      const again = await refresh(token.refresh_token);
      expect(again.status).toBe(200);
      expect(await names(again.body.access_token)).toEqual(READ_TOOLS);
    });
  });

  describe('with NOKARU_PUSHUP_RUNG on (profile.md `pushupRung`)', () => {
    afterEach(() => {
      delete process.env.NOKARU_PUSHUP_RUNG;
    });

    it('gym offers write with its line, "Read & write all" grants it, and the grant is logged on draft-F', async () => {
      process.env.NOKARU_PUSHUP_RUNG = '1';
      const { consent } = await toConsent(params(pkce().challenge, { scope: 'nokaru.read nokaru.write offline_access' }));
      expect(consent.text).toMatch(/name="area_gym" value="write"/);
      expect(consent.text).toContain('Change your push-up surface');
      expect(consent.text).toContain('With write, claude.ai can also:');
      await consentWith('nokaru.read nokaru.write offline_access', { decision: 'allow_all', include_health_connect: '' });
      const g = await grantNow();
      expect(g.areas.gym).toBe('write');
      expect(g.consentVersion).toBe('draft-F-areas-write-2026-12-05');
      await consentWith('nokaru.read nokaru.write offline_access', { decision: 'allow' });
      expect((await grantNow()).consentVersion).toBe('draft-F-areas-2026-12-05');
    });

    it('without the write scope: no gym write and no write line', async () => {
      process.env.NOKARU_PUSHUP_RUNG = '1';
      const { consent } = await toConsent(params(pkce().challenge, { scope: 'nokaru.read offline_access' }));
      expect(consent.text).not.toMatch(/name="area_gym" value="write"/);
      expect(consent.text).not.toContain('Change your push-up surface');
    });

    it('off: no gym write, no line, and the plugin’s own wording versions', async () => {
      const { consent } = await toConsent(params(pkce().challenge, { scope: 'nokaru.read nokaru.write offline_access' }));
      expect(consent.text).not.toMatch(/name="area_gym" value="write"/);
      expect(consent.text).not.toContain('Change your push-up surface');
      await consentWith('nokaru.read nokaru.write offline_access', { decision: 'allow_custom', area_gym: 'write', area_meals: 'write' });
      const g = await grantNow();
      expect(g.areas.gym).toBe('none');
      expect(g.consentVersion).toBe(CONSENT_WRITE_WORDING_VERSION);
    });
  });
});

describe('Settings › Connected apps', () => {
  it('lists the client host and last use, and never a token', async () => {
    await connect();
    const res = await me('/api/me/connected-apps');
    expect(res.status).toBe(200);
    expect(res.body.apps.length).toBeGreaterThan(0);
    expect(res.body.apps[0]).toMatchObject({ clientHost: 'claude.ai', verified: true, scopes: ['nokaru.read'], includeHealthConnect: false });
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
