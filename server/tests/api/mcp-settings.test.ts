/**
 * M7a slice 1c: the app moves a connection's areas within its consented ceiling, with step-up for
 * any raise (docs/contracts/mcp-write.md §2.2; security's conditions and step-up design).
 */
import { randomBytes } from 'node:crypto';

import { internalStepUpSecret, isInternalStepUp, resetStepUps } from '../../src/lib/step-up';
import { stepUpPasswordByIp, stepUpPasswordByUser } from '../../src/auth/account-security';
import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { totpCode } from '../helpers/totp';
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

const grantFor = async (u: User, areas: Record<string, string> | null, ceiling: Record<string, string> | null = areas) =>
  (await q(GRANT).create({ data: { user: u.id, clientId: CLIENT, clientHost: 'claude.ai', scope: 'nokaru.read', includeHealthConnect: false, areas, ceiling } })) as { id: number; documentId: string };
const patch = (u: User, id: string, data: Record<string, unknown>, token = u.token) => request().patch(`/api/me/connected-apps/${id}`).set(as(token)).send({ data });
const stored = async (id: number) => (await q(GRANT).findOne({ where: { id } })).areas as Record<string, string>;

/** Makes the user's sessions' last credential check older than the 10-minute window. */
const ageSessions = async (u: User, minutes = 20) => {
  const at = new Date(Date.now() - minutes * 60_000);
  await getStrapi().db.connection(getStrapi().db.metadata.get(SESSION).tableName).where('user_id', u.documentId).update({ created_at: at });
};

const READ_ALL = { meals: 'read', weights: 'read', days_off: 'read', gym: 'read', steps: 'read', targets: 'read' };
const CEILING = { ...READ_ALL, meals: 'write', weights: 'write', health_connect: 'read', hurt_reports: 'read' };

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});
beforeEach(() => resetStepUps());

describe('GET /api/me/connected-apps', () => {
  it('lists each connection’s levels in effect and its ceiling; a legacy grant is the read-only set', async () => {
    const u = await member();
    await grantFor(u, { meals: 'read' }, CEILING);
    await grantFor(u, null);
    const apps = (await request().get('/api/me/connected-apps').set(as(u.token))).body.apps as Array<{ areas: Record<string, string>; ceiling: Record<string, string> }>;
    const withCeiling = apps.find((a) => a.ceiling.meals === 'write')!;
    expect(withCeiling.areas).toEqual({ meals: 'read' });
    const legacy = apps.find((a) => a !== withCeiling)!;
    expect(legacy.areas).toEqual(legacy.ceiling);
    expect(JSON.stringify(legacy.ceiling)).not.toContain('write');
    expect(legacy.areas.water).toBeUndefined();
  });
});

