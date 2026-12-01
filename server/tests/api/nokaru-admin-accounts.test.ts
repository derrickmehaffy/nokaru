/** The Nokaru admin plugin, N4: account lookup by exact address and audited account tools. */
import { emailCount, latestEmail } from '../helpers/mailbox';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, newAddress, TEST_PASSWORD } from '../helpers/users';

const PASSWORD = 'Nokaru-admin-Passw0rd!';
const AUDIT = 'plugin::nokaru-admin.audit-entry';
const USER = 'plugin::end-users.user';
let superToken: string;
let editorToken: string;
let superId: number;

const adminLogin = async (email: string, roleId: number) => {
  const created = await getStrapi().service('admin::user').create({ email, firstname: 'Test', lastname: 'Admin', password: PASSWORD, isActive: true, roles: [roleId] });
  const login = await request().post('/admin/login').send({ email, password: PASSWORD });
  return { token: (login.body.data?.token ?? login.body.data?.accessToken) as string, id: created.id as number };
};

beforeAll(async () => {
  await setupStrapi();
  const roles = getStrapi().service('admin::role');
  const sup = await adminLogin('nokaru.accounts.super@example.test', (await roles.getSuperAdmin()).id);
  superToken = sup.token;
  superId = sup.id;
  editorToken = (await adminLogin('nokaru.accounts.editor@example.test', (await roles.findOne({ code: 'strapi-editor' })).id)).token;
});
afterAll(async () => {
  await teardownStrapi();
});

const admin = (token = superToken) => ({ Authorization: `Bearer ${token}` });
const lookup = (email: unknown, token = superToken) => request().post('/nokaru-admin/accounts/lookup').set(admin(token)).send({ email });
const act = (documentId: string, action: string, token = superToken) => request().post(`/nokaru-admin/accounts/${documentId}/${action}`).set(admin(token));
const auditFor = (documentId: string) => getStrapi().db.query(AUDIT).findMany({ where: { targetDocumentId: documentId }, orderBy: { id: 'asc' } });

describe('access', () => {
  it('no admin token → 401; an Editor → 403 on every route', async () => {
    const user = await createUser({ role: 'Member' });
    expect((await request().post('/nokaru-admin/accounts/lookup').send({ email: user.email })).status).toBe(401);
    expect((await lookup(user.email, editorToken)).status).toBe(403);
    expect((await request().get(`/nokaru-admin/accounts/${user.documentId}/connected-apps`).set(admin(editorToken))).status).toBe(403);
    for (const a of ['sign-out', 'disconnect-apps', 'resend-verification', 'unlock']) expect((await act(user.documentId, a, editorToken)).status).toBe(403);
  });
});

