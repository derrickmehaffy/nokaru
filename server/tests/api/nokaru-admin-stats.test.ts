/** The Nokaru admin plugin, N3: anonymous, bounded stats and the 5xx counter. */
import { errorCounts, resetErrorCounts } from '../../src/plugins/nokaru-admin/server/lib/error-counter';
import { getStrapi, pgSchema, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser } from '../helpers/users';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const migration = require('../../database/migrations/2026.11.30T12.00.00.admin-stats-indexes.js');

const PASSWORD = 'Nokaru-admin-Passw0rd!';
const USER = 'plugin::end-users.user';
let superToken: string;
let editorToken: string;

const adminLogin = async (email: string, roleId: number) => {
  await getStrapi().service('admin::user').create({ email, firstname: 'Test', lastname: 'Admin', password: PASSWORD, isActive: true, roles: [roleId] });
  const login = await request().post('/admin/login').send({ email, password: PASSWORD });
  return (login.body.data?.token ?? login.body.data?.accessToken) as string;
};

beforeAll(async () => {
  await setupStrapi();
  const roles = getStrapi().service('admin::role');
  superToken = await adminLogin('nokaru.stats.super@example.test', (await roles.getSuperAdmin()).id);
  editorToken = await adminLogin('nokaru.stats.editor@example.test', (await roles.findOne({ code: 'strapi-editor' })).id);
});
afterAll(async () => {
  await teardownStrapi();
});
beforeEach(() => getStrapi().plugin('nokaru-admin').service('stats').clearCache());

const stats = (query = '', token = superToken) => request().get(`/nokaru-admin/stats${query}`).set({ Authorization: `Bearer ${token}` });
const today = () => new Date().toISOString().slice(0, 10);
const ownerId = async (documentId: string) => (await getStrapi().db.query(USER).findOne({ where: { documentId }, select: ['id'] })).id as number;

describe('access and input', () => {
  it('no admin token → 401; an admin without stats.read (Editor) → 403', async () => {
    expect((await request().get('/nokaru-admin/stats')).status).toBe(401);
    expect((await stats('', editorToken)).status).toBe(403);
    expect((await stats()).status).toBe(200);
  });

  it('range is an enum: anything else is 400, never passed to SQL', async () => {
    for (const bad of ['?range=1y', "?range=12w'%20OR%201=1--", '?range=12w&range=4w', '?range=']) {
      expect([bad, (await stats(bad)).status]).toEqual([bad, 400]);
    }
  });
});