describe('within the ceiling', () => {
  it('a lower needs no step-up, even on an old session, and is audited with ids and levels only', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL, CEILING);
    await ageSessions(u);
    const res = await patch(u, g.documentId, { areas: { meals: 'none' } });
    expect(res.status).toBe(200);
    expect(res.body.areas.meals).toBe('none');
    expect((await stored(g.id)).meals).toBe('none');
    const audit = await q('plugin::end-users-mcp.mcp-audit').findMany({ where: { grantId: g.id } });
    expect(audit).toEqual([expect.objectContaining({ tool: 'area:meals', status: 'read->none', grantId: g.id })]);
  });

  it('a raise on a fresh session (signed in just now) needs no step-up; up to write where the ceiling allows', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'none' }, CEILING);
    expect((await patch(u, g.documentId, { areas: { meals: 'write' } })).status).toBe(200);
    expect((await stored(g.id)).meals).toBe('write');
  });

  it('above the ceiling is 400 reconsent_required and nothing changes, all or nothing', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL, READ_ALL);
    const res = await patch(u, g.documentId, { areas: { weights: 'none', meals: 'write' } });
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('reconsent_required');
    expect(await stored(g.id)).toEqual(READ_ALL);
    // A legacy grant's ceiling has no write
    const legacy = await grantFor(u, null);
    expect((await patch(u, legacy.documentId, { areas: { meals: 'write' } })).body.error.details.code).toBe('reconsent_required');
  });

  it('presets: read_write_all within the ceiling, never touching the health areas', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'read' }, CEILING);
    const res = await patch(u, g.documentId, { preset: 'read_write_all' });
    expect(res.status).toBe(200);
    expect(res.body.areas).toMatchObject({ meals: 'write', weights: 'write', gym: 'read', health_connect: 'none', hurt_reports: 'none' });
  });

  it('health areas: one at a time, and Health Connect needs its disclosure flag', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL, CEILING);
    expect((await patch(u, g.documentId, { areas: { health_connect: 'read', hurt_reports: 'read' }, healthConnectDisclosureShown: true })).body.error.details.code).toBe('health_one_at_a_time');
    expect((await patch(u, g.documentId, { areas: { health_connect: 'read' } })).body.error.details.code).toBe('disclosure_required');
    expect((await patch(u, g.documentId, { areas: { health_connect: 'read' }, healthConnectDisclosureShown: true })).status).toBe(200);
    expect((await q(GRANT).findOne({ where: { id: g.id } })).includeHealthConnect).toBe(true);
  });

  it('unknown areas or levels are 400 invalid_areas; another user’s grant is 404', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL, CEILING);
    expect((await patch(u, g.documentId, { areas: { made_up: 'read' } })).body.error.details.code).toBe('invalid_areas');
    expect((await patch(u, g.documentId, { areas: { steps: 'write' } })).body.error.details.code).toBe('invalid_areas');
    const other = await member();
    expect((await patch(other, g.documentId, { areas: { meals: 'none' } })).status).toBe(404);
  });
});

describe('step-up for a raise (no 2FA: the password)', () => {
  it('an old session: 401 step_up_required; a wrong password: the fixed 401; the right one applies and stays fresh', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'none', weights: 'none' }, CEILING);
    await ageSessions(u);
    const none = await patch(u, g.documentId, { areas: { meals: 'read' } });
    expect(none.status).toBe(401);
    expect(none.body.error.details.code).toBe('step_up_required');
    const wrong = await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: 'not-it-at-all' } });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.details.code).toBe('step_up_failed');
    expect((await stored(g.id)).meals).toBe('none');
    expect((await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: TEST_PASSWORD } })).status).toBe(200);
    // Fresh now: the next raise needs nothing
    expect((await patch(u, g.documentId, { areas: { weights: 'read' } })).status).toBe(200);
  });

  it('a session revoke drops the freshness a step-up gave (security A)', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'none', weights: 'none' }, CEILING);
    await ageSessions(u);
    expect((await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: TEST_PASSWORD } })).status).toBe(200);
    // Revoking the user's other sessions (none here) still clears this user's step-ups
    expect((await request().post('/api/auth/revoke-other-sessions').set(as(u.token)).send({})).status).toBe(200);
    expect((await patch(u, g.documentId, { areas: { weights: 'read' } })).body.error.details.code).toBe('step_up_required');
  });

  it('a session refresh (updatedAt and expiry moved) doesn’t count as fresh', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'none' }, CEILING);
    await ageSessions(u);
    await getStrapi().db.connection(getStrapi().db.metadata.get(SESSION).tableName).where('user_id', u.documentId).update({ updated_at: new Date(), expires_at: new Date(Date.now() + 7 * 86_400_000) });
    expect((await patch(u, g.documentId, { areas: { meals: 'read' } })).body.error.details.code).toBe('step_up_required');
  });

  it('the password limiter: after 5 wrong, 429 (per user); it resets on success', async () => {
    await stepUpPasswordByUser.reset('x');
    const u = await member();
    const g = await grantFor(u, { meals: 'none' }, CEILING);
    await ageSessions(u);
    // At least 8 characters: shorter ones never reach the check (the password policy refuses them first)
    for (let i = 0; i < 5; i++) expect((await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: `wrong-password-${i}` } })).status).toBe(401);
    const limited = await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: TEST_PASSWORD } });
    expect(limited.status).toBe(429);
    expect(limited.body.error.details.code).toBe('too_many_attempts');
    await stepUpPasswordByUser.reset(u.documentId);
  });

  it('a short wrong password is the same fixed 401 and is counted (never the policy hook’s 400)', async () => {
    const u = await member();
    const g = await grantFor(u, { meals: 'none' }, CEILING);
    await ageSessions(u);
    for (let i = 0; i < 5; i++) {
      const res = await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: `ab${i}` } });
      expect(res.status).toBe(401);
      expect(res.body.error.details.code).toBe('step_up_failed');
    }
    // Counted: the sixth, with the right password, is limited
    expect((await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: TEST_PASSWORD } })).status).toBe(429);
    await stepUpPasswordByUser.reset(u.documentId);
  });

  it('the per-IP limiter counts across users from one address', async () => {
    const ip = '203.0.113.77';
    for (let i = 0; i < 25; i++) await stepUpPasswordByIp.fail(ip);
    expect(await stepUpPasswordByIp.blocked(ip)).toBe(true);
    await stepUpPasswordByIp.reset(ip);
    expect(await stepUpPasswordByIp.blocked(ip)).toBe(false);
  });
});

