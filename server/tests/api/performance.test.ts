import { PER_USER_UIDS } from '../../src/lib/per-user';
import { TYPES, uuid } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

let A: { token: string; documentId: string };

const weights = TYPES.find((t) => t.name === 'weight-entry')!;
const meals = TYPES.find((t) => t.name === 'meal-entry')!;
const dayOffs = TYPES.find((t) => t.name === 'day-off')!;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
});

afterAll(async () => {
  await teardownStrapi();
});

/** Index names on a table, on SQLite or Postgres. */
const indexesOf = async (table: string): Promise<string[]> => {
  const db = getStrapi().db;
  const knex = db.connection;
  if (db.dialect.client === 'sqlite') {
    const rows = await knex.raw(`select name from sqlite_master where type = 'index' and tbl_name = ?`, [table]);
    return (rows as Array<{ name: string }>).map((r) => r.name);
  }
  const rows = await knex.raw(`select indexname as name from pg_indexes where tablename = ? and schemaname = current_schema()`, [table]);
  return (rows.rows as Array<{ name: string }>).map((r) => r.name);
};

describe('schema', () => {
  it.each([
    ['meal_entries', true],
    ['weight_entries', true],
    ['saved_meals', false],
    ['day_offs', true],
    ['workout_sessions', true],
    ['gyms', false],
  ])('%s has the sync-cursor index, the clientId unique index and (by day) the localDate index', async (table, byDay) => {
    const names = await indexesOf(table);
    expect(names).toContain(`${table}_sync_cursor_idx`);
    expect(names).toContain(`${table}_client_id_uq`);
    if (byDay) expect(names).toContain(`${table}_local_date_idx`);
  });

  it.each(['meal_entries', 'weight_entries', 'saved_meals', 'day_offs', 'workout_sessions', 'gyms'])('%s owner link table is indexed by user', async (table) => {
    expect(await indexesOf(`${table}_owner_lnk`)).toContain(`${table}_owner_lnk_ifk`);
  });

  it('meal_photos has the sync-cursor index, the unique meal_entry index and an owner link index', async () => {
    const names = await indexesOf('meal_photos');
    expect(names).toContain('meal_photos_sync_cursor_idx');
    expect(names.some((n) => /meal_entry/.test(n))).toBe(true);
    expect(await indexesOf('meal_photos_owner_lnk')).toContain('meal_photos_owner_lnk_ifk');
  });

  it.each([...PER_USER_UIDS])('%s has Draft & Publish off', (uid) => {
    expect((getStrapi().contentType(uid as never) as unknown as { options?: { draftAndPublish?: boolean } }).options?.draftAndPublish).toBe(false);
  });

  it('one live row per owner: a second weight with the same externalId, or day-off on the same localDate, is 409', async () => {
    // Was "no uniqueness (the app merges clashes)"; the server enforces it now (live-key-unique.ts)
    const externalId = `hc-${uuid()}`;
    const w = await request().post(weights.path).set(as(A.token)).send({ data: { ...weights.input(), externalId } });
    expect(w.status).toBe(201);
    expect((await request().post(weights.path).set(as(A.token)).send({ data: { ...weights.input(), externalId } })).status).toBe(409);
    const d = await request().post(dayOffs.path).set(as(A.token)).send({ data: { ...dayOffs.input(), localDate: '2026-11-20' } });
    expect(d.status).toBe(201);
    expect((await request().post(dayOffs.path).set(as(A.token)).send({ data: { ...dayOffs.input(), localDate: '2026-11-20' } })).status).toBe(409);
  });
});

