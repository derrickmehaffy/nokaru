/**
 * The Stats page's indexes on end-users' tables exist on a **fresh** database after its first start.
 * The migration runs before the schema sync, finds no tables there and is marked done, so the
 * plugin's bootstrap creates them (security Info on #151). Nothing here runs the migration by hand.
 */
import { STATS_INDEXES, ensureStatsIndexes } from '../../src/plugins/nokaru-admin/server/lib/stats-indexes';
import { getStrapi, setupStrapi, teardownStrapi } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi(); // a fresh database (keepDatabase: false)
});
afterAll(async () => {
  await teardownStrapi();
});

const indexNames = async (): Promise<string[]> => {
  const knex = getStrapi().db.connection;
  return getStrapi().db.dialect.client === 'sqlite'
    ? ((await knex.raw("select name from sqlite_master where type = 'index'")) as Array<{ name: string }>).map((r) => r.name)
    : ((await knex.raw('select indexname as name from pg_indexes')) as { rows: Array<{ name: string }> }).rows.map((r) => r.name);
};

it('a fresh database has both indexes after boot, from the bootstrap', async () => {
  expect(await indexNames()).toEqual(expect.arrayContaining(STATS_INDEXES.map((i) => i.name)));
});

it('running it again changes nothing (IF NOT EXISTS)', async () => {
  const before = (await indexNames()).sort();
  await ensureStatsIndexes(getStrapi());
  expect((await indexNames()).sort()).toEqual(before);
});