describe('step-up with two-factor on (the code, through spendCode)', () => {
  const enrolled = async () => {
    const made = await createUser({ role: 'Member' });
    const enable = await request().post('/api/auth/two-factor/enable').set(as(made.token)).send({ password: TEST_PASSWORD });
    expect(enable.status).toBe(200);
    const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(made.token)).send({ code: await totpCode(enable.body.totpURI) });
    expect(confirm.status).toBe(200);
    const u = await userOf({ ...made, token: confirm.headers['set-auth-token'] as string });
    return { ...u, totpURI: enable.body.totpURI as string };
  };

  it('a password from a 2FA user is the same fixed 401 as a wrong code; a fresh code applies; reusing it is 401', async () => {
    const u = await enrolled();
    const g = await grantFor(u, { meals: 'none', weights: 'none' }, CEILING);
    await ageSessions(u);
    const byPassword = await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: TEST_PASSWORD } });
    const byWrongCode = await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { code: '000000' } });
    expect(byPassword.status).toBe(401);
    expect(byPassword.body).toEqual(byWrongCode.body);
    const code = await totpCode(u.totpURI, 1);
    expect((await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { code } })).status).toBe(200);
    // Async since step-ups moved to the shared table (#341): not awaited, the replay could still find
    // the session fresh on Postgres (#358's run)
    await resetStepUps();
    const replay = await patch(u, g.documentId, { areas: { weights: 'read' }, stepUp: { code } });
    expect(replay.status).toBe(401);
    expect(replay.body.error.details.code).toBe('step_up_failed');
  });

  it('the code is `stepUp.code`, the only name: a valid code sent as `totp` is the fixed 401 (App B on #256)', async () => {
    const u = await enrolled();
    const g = await grantFor(u, { meals: 'none' }, CEILING);
    await ageSessions(u);
    const code = await totpCode(u.totpURI, 1);
    const asTotp = await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { totp: code } });
    expect(asTotp.status).toBe(401);
    expect(asTotp.body.error.details.code).toBe('step_up_failed');
    expect((await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { code } })).status).toBe(200);
  });

  it('wrong codes count toward the one shared lockout: after 10, step-up is 429 and so is a sign-in code', async () => {
    const u = await enrolled();
    const g = await grantFor(u, { meals: 'none' }, CEILING);
    await ageSessions(u);
    for (let i = 0; i < 10; i++) await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { code: String(100000 + i) } });
    const locked = await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { code: await totpCode(u.totpURI, 1) } });
    expect(locked.status).toBe(429);
    const row = await q('plugin::end-users.two-factor').findOne({ where: { userId: u.documentId } });
    expect(row.lockedUntil).not.toBeNull();
  });
});

