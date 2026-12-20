/** GET /api/notices and GET /api/app-config (docs/contracts/notices.md). */
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const NOTICE = 'api::notice.notice';
const HOUR = 60 * 60 * 1000;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

let member: { token: string };
let pending: { token: string };

beforeAll(async () => {
  await setupStrapi();
  member = await createUser({ role: 'Member' });
  pending = await createUser({ role: 'Pending' });
});
afterAll(async () => {
  await teardownStrapi();
});
beforeEach(async () => {
  await getStrapi().db.query(NOTICE).deleteMany({});
});

const notice = (data: Record<string, unknown>) =>
  getStrapi()
    .documents(NOTICE as never)
    .create({ data: { title: 'Planned maintenance', body: 'Sync pauses for 10 minutes.', kind: 'maintenance', important: false, startsAt: at(-HOUR), ...data } } as never) as unknown as Promise<{ documentId: string }>;
const list = (token = member.token) => request().get('/api/notices').set(as(token));

describe('GET /api/notices', () => {
  it('active only: started, and not ended (or no end); newest startsAt first', async () => {
    const old = await notice({ title: 'Older', startsAt: at(-3 * HOUR) });
    const recent = await notice({ title: 'Newer', startsAt: at(-HOUR), endsAt: at(HOUR) });
    await notice({ title: 'Scheduled', startsAt: at(HOUR) });
    await getStrapi().db.query(NOTICE).create({ data: { title: 'Ended', body: 'x', kind: 'announcement', important: false, startsAt: at(-3 * HOUR), endsAt: at(-HOUR) } });
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.data.map((n: { id: string }) => n.id)).toEqual([recent.documentId, old.documentId]);
    expect(Date.parse(res.body.serverTime)).not.toBeNaN();
  });

  it('answers exactly the contract’s fields, as stored', async () => {
    await notice({ title: 'Update', body: 'Line one\nLine two', kind: 'compat', important: true, minVersionCode: 10000, maxVersionCode: 10299, link: 'https://github.com/derrickmehaffy/nokaru/releases' });
    const [n] = (await list()).body.data;
    expect(Object.keys(n).sort()).toEqual(['body', 'endsAt', 'id', 'important', 'kind', 'link', 'maxVersionCode', 'minVersionCode', 'startsAt', 'title']);
    expect(n).toMatchObject({ title: 'Update', body: 'Line one\nLine two', kind: 'compat', important: true, minVersionCode: 10000, maxVersionCode: 10299, endsAt: null, link: 'https://github.com/derrickmehaffy/nokaru/releases' });
  });

  it('Pending reads them too, with the same answer; signed out → 403', async () => {
    await notice({});
    const a = await list(member.token);
    const b = await list(pending.token);
    expect(b.status).toBe(200);
    expect(b.body.data).toEqual(a.body.data);
    expect((await request().get('/api/notices')).status).toBe(403);
  });

  it('private, max-age=300 with an ETag; If-None-Match → 304; no Set-Cookie', async () => {
    await notice({});
    const first = await list();
    expect(first.headers['cache-control']).toBe('private, max-age=300');
    expect(first.headers['set-cookie']).toBeUndefined();
    const again = await request().get('/api/notices').set(as(member.token)).set('If-None-Match', first.headers.etag);
    expect(again.status).toBe(304);
    await notice({ title: 'Another' });
    expect((await request().get('/api/notices').set(as(member.token)).set('If-None-Match', first.headers.etag)).status).toBe(200);
  });

  it('there are no write routes', async () => {
    expect([403, 404, 405]).toContain((await request().post('/api/notices').set(as(member.token)).send({ data: { title: 'x' } })).status);
    expect([403, 404, 405]).toContain((await request().get('/api/notices/abc').set(as(member.token))).status);
  });
});

describe('the write rules (the same as the app’s zod)', () => {
  const refused = async (data: Record<string, unknown>) => expect(notice(data)).rejects.toThrow(/Notice:|must|ValidationError/);
  it('title, body, kind, link, the window and the version codes', async () => {
    await refused({ title: 'x'.repeat(81) });
    await refused({ title: '   ' });
    await refused({ body: 'x'.repeat(1001) });
    await refused({ kind: 'promo' });
    await refused({ link: 'http://example.com' });
    await refused({ link: `https://example.com/${'x'.repeat(500)}` });
    await refused({ link: 'javascript:alert(1)' });
    await refused({ startsAt: at(HOUR), endsAt: at(-HOUR) });
    await refused({ minVersionCode: 10300, maxVersionCode: 10200 });
    await expect(notice({ link: 'https://nokaru.app/status', minVersionCode: 10200, maxVersionCode: 10300 })).resolves.toBeTruthy();
  });

  it('at most 20 notices that haven’t ended; ended ones don’t count', async () => {
    for (let i = 0; i < 20; i++) await notice({ title: `N${i}` });
    await getStrapi().db.query(NOTICE).create({ data: { title: 'Ended', body: 'x', kind: 'announcement', important: false, startsAt: at(-3 * HOUR), endsAt: at(-HOUR) } });
    await refused({ title: 'The 21st' });
    expect((await list()).body.data).toHaveLength(20);
  });

  it('an update is checked against the stored notice', async () => {
    const n = await notice({ startsAt: at(-HOUR) });
    await expect(getStrapi().documents(NOTICE as never).update({ documentId: n.documentId, data: { endsAt: at(-2 * HOUR) } } as never)).rejects.toThrow(/endsAt/);
  });
});