describe('the answer', () => {
  it('fixed windows: one point per week of the range, 30 days, oldest first', async () => {
    for (const [range, weeks] of [['4w', 4], ['12w', 12], ['26w', 26]] as const) {
      const { data } = (await stats(`?range=${range}`)).body;
      expect(data.range).toBe(range);
      expect(data.signupsPerWeek).toHaveLength(weeks);
      for (const series of [data.mealsPerDay, data.weighInsPerDay, data.failedEstimatesPerDay, data.estimatorPerDay]) {
        expect(series).toHaveLength(30);
        const dates = series.map((d: { date: string }) => d.date);
        expect([...dates].sort()).toEqual(dates);
        expect(dates[29]).toBe(today());
      }
    }
  });

  it('counts, and nothing per user: no id, email or name anywhere in the answer', async () => {
    const user = await createUser({ role: 'Member' });
    const owner = await ownerId(user.documentId);
    const base = (await stats()).body.data;
    getStrapi().plugin('nokaru-admin').service('stats').clearCache();
    const q = (uid: string) => getStrapi().db.query(uid);
    await q('api::meal-entry.meal-entry').create({ data: { owner, clientId: crypto.randomUUID(), localDate: today(), eatenAt: new Date(), slot: 'lunch', description: 'Soup', items: [], calories: 300, proteinG: 10, source: 'manual', estimateStatus: 'done' } });
    await q('api::meal-entry.meal-entry').create({ data: { owner, clientId: crypto.randomUUID(), localDate: today(), eatenAt: new Date(), slot: 'dinner', description: 'Pasta', items: [], calories: 0, proteinG: 0, source: 'ai', estimateStatus: 'failed' } });
    // A tombstoned row is not counted
    await q('api::meal-entry.meal-entry').create({ data: { owner, clientId: crypto.randomUUID(), localDate: today(), eatenAt: new Date(), slot: 'snack', description: 'Gone', items: [], calories: 100, proteinG: 1, source: 'manual', deletedAt: new Date() } });
    await q('api::weight-entry.weight-entry').create({ data: { owner, clientId: crypto.randomUUID(), localDate: today(), measuredAt: new Date(), weightKg: 80, source: 'manual' } });
    await q('api::ai-usage.ai-usage').create({ data: { owner, clientId: crypto.randomUUID(), month: today().slice(0, 7), localDate: today(), inputTokens: 100, outputTokens: 50, costUsd: 0.0123, model: 'test' } });

    const res = await stats();
    const data = res.body.data;
    type Point = { count: number; calls: number };
    const last = (series: Point[]): Point => series[series.length - 1];
    expect(last(data.mealsPerDay).count).toBe(last(base.mealsPerDay).count + 2);
    expect(last(data.failedEstimatesPerDay).count).toBe(last(base.failedEstimatesPerDay).count + 1);
    expect(last(data.weighInsPerDay).count).toBe(last(base.weighInsPerDay).count + 1);
    expect(last(data.estimatorPerDay).calls).toBe(last(base.estimatorPerDay).calls + 1);
    expect(data.users.total).toBeGreaterThan(0);
    expect(data.users.byRole.Member).toBeGreaterThan(0);
    expect(data.weeklyActiveUsers).toBeGreaterThan(0);
    expect(data.signupsPerWeek[data.signupsPerWeek.length - 1].count).toBeGreaterThan(0);

    const text = JSON.stringify(res.body);
    expect(text).not.toContain(user.email);
    expect(text).not.toContain(user.documentId);
    expect(text).not.toMatch(/"(id|documentId|email|owner|name|userId)"\s*:/);
  });

  it('is cached for 5 minutes: a second read is the same answer', async () => {
    const first = (await stats()).body.data.generatedAt;
    await createUser({ role: 'Pending' });
    expect((await stats()).body.data.generatedAt).toBe(first);
  });
});

describe('server errors since boot', () => {
  it('counts a 5xx by status and route pattern only: no query, id or body', async () => {
    resetErrorCounts();
    const service = getStrapi().plugin('nokaru-admin').service('stats');
    const original = service.get;
    service.get = async () => {
      throw new Error('boom');
    };
    try {
      expect((await stats('?range=12w&token=secret-value')).status).toBe(500);
    } finally {
      service.get = original;
    }
    // A 4xx is not counted
    await stats('?range=bad');
    const counts = errorCounts();
    expect(counts.total).toBe(1);
    expect(counts.byRoute).toEqual([{ status: 500, method: 'GET', route: '/nokaru-admin/stats', count: 1 }]);
    expect(JSON.stringify(counts)).not.toContain('secret-value');
    const answer = (await stats()).body.data.errors5xx;
    expect(answer.total).toBe(1);
  });
});

describe('the index migration', () => {
  it('adds the sign-up and session date indexes, and can run again', async () => {
    const knex = getStrapi().db.connection;
    await migration.up(knex, getStrapi().db);
    await migration.up(knex, getStrapi().db);
    const names =
      getStrapi().db.dialect.client === 'sqlite'
        ? ((await knex.raw("select name from sqlite_master where type = 'index'")) as Array<{ name: string }>).map((r) => r.name)
        : ((await knex.raw('select indexname as name from pg_indexes where schemaname = ?', [pgSchema()])) as { rows: Array<{ name: string }> }).rows.map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['eu_users_created_at_idx', 'eu_sessions_updated_at_idx']));
  });
});
