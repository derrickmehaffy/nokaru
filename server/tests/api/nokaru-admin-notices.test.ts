/** The Nokaru admin plugin, N5: notices and the minimum app version, audited (docs/contracts/notices.md). */
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const PASSWORD = 'Nokaru-admin-Passw0rd!';
const AUDIT = 'plugin::nokaru-admin.audit-entry';
const NOTICE = 'api::notice.notice';
const HOUR = 60 * 60 * 1000;
let superToken: string;
let editorToken: string;
let member: { token: string };

const adminLogin = async (email: string, roleId: number) => {
  await getStrapi().service('admin::user').create({ email, firstname: 'Test', lastname: 'Admin', password: PASSWORD, isActive: true, roles: [roleId] });
  const login = await request().post('/admin/login').send({ email, password: PASSWORD });
  return (login.body.data?.token ?? login.body.data?.accessToken) as string;
};

beforeAll(async () => {
  await setupStrapi();
  const roles = getStrapi().service('admin::role');
  superToken = await adminLogin('nokaru.notices.super@example.test', (await roles.getSuperAdmin()).id);
  editorToken = await adminLogin('nokaru.notices.editor@example.test', (await roles.findOne({ code: 'strapi-editor' })).id);
  member = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});
beforeEach(async () => {
  await getStrapi().db.query(NOTICE).deleteMany({});
});

const admin = (token = superToken) => ({ Authorization: `Bearer ${token}` });
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const notice = (over: Record<string, unknown> = {}) => ({ title: 'Planned maintenance', body: 'Sync pauses for 10 minutes.', kind: 'maintenance', important: false, startsAt: at(-HOUR), ...over });
const create = (data: Record<string, unknown>, token = superToken) => request().post('/nokaru-admin/notices').set(admin(token)).send({ data });
const appSees = async () => ((await request().get('/api/notices').set(as(member.token))).body.data as Array<{ id: string; title: string }>);
const auditOf = (action: string) => getStrapi().db.query(AUDIT).findMany({ where: { action }, orderBy: { id: 'asc' } });

describe('access', () => {
  it('no admin token → 401; an Editor (no notices.manage) → 403 on every route', async () => {
    expect((await request().get('/nokaru-admin/notices')).status).toBe(401);
    expect((await request().get('/nokaru-admin/notices').set(admin(editorToken))).status).toBe(403);
    expect((await create(notice(), editorToken)).status).toBe(403);
    expect((await request().put('/nokaru-admin/notices/abc').set(admin(editorToken)).send({ data: {} })).status).toBe(403);
    expect((await request().post('/nokaru-admin/notices/abc/end').set(admin(editorToken))).status).toBe(403);
    expect((await request().put('/nokaru-admin/app-config').set(admin(editorToken)).send({ data: { minVersionCode: 1 } })).status).toBe(403);
  });

  it('both types are hidden in the Content Manager: this page is the only (audited) way to write them', () => {
    for (const uid of [NOTICE, 'api::app-config.app-config']) {
      const ct = getStrapi().contentType(uid as never) as unknown as { pluginOptions: Record<string, { visible?: boolean }> };
      expect(ct.pluginOptions['content-manager'].visible).toBe(false);
    }
  });
});