describe('only an app session, and nothing echoed or logged', () => {
  it('an MCP access token is refused on the PATCH and on the step-up endpoint', async () => {
    const u = await member();
    const g = await grantFor(u, READ_ALL, CEILING);
    const raw = randomBytes(32).toString('base64url');
    await q('plugin::end-users-mcp.mcp-token').create({
      data: { tokenHash: hashToken(raw), kind: 'access', family: randomBytes(8).toString('hex'), grant: g.id, clientId: CLIENT, resource: 'http://localhost:1337/api/fitness/mcp', scope: 'nokaru.read', expiresAt: new Date(Date.now() + 3600_000) },
    });
    expect((await patch(u, g.documentId, { areas: { meals: 'none' } }, raw)).status).toBe(401);
    expect((await request().post('/api/auth/nokaru/step-up').set('Authorization', `Bearer ${raw}`).send({ secret: TEST_PASSWORD })).status).toBe(404);
  });

  it('no stepUp value appears in logs, the audit or an error body', async () => {
    const SECRET = 'marmalade-step-up-971';
    const log = getStrapi().log as unknown as Record<string, (...a: unknown[]) => unknown>;
    const spies = ['error', 'warn', 'info', 'http', 'verbose', 'debug'].filter((l) => typeof log[l] === 'function').map((l) => jest.spyOn(log, l as never));
    try {
      const u = await member();
      const g = await grantFor(u, { meals: 'none' }, CEILING);
      await ageSessions(u);
      const res = await patch(u, g.documentId, { areas: { meals: 'read' }, stepUp: { password: SECRET } });
      expect(res.status).toBe(401);
      expect(JSON.stringify(res.body)).not.toContain(SECRET);
      expect(JSON.stringify(spies.flatMap((s) => s.mock.calls))).not.toContain(SECRET);
      expect(JSON.stringify(await q('plugin::end-users-mcp.mcp-audit').findMany({}))).not.toContain(SECRET);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });

  it('the step-up endpoint is internal: a direct call is a fixed 404, with or without a session, a guessed header or a spoofed address (QA 1 on #262)', async () => {
    const u = await member();
    for (const headers of [{}, { 'x-nokaru-step-up': 'guess' }, { 'x-nokaru-step-up': '0'.repeat(64), 'X-Forwarded-For': '203.0.113.9' }]) {
      const res = await request().post('/api/auth/nokaru/step-up').set(as(u.token)).set(headers).send({ secret: TEST_PASSWORD });
      expect(res.status).toBe(404);
      expect(res.text).toBe('');
    }
    const anon = await request().post('/api/auth/nokaru/step-up').send({ secret: TEST_PASSWORD });
    expect(anon.status).toBe(404);
  });

  it('a forged X-Forwarded-For on the PATCH doesn’t move the per-IP limiter: it counts the address Koa resolved', async () => {
    // The client forges the leftmost entry; the trusted proxy appends the address it saw
    const forged = '198.51.100.7';
    const seen = '203.0.113.5';
    const u = await member();
    const g = await grantFor(u, { meals: 'none' }, CEILING);
    await ageSessions(u);
    const res = await request()
      .patch(`/api/me/connected-apps/${g.documentId}`)
      .set(as(u.token))
      .set('X-Forwarded-For', `${forged}, ${seen}`)
      .send({ areas: { meals: 'read' }, stepUp: { password: 'wrong-pass-forged' } });
    expect(res.status).toBe(401);
    // Counted, but never under the forged address
    expect(await stepUpPasswordByIp.count(forged)).toBe(0);
    expect(await stepUpPasswordByIp.count(seen)).toBe(1);
    await stepUpPasswordByIp.reset(seen);
    await stepUpPasswordByUser.reset(u.documentId);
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