describe('lookup', () => {
  it('by exact address (case and spaces ignored): the state and counts, nothing else', async () => {
    const user = await createUser({ role: 'Member' });
    const res = await lookup(`  ${user.email.toUpperCase()} `);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(
      ['banned', 'connectedApps', 'createdAt', 'documentId', 'emailVerified', 'lastSignInAt', 'lockedUntil', 'roles', 'sessions', 'twoFactorEnabled'].sort()
    );
    expect(res.body.data).toMatchObject({ documentId: user.documentId, roles: ['Member'], emailVerified: true, banned: false, twoFactorEnabled: false, connectedApps: 0 });
    expect(res.body.data.sessions).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toMatch(/token|ipAddress|userAgent|weight|calories/i);
  });

  it('is not a search: a prefix or another address finds nothing (404)', async () => {
    const user = await createUser({ role: 'Member' });
    expect((await lookup(user.email.slice(0, 8))).status).toBe(400);
    expect((await lookup(`${user.email.split('@')[0]}@other.test`)).status).toBe(404);
    expect((await lookup('*@example.test')).status).toBe(404);
    expect((await lookup(42)).status).toBe(400);
    // A substring or a pattern never matches: only the whole address does (QA: $containsi passed before these)
    const [local, domain] = user.email.split('@');
    for (const near of [
      user.email.slice(1), // a suffix that keeps the @
      `${local}@${domain.slice(0, -1)}`, // a prefix that keeps the @
      `${local.slice(0, 4)}%@${domain}`, // SQL wildcards
      `_${local.slice(1)}@${domain}`,
      `%@${domain}`,
      `${local}@%`,
    ]) {
      expect([near, (await lookup(near)).status]).toEqual([near, 404]);
    }
    expect((await lookup(user.email)).status).toBe(200);
  });

  it('is audited by the account’s documentId, never the address; a miss is audited too; nothing is logged with the address', async () => {
    const user = await createUser({ role: 'Member' });
    const log = getStrapi().log;
    const spies = (['info', 'warn', 'error', 'debug', 'http'] as const).filter((l) => typeof log[l] === 'function').map((l) => jest.spyOn(log, l));
    try {
      await lookup(user.email);
      await lookup('nobody-here@example.test');
      for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toMatch(/@example\.test/);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const [row] = await auditFor(user.documentId);
    expect(row).toMatchObject({ adminId: superId, action: 'account.lookup', result: 'ok' });
    expect(JSON.stringify(await getStrapi().db.query(AUDIT).findMany({}))).not.toContain('@');
  });
});

describe('actions', () => {
  it('sign-out ends every session of the account, audited', async () => {
    const user = await createUser({ role: 'Member' });
    expect((await request().get('/api/me').set(as(user.token))).status).toBe(200);
    const res = await act(user.documentId, 'sign-out');
    expect(res.status).toBe(200);
    expect(res.body.data.sessions).toBe(0);
    expect((await request().get('/api/me').set(as(user.token))).status).toBe(401);
    expect((await auditFor(user.documentId)).map((r: { action: string; result: string }) => [r.action, r.result])).toEqual([['account.sign-out', 'ok']]);
  });

  it('disconnect-apps revokes the account’s connected apps (grants and tokens)', async () => {
    const user = await createUser({ role: 'Member' });
    const row = await getStrapi().db.query(USER).findOne({ where: { documentId: user.documentId } });
    await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').create({ data: { user: row.id, clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', clientHost: 'claude.ai', scope: 'nokaru.read' } });
    expect((await lookup(user.email)).body.data.connectedApps).toBe(1);
    const apps = await request().get(`/nokaru-admin/accounts/${user.documentId}/connected-apps`).set(admin());
    expect(apps.body.data).toHaveLength(1);
    expect(JSON.stringify(apps.body)).not.toMatch(/token/i);
    // The read is audited too, by documentId
    expect((await auditFor(user.documentId)).map((r: { action: string }) => r.action)).toContain('account.connected-apps');
    const res = await act(user.documentId, 'disconnect-apps');
    expect(res.status).toBe(200);
    expect(res.body.data.connectedApps).toBe(0);
  });

  it('resend-verification sends to an unverified account; a verified one is 409 already_verified', async () => {
    const email = newAddress();
    await request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email, password: TEST_PASSWORD });
    const row = await getStrapi().db.query(USER).findOne({ where: { email } });
    const before = emailCount(email);
    expect((await act(row.documentId, 'resend-verification')).status).toBe(200);
    expect((await latestEmail(email, { after: before })).links.some((l) => l.includes('/verify-email'))).toBe(true);
    const verified = await createUser({ role: 'Member' });
    const refused = await act(verified.documentId, 'resend-verification');
    expect([refused.status, refused.body.error.details.code]).toEqual([409, 'already_verified']);
    expect((await auditFor(verified.documentId)).map((r: { result: string }) => r.result)).toEqual(['already_verified']);
  });

  it('unlock clears a lockout', async () => {
    const user = await createUser({ role: 'Member' });
    await getStrapi().db.query(USER).update({ where: { documentId: user.documentId }, data: { lockedUntil: new Date(Date.now() + 15 * 60 * 1000), failedSignIns: 10 } });
    expect((await lookup(user.email)).body.data.lockedUntil).not.toBeNull();
    const res = await act(user.documentId, 'unlock');
    expect(res.status).toBe(200);
    expect(res.body.data.lockedUntil).toBeNull();
  });

  it('an unknown action is 404, an unknown account 404 (audited), and when the audit row can’t be written nothing is done', async () => {
    const user = await createUser({ role: 'Member' });
    expect((await act(user.documentId, 'delete')).status).toBe(404);
    expect((await act('nosuchaccount', 'sign-out')).status).toBe(404);
    expect((await auditFor('nosuchaccount'))[0]).toMatchObject({ action: 'account.sign-out', result: 'not_found' });
    const audit = getStrapi().plugin('nokaru-admin').service('audit');
    const original = audit.record;
    audit.record = async () => {
      throw new Error('audit down');
    };
    try {
      expect((await act(user.documentId, 'sign-out')).status).toBeGreaterThanOrEqual(500);
    } finally {
      audit.record = original;
    }
    // The sessions survived: the audit row comes first, and without it the revoke never ran
    expect((await request().get('/api/me').set(as(user.token))).status).toBe(200);
  });

  it('an action that throws after its audit row is marked failed', async () => {
    const user = await createUser({ role: 'Member' });
    const security = getStrapi().plugin('end-users').service('user-security');
    const original = security.unlock;
    security.unlock = async () => {
      throw new Error('engine down');
    };
    try {
      expect((await act(user.documentId, 'unlock')).status).toBeGreaterThanOrEqual(500);
    } finally {
      security.unlock = original;
    }
    expect((await auditFor(user.documentId)).map((r: { action: string; result: string }) => [r.action, r.result])).toEqual([['account.unlock', 'failed']]);
  });

  it('the connected-apps read answers nothing when its audit row can’t be written', async () => {
    const user = await createUser({ role: 'Member' });
    const audit = getStrapi().plugin('nokaru-admin').service('audit');
    const original = audit.record;
    audit.record = async () => {
      throw new Error('audit down');
    };
    try {
      const res = await request().get(`/nokaru-admin/accounts/${user.documentId}/connected-apps`).set(admin());
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(res.body.data ?? null).toBeNull();
    } finally {
      audit.record = original;
    }
  });

  describe('SEC-058: the row starts as started and is settled', () => {
    const svc = () => getStrapi().plugin('nokaru-admin').service('accounts');
    const audit = () => getStrapi().plugin('nokaru-admin').service('audit');
    const security = () => getStrapi().plugin('end-users').service('user-security');

    it('a done action settles its row to ok', async () => {
      const user = await createUser({ role: 'Member' });
      await svc().act(1, user.documentId, 'unlock');
      expect((await auditFor(user.documentId)).map((r: { result: string }) => r.result)).toEqual(['ok']);
    });

    it('the action throws and the settle write fails too: the row stays started, and the action’s own error surfaces', async () => {
      const user = await createUser({ role: 'Member' });
      const original = security().unlock;
      const settle = audit().settle;
      security().unlock = async () => {
        throw new Error('engine down');
      };
      audit().settle = async () => {
        throw new Error('audit down too');
      };
      try {
        await expect(svc().act(1, user.documentId, 'unlock')).rejects.toThrow('engine down');
      } finally {
        security().unlock = original;
        audit().settle = settle;
      }
      expect((await auditFor(user.documentId)).map((r: { result: string }) => r.result)).toEqual(['started']);
    });

    it('the action is done but the settle write fails: still a success, and the row honestly stays started', async () => {
      const user = await createUser({ role: 'Member' });
      const settle = audit().settle;
      audit().settle = async () => {
        throw new Error('audit down');
      };
      try {
        const out = await svc().act(1, user.documentId, 'sign-out');
        expect(out.result).toBe('ok');
      } finally {
        audit().settle = settle;
      }
      expect((await request().get('/api/me').set(as(user.token))).status).toBe(401);
      expect((await auditFor(user.documentId)).map((r: { result: string }) => r.result)).toEqual(['started']);
    });
  });
});
