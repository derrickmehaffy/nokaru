/** The Nokaru admin plugin, N1: sign-up approval, its guards and its audit log. */
import routes from '../../src/plugins/nokaru-admin/server/routes';
import { ACTIONS } from '../../src/plugins/nokaru-admin/server/actions';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser, newAddress, TEST_PASSWORD } from '../helpers/users';

const PASSWORD = 'Nokaru-admin-Passw0rd!';
const AUDIT = 'plugin::nokaru-admin.audit-entry';
const USER = 'plugin::end-users.user';
let superToken: string;
let editorToken: string;
let superId: number;

const adminLogin = async (email: string, roleId: number) => {
  const created = await getStrapi().service('admin::user').create({ email, firstname: 'Test', lastname: 'Admin', password: PASSWORD, isActive: true, roles: [roleId] });
  const login = await request().post('/admin/login').send({ email, password: PASSWORD });
  const token = login.body.data?.token ?? login.body.data?.accessToken;
  if (!token) throw new Error(`admin login failed: ${login.status}`);
  return { token: token as string, id: created.id as number };
};

beforeAll(async () => {
  await setupStrapi();
  const roles = getStrapi().service('admin::role');
  const sup = await adminLogin('nokaru.super@example.test', (await roles.getSuperAdmin()).id);
  superToken = sup.token;
  superId = sup.id;
  const editor = await roles.findOne({ code: 'strapi-editor' });
  editorToken = (await adminLogin('nokaru.editor@example.test', editor.id)).token;
});
afterAll(async () => {
  await teardownStrapi();
});

const asAdmin = (token: string) => ({ Authorization: `Bearer ${token}` });
const api = (method: 'get' | 'post', path: string, token = superToken) => request()[method](`/nokaru-admin${path}`).set(asAdmin(token));
const rolesOf = async (documentId: string) =>
  ((await getStrapi().db.query(USER).findOne({ where: { documentId }, populate: { roles: { select: ['name'] } } }))?.roles ?? []).map((r: { name: string }) => r.name);
const auditFor = (documentId: string) => getStrapi().db.query(AUDIT).findMany({ where: { targetDocumentId: documentId }, orderBy: { id: 'asc' } });

/** A Pending account that never verified its address. */
const unverified = async () => {
  const email = newAddress();
  await request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email, password: TEST_PASSWORD });
  const row = await getStrapi().db.query(USER).findOne({ where: { email } });
  return { documentId: row.documentId as string, email };
};

describe('the route table', () => {
  it('every route needs a signed-in admin and one of the plugin’s actions', () => {
    const actions = Object.values(ACTIONS) as string[];
    for (const route of routes.admin.routes) {
      const policies = route.config.policies as Array<string | { name: string; config: { actions: string[] } }>;
      expect(policies).toContain('admin::isAuthenticatedAdmin');
      const perm = policies.find((p) => typeof p === 'object' && p.name === 'admin::hasPermissions') as { config: { actions: string[] } };
      expect(perm.config.actions).toHaveLength(1);
      expect(actions).toContain(perm.config.actions[0]);
    }
  });

  it('the live router has exactly these routes, and none for the audit log', () => {
    const live = (getStrapi().server as unknown as { listRoutes(): Array<{ path: string; methods: string[] }> })
      .listRoutes()
      .filter((l) => l.path.startsWith('/nokaru-admin'))
      .flatMap((l) => l.methods.filter((m) => m !== 'HEAD').map((m) => `${m} ${l.path}`))
      .sort();
    expect(live).toEqual(routes.admin.routes.map((r) => `${r.method} /nokaru-admin${r.path}`).sort());
    expect(live.some((r) => /audit/i.test(r))).toBe(false);
  });

  it('the audit type is hidden in the Content Manager and the Content-Type Builder', () => {
    const ct = getStrapi().contentType(AUDIT as never) as unknown as { pluginOptions: Record<string, { visible: boolean }> };
    expect(ct.pluginOptions['content-manager'].visible).toBe(false);
    expect(ct.pluginOptions['content-type-builder'].visible).toBe(false);
  });
});

describe('access', () => {
  it('no admin token → 401; an admin without the action (Editor) → 403; an end-user token → 401', async () => {
    expect((await request().get('/nokaru-admin/signups')).status).toBe(401);
    expect((await api('get', '/signups', editorToken)).status).toBe(403);
    expect((await api('post', '/signups/abc/approve', editorToken)).status).toBe(403);
    expect((await api('post', '/signups/abc/reject', editorToken)).status).toBe(403);
    const member = await createUser({ role: 'Member' });
    expect((await request().get('/nokaru-admin/signups').set(asAdmin(member.token))).status).toBe(401);
  });
});

describe('the sign-ups list', () => {
  it('Pending accounts only, newest first, with the listed fields and nothing else', async () => {
    const a = await createUser({ role: 'Pending' });
    const b = await createUser({ role: 'Pending' });
    const m = await createUser({ role: 'Member' });
    const res = await api('get', '/signups');
    expect(res.status).toBe(200);
    const ids = res.body.data.map((s: { documentId: string }) => s.documentId);
    expect(ids.indexOf(b.documentId)).toBeLessThan(ids.indexOf(a.documentId));
    expect(ids).not.toContain(m.documentId);
    for (const row of res.body.data) expect(Object.keys(row).sort()).toEqual(['createdAt', 'documentId', 'email', 'emailVerified', 'name']);
    expect(res.body).toMatchObject({ page: 1, pageSize: 50 });
    expect((await api('get', '/signups?page=0')).status).toBe(400);
  });
});