describe('notices', () => {
  it('create: the app sees an active one; audited by its documentId', async () => {
    const res = await create(notice({ title: 'Hello' }));
    expect(res.status).toBe(201);
    const id = res.body.data.id as string;
    expect((await appSees()).map((n) => n.id)).toEqual([id]);
    expect((await auditOf('notice.create')).pop()).toMatchObject({ targetDocumentId: id, result: 'ok' });
  });

  it('the contract’s rules refuse a write with 400 and the rule; it is audited as invalid and nothing is written', async () => {
    for (const bad of [{ link: 'http://example.com' }, { title: 'x'.repeat(81) }, { kind: 'promo' }, { startsAt: at(HOUR), endsAt: at(-HOUR) }]) {
      const res = await create(notice(bad));
      expect([JSON.stringify(bad), res.status]).toEqual([JSON.stringify(bad), 400]);
      expect(res.body.error.message).toMatch(/Notice:/);
    }
    expect(await getStrapi().db.query(NOTICE).count()).toBe(0);
    expect((await auditOf('notice.create')).slice(-4).map((r: { result: string }) => r.result)).toEqual(['invalid', 'invalid', 'invalid', 'invalid']);
  });

  it('only the notice’s own fields are written', async () => {
    const res = await create(notice({ id: 999, documentId: 'chosen', createdAt: '2000-01-01T00:00:00.000Z' }));
    expect(res.status).toBe(201);
    expect(res.body.data.id).not.toBe('chosen');
  });

  it('update: checked against the stored notice; an unknown id is 404', async () => {
    const id = (await create(notice())).body.data.id as string;
    expect((await request().put(`/nokaru-admin/notices/${id}`).set(admin()).send({ data: { title: 'Changed' } })).status).toBe(200);
    expect((await appSees())[0].title).toBe('Changed');
    expect((await request().put(`/nokaru-admin/notices/${id}`).set(admin()).send({ data: { endsAt: at(-2 * HOUR) } })).status).toBe(400);
    expect((await request().put('/nokaru-admin/notices/nosuchnotice').set(admin()).send({ data: { title: 'x' } })).status).toBe(404);
  });

  it('end: an active notice disappears from the app; a scheduled one never shows', async () => {
    const active = (await create(notice())).body.data.id as string;
    const scheduled = (await create(notice({ startsAt: at(HOUR) }))).body.data.id as string;
    for (const id of [active, scheduled]) expect((await request().post(`/nokaru-admin/notices/${id}/end`).set(admin())).status).toBe(200);
    expect(await appSees()).toEqual([]);
    const list = (await request().get('/nokaru-admin/notices').set(admin())).body.data as Array<{ id: string; status: string }>;
    expect(list.filter((n) => [active, scheduled].includes(n.id)).map((n) => n.status)).toEqual(['ended', 'ended']);
    expect((await auditOf('notice.end')).length).toBeGreaterThanOrEqual(2);
  });

  it('the list shows each notice’s status (scheduled, active)', async () => {
    await create(notice({ title: 'Now' }));
    await create(notice({ title: 'Later', startsAt: at(2 * HOUR) }));
    const list = (await request().get('/nokaru-admin/notices').set(admin())).body.data as Array<{ title: string; status: string }>;
    expect(Object.fromEntries(list.map((n) => [n.title, n.status]))).toEqual({ Now: 'active', Later: 'scheduled' });
  });

  it('fails closed: when the audit row can’t be written, nothing is created', async () => {
    const audit = getStrapi().plugin('nokaru-admin').service('audit');
    const original = audit.record;
    audit.record = async () => {
      throw new Error('audit down');
    };
    try {
      expect((await create(notice())).status).toBeGreaterThanOrEqual(500);
    } finally {
      audit.record = original;
    }
    expect(await getStrapi().db.query(NOTICE).count()).toBe(0);
  });
});

describe('the minimum app version', () => {
  it('is set and cleared here, and GET /api/app-config answers it; bad values are 400', async () => {
    const put = (minVersionCode: unknown) => request().put('/nokaru-admin/app-config').set(admin()).send({ data: { minVersionCode } });
    expect((await put(10200)).body.data).toEqual({ minVersionCode: 10200 });
    expect((await request().get('/api/app-config')).body).toEqual({ minVersionCode: 10200, myFoods: true, activities: true, gymHrPatch: true, userRecipes: true, recipeImportPhoto: true, recipeImportUrl: true, gymPlates: true, receiptPhoto: true, gpsDistance: true, sessionEffort: true, sleepNights: true, bodyMeasurements: true, gymRepeats: true, easedSets: true, targetsVersion: true, liveCommands: true, amountQuestions: true, stepRampCap: true, eatingDisorderSafe: true, mcpRecipesArea: true, mcpWater: true, mcpRecipes: true, pushupRung: true, liftLibrary: true, voiceControl: true, liveVariant: true, pastSetChanges: true, setsPrecondition: true, trainingPlans: true, claudeFoodChanges: true, preferences: true, liveLiftUnit: true, maintenanceGoal: true, recipeEquipment: true, liftImport: true, dayTags: true, dataExport: true, setupNotes: true, planWeekReps: true, foodProfile: true, supersets: true, packagePhoto: true, setEffort: true, connectorUrl: null });
    for (const bad of [-1, 1.5, 'x', 1e12]) expect((await put(bad)).status).toBe(400);
    expect((await put(null)).body.data).toEqual({ minVersionCode: null });
    expect((await request().get('/api/app-config')).body).toEqual({ minVersionCode: null, myFoods: true, activities: true, gymHrPatch: true, userRecipes: true, recipeImportPhoto: true, recipeImportUrl: true, gymPlates: true, receiptPhoto: true, gpsDistance: true, sessionEffort: true, sleepNights: true, bodyMeasurements: true, gymRepeats: true, easedSets: true, targetsVersion: true, liveCommands: true, amountQuestions: true, stepRampCap: true, eatingDisorderSafe: true, mcpRecipesArea: true, mcpWater: true, mcpRecipes: true, pushupRung: true, liftLibrary: true, voiceControl: true, liveVariant: true, pastSetChanges: true, setsPrecondition: true, trainingPlans: true, claudeFoodChanges: true, preferences: true, liveLiftUnit: true, maintenanceGoal: true, recipeEquipment: true, liftImport: true, dayTags: true, dataExport: true, setupNotes: true, planWeekReps: true, foodProfile: true, supersets: true, packagePhoto: true, setEffort: true, connectorUrl: null });
    expect((await auditOf('app-config.update')).map((r: { result: string }) => r.result)).toEqual(['ok', 'invalid', 'invalid', 'invalid', 'invalid', 'ok']);
  });
});