describe('GET /api/app-config', () => {
  it('anyone, signed in or not: { minVersionCode, connectorUrl }, public for 5 minutes, no Set-Cookie', async () => {
    const anon = await request().get('/api/app-config');
    expect(anon.status).toBe(200);
    // No public URL in tests: the connector address is null
    expect(anon.body).toEqual({ minVersionCode: null, myFoods: true, activities: true, gymHrPatch: true, userRecipes: true, recipeImportPhoto: true, recipeImportUrl: true, gymPlates: true, receiptPhoto: true, gpsDistance: true, sessionEffort: true, sleepNights: true, bodyMeasurements: true, gymRepeats: true, easedSets: true, targetsVersion: true, liveCommands: true, amountQuestions: true, stepRampCap: true, eatingDisorderSafe: true, mcpRecipesArea: true, mcpWater: true, mcpRecipes: true, pushupRung: true, liftLibrary: true, voiceControl: true, liveVariant: true, pastSetChanges: true, setsPrecondition: true, trainingPlans: true, claudeFoodChanges: true, preferences: true, liveLiftUnit: true, maintenanceGoal: true, recipeEquipment: true, liftImport: true, dayTags: true, dataExport: true, setupNotes: true, planWeekReps: true, foodProfile: true, supersets: true, packagePhoto: true, setEffort: true, connectorUrl: null });
    expect(anon.headers['cache-control']).toBe('public, max-age=300');
    expect(anon.headers['set-cookie']).toBeUndefined();
    await getStrapi().documents('api::app-config.app-config' as never).create({ data: { minVersionCode: 10200 } } as never);
    for (const token of [member.token, pending.token]) {
      const res = await request().get('/api/app-config').set(as(token));
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ minVersionCode: 10200, myFoods: true, activities: true, gymHrPatch: true, userRecipes: true, recipeImportPhoto: true, recipeImportUrl: true, gymPlates: true, receiptPhoto: true, gpsDistance: true, sessionEffort: true, sleepNights: true, bodyMeasurements: true, gymRepeats: true, easedSets: true, targetsVersion: true, liveCommands: true, amountQuestions: true, stepRampCap: true, eatingDisorderSafe: true, mcpRecipesArea: true, mcpWater: true, mcpRecipes: true, pushupRung: true, liftLibrary: true, voiceControl: true, liveVariant: true, pastSetChanges: true, setsPrecondition: true, trainingPlans: true, claudeFoodChanges: true, preferences: true, liveLiftUnit: true, maintenanceGoal: true, recipeEquipment: true, liftImport: true, dayTags: true, dataExport: true, setupNotes: true, planWeekReps: true, foodProfile: true, supersets: true, packagePhoto: true, setEffort: true, connectorUrl: null });
      expect(res.headers['cache-control']).toBe('public, max-age=300');
    }
  });

  describe('connectorUrl: the Claude connector\u2019s address, or null while it\u2019s off', () => {
    const KEY = 'plugin::end-users-mcp.publicUrl';
    const env = process.env.NODE_ENV;
    let saved: unknown;
    beforeEach(() => {
      saved = getStrapi().config.get(KEY);
    });
    afterEach(() => {
      getStrapi().config.set(KEY, saved);
      process.env.NODE_ENV = env;
    });

    it('with an https public URL: that origin + /api/fitness/mcp, the same as the connector\u2019s own resource', async () => {
      getStrapi().config.set(KEY, 'https://api.nokaru.app/');
      process.env.NODE_ENV = 'production';
      const res = await request().get('/api/app-config');
      expect(res.body.connectorUrl).toBe('https://api.nokaru.app/api/fitness/mcp');
      expect(res.headers['cache-control']).toBe('public, max-age=300');
      expect(res.headers['set-cookie']).toBeUndefined();
      const prm = await request().get('/.well-known/oauth-protected-resource/api/fitness/mcp').set('Host', 'api.nokaru.app');
      expect(prm.body.resource).toBe(res.body.connectorUrl);
    });

    it('never from the request: another Host gets the same answer (it\u2019s cached publicly)', async () => {
      getStrapi().config.set(KEY, 'https://api.nokaru.app');
      const res = await request().get('/api/app-config').set('Host', 'evil.example.test').set('X-Forwarded-Host', 'evil.example.test');
      expect(res.body.connectorUrl).toBe('https://api.nokaru.app/api/fitness/mcp');
    });

    it('off in production (no https public URL, the 503 state): null, while the rest of the answer stands', async () => {
      process.env.NODE_ENV = 'production';
      for (const url of ['', 'http://api.nokaru.app']) {
        getStrapi().config.set(KEY, url);
        const res = await request().get('/api/app-config');
        expect(res.status).toBe(200);
        expect(res.body.connectorUrl).toBeNull();
        expect(typeof res.body.minVersionCode === 'number' || res.body.minVersionCode === null).toBe(true);
      }
    });
  });
});