describe('approve', () => {
  it('a verified Pending account becomes exactly Member; audited with the admin id, no email or name', async () => {
    const user = await createUser({ role: 'Pending' });
    const res = await api('post', `/signups/${user.documentId}/approve`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ documentId: user.documentId, roles: ['Member'] });
    expect(await rolesOf(user.documentId)).toEqual(['Member']);
    const [row] = await auditFor(user.documentId);
    expect(row).toMatchObject({ adminId: superId, action: 'signup.approve', result: 'ok' });
    expect(JSON.stringify(row)).not.toContain(user.email);
  });

  it('refuses an unverified account (409 not_verified), a Member (409 not_pending) and an unknown id (404); each audited', async () => {
    const u = await unverified();
    const r1 = await api('post', `/signups/${u.documentId}/approve`);
    expect([r1.status, r1.body.error.details.code]).toEqual([409, 'not_verified']);
    expect(await rolesOf(u.documentId)).toEqual(['Pending']);
    const m = await createUser({ role: 'Member' });
    const r2 = await api('post', `/signups/${m.documentId}/approve`);
    expect([r2.status, r2.body.error.details.code]).toEqual([409, 'not_pending']);
    const r3 = await api('post', '/signups/nosuchaccount/approve');
    expect(r3.status).toBe(404);
    expect((await auditFor(u.documentId))[0].result).toBe('not_verified');
    expect((await auditFor(m.documentId))[0].result).toBe('not_pending');
  });

  it('fails closed: when the audit row can’t be written, nothing changes', async () => {
    const user = await createUser({ role: 'Pending' });
    const audit = getStrapi().plugin('nokaru-admin').service('audit');
    const original = audit.record;
    audit.record = async () => {
      throw new Error('audit down');
    };
    try {
      const res = await api('post', `/signups/${user.documentId}/approve`);
      expect(res.status).toBeGreaterThanOrEqual(500);
    } finally {
      audit.record = original;
    }
    expect(await rolesOf(user.documentId)).toEqual(['Pending']);
  });
});

describe('bulk approve', () => {
  it('re-checks each id: per-id results', async () => {
    const ok = await createUser({ role: 'Pending' });
    const u = await unverified();
    const res = await api('post', '/signups/approve').send({ documentIds: [ok.documentId, u.documentId, 'nosuchaccount'] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { documentId: ok.documentId, result: 'ok', roles: ['Member'] },
      { documentId: u.documentId, result: 'not_verified' },
      { documentId: 'nosuchaccount', result: 'not_found' },
    ]);
  });

  it('at most 50 ids, all well-formed', async () => {
    expect((await api('post', '/signups/approve').send({ documentIds: Array.from({ length: 51 }, (_, i) => `id${i}`) })).status).toBe(400);
    expect((await api('post', '/signups/approve').send({ documentIds: [] })).status).toBe(400);
    expect((await api('post', '/signups/approve').send({ documentIds: ['../x'] })).status).toBe(400);
  });
});

describe('reject', () => {
  it('deletes a Pending account with no data (204); the address can sign up again; audited', async () => {
    const u = await unverified();
    const res = await api('post', `/signups/${u.documentId}/reject`);
    expect(res.status).toBe(204);
    expect(await getStrapi().db.query(USER).findOne({ where: { documentId: u.documentId } })).toBeNull();
    expect((await auditFor(u.documentId))[0]).toMatchObject({ action: 'signup.reject', result: 'ok' });
    const again = await request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email: u.email, password: TEST_PASSWORD });
    expect(again.status).toBe(200);
  });

  it('refuses an account with any logged row, tombstoned included (409 has_data), and a Member (409 not_pending)', async () => {
    const u = await createUser({ role: 'Pending' });
    const row = await getStrapi().db.query(USER).findOne({ where: { documentId: u.documentId } });
    await getStrapi().db.query('api::weight-entry.weight-entry').create({
      data: { owner: row.id, clientId: crypto.randomUUID(), kg: 80, localDate: '2026-11-01', source: 'manual', deletedAt: new Date() },
    });
    const res = await api('post', `/signups/${u.documentId}/reject`);
    expect([res.status, res.body.error.details.code]).toEqual([409, 'has_data']);
    expect(await getStrapi().db.query(USER).findOne({ where: { documentId: u.documentId } })).not.toBeNull();
    const m = await createUser({ role: 'Member' });
    expect((await api('post', `/signups/${m.documentId}/reject`)).body.error.details.code).toBe('not_pending');
  });
});

it('the purge removes audit rows older than a year and keeps the rest', async () => {
  const old = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
  await getStrapi().db.query(AUDIT).create({ data: { adminId: 1, action: 'signup.approve', targetDocumentId: 'oldrow', result: 'ok', at: old } });
  await getStrapi().db.query(AUDIT).create({ data: { adminId: 1, action: 'signup.approve', targetDocumentId: 'newrow', result: 'ok', at: new Date() } });
  await getStrapi().plugin('nokaru-admin').service('audit').purge();
  expect(await auditFor('oldrow')).toHaveLength(0);
  expect(await auditFor('newrow')).toHaveLength(1);
});