describe('keyset pull', () => {
  const page = (cursor: { updatedAt: string; documentId: string } | null, limit: number) => {
    const parts = ['sort[0]=updatedAt:asc', 'sort[1]=documentId:asc', 'pagination[start]=0', `pagination[limit]=${limit}`, 'pagination[withCount]=false'];
    if (cursor) {
      const t = encodeURIComponent(cursor.updatedAt);
      parts.push(
        `filters[$or][0][updatedAt][$gt]=${t}`,
        `filters[$or][1][$and][0][updatedAt][$eq]=${t}`,
        `filters[$or][1][$and][1][documentId][$gt]=${encodeURIComponent(cursor.documentId)}`
      );
    }
    return `${weights.path}?${parts.join('&')}`;
  };

  it('250 rows come back as 200 + 50, with no total count', async () => {
    const user = await createUser({ role: 'Member' });
    const owner = await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: user.documentId }, select: ['id'] });
    for (let i = 0; i < 250; i += 1) {
      await getStrapi()
        .documents('api::weight-entry.weight-entry' as never)
        .create({ data: { ...weights.input(), owner: owner.id } } as never);
    }
    const first = await request().get(page(null, 200)).set(as(user.token));
    expect(first.status).toBe(200);
    expect(first.body.data).toHaveLength(200);
    expect(first.body.meta.pagination.total).toBeUndefined();

    const last = first.body.data[199];
    const second = await request().get(page({ updatedAt: last.updatedAt, documentId: last.documentId }, 200)).set(as(user.token));
    expect(second.body.data).toHaveLength(50);
    const ids = new Set([...first.body.data, ...second.body.data].map((r: { documentId: string }) => r.documentId));
    expect(ids.size).toBe(250);
  });

  it('a limit above 200 is capped at 200', async () => {
    const res = await request().get(page(null, 500)).set(as(A.token));
    expect(res.status).toBe(200);
    expect(res.body.meta.pagination.limit).toBe(200);
  });

  it("the clientId lookup returns the caller's tombstoned row", async () => {
    const created = await request().post(weights.path).set(as(A.token)).send({ data: weights.input() });
    await request()
      .put(`${weights.path}/${created.body.data.documentId}`)
      .set(as(A.token))
      .send({ data: { deletedAt: new Date().toISOString() } });
    const found = await request()
      .get(weights.path)
      .set(as(A.token))
      .query({ filters: { clientId: { $eq: created.body.data.clientId } } });
    expect(found.body.data).toHaveLength(1);
    expect(found.body.data[0].deletedAt).not.toBeNull();
  });
});

describe('meal entry edited by hand', () => {
  const item = (calories: number, proteinG: number) => ({ name: 'Egg', portion: '1', calories, proteinG });

  it('PUT keeps the calories, protein and items the user sends', async () => {
    const created = await request().post(meals.path).set(as(A.token)).send({ data: meals.input() });
    const res = await request()
      .put(`${meals.path}/${created.body.data.documentId}`)
      .set(as(A.token))
      .send({ data: { items: [item(70, 6)], calories: 500, proteinG: 40 } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ calories: 500, proteinG: 40, estimateStatus: created.body.data.estimateStatus });
    expect(res.body.data.items).toHaveLength(1);
  });

  it('PUT with items and no totals recomputes the totals from the items', async () => {
    const created = await request().post(meals.path).set(as(A.token)).send({ data: meals.input() });
    const res = await request()
      .put(`${meals.path}/${created.body.data.documentId}`)
      .set(as(A.token))
      .send({ data: { items: [item(70, 6.25), item(90, 0.5)] } });
    expect(res.body.data).toMatchObject({ calories: 160, proteinG: 6.8 });
  });

  it('PUT items are held to the same caps as create', async () => {
    const created = await request().post(meals.path).set(as(A.token)).send({ data: meals.input() });
    const res = await request()
      .put(`${meals.path}/${created.body.data.documentId}`)
      .set(as(A.token))
      .send({ data: { items: Array.from({ length: 51 }, () => item(1, 1)) } });
    expect(res.status).toBe(400);
  });
});

describe('responses', () => {
  it('a large JSON response is compressed when the client accepts it', async () => {
    const res = await request().get('/api/recipes').set(as(A.token)).set('Accept-Encoding', 'gzip, br').query({ pagination: { pageSize: 100 } });
    expect(res.status).toBe(200);
    expect(['gzip', 'br']).toContain(res.headers['content-encoding']);
  });

  it('a refused or missing recipe is never publicly cacheable', async () => {
    expect((await request().get('/api/recipes/does-not-exist').set(as(A.token))).headers['cache-control']).toBe('private, no-store');
    expect((await request().get('/api/recipes/does-not-exist')).headers['cache-control']).toBe('private, no-store');
  });

  it('a small response is sent uncompressed', async () => {
    const res = await request().get('/api/health').set('Accept-Encoding', 'gzip');
    expect(res.headers['content-encoding']).toBeUndefined();
  });

  it('recipes select only the fields the app uses and can be cached', async () => {
    const res = await request().get('/api/recipes').query({ pagination: { pageSize: 1 } });
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(Object.keys(res.body.data[0]).sort()).toEqual(
      ['caloriesPerServing', 'documentId', 'id', 'ingredients', 'prepMinutes', 'proteinPerServing', 'servings', 'steps', 'summary', 'tags', 'title', 'updatedAt'].sort()
    );
  });
});
