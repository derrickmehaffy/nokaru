import path from 'node:path';

import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

/**
 * database/migrations/…profile-sex-to-formula-basis.js against a database in the old shape: the
 * profile column is `sex`, the stored schema says `sex`, and the migration has not run. It runs on
 * SQLite by default, and on Postgres with DATABASE_CLIENT=postgres DATABASE_URL=….
 */
const MIGRATION = '2026.11.29T12.00.00.profile-sex-to-formula-basis.js';
const PROFILE = 'plugin::end-users.profile';

let female: { token: string };
let male: { token: string };

const profile = (formulaBasis: string) => ({
  heightCm: 165, birthDate: '1990-01-01', formulaBasis, activityLevel: 'sedentary', goalWeightKg: 60,
  startWeightKg: 70, startDate: '2026-11-28', units: 'metric', timezone: 'UTC', theme: 'dark',
});

const columns = async () => {
  const strapi = getStrapi();
  const table = strapi.db.metadata.get(PROFILE).tableName;
  // A knex schema builder accumulates statements: a fresh one per question
  const has = (column: string) => strapi.db.getSchemaConnection().hasColumn(table, column);
  return { table, sex: await has('sex'), formulaBasis: await has('formula_basis') };
};

/** Puts the database back in the shape it had before the rename (data kept, column named `sex`). */
async function toOldShape() {
  const strapi = getStrapi();
  const { table } = await columns();
  const knex = strapi.db.connection;
  await strapi.db.getSchemaConnection().alterTable(table, (t) => t.renameColumn('formula_basis', 'sex'));
  // The stored schema (what the next sync diffs against) says `sex` too
  const rows = (await knex('strapi_database_schema').select('id', 'schema')) as Array<{ id: number; schema: unknown }>;
  for (const row of rows) {
    const text = typeof row.schema === 'string' ? row.schema : JSON.stringify(row.schema);
    await knex('strapi_database_schema').where({ id: row.id }).update({ schema: text.split('"formula_basis"').join('"sex"') });
  }
  // The migration has not run yet
  await knex('strapi_migrations').where('name', 'like', '%profile-sex-to-formula-basis%').del();
}

beforeAll(async () => {
  await setupStrapi();
  female = await createUser({ role: 'Member' });
  male = await createUser({ role: 'Member' });
  expect((await request().put('/api/me/profile').set(as(female.token)).send({ data: profile('female') })).status).toBe(200);
  expect((await request().put('/api/me/profile').set(as(male.token)).send({ data: profile('male') })).status).toBe(200);
  await toOldShape();
  expect(await columns()).toMatchObject({ sex: true, formulaBasis: false });
  await teardownStrapi();
  // The new code boots on the old database: the migration runs before the schema sync
  await setupStrapi({ keepDatabase: true });
});

afterAll(async () => {
  await teardownStrapi();
});

it('renames the column in place: formula_basis exists, sex is gone', async () => {
  expect(await columns()).toMatchObject({ sex: false, formulaBasis: true });
});

it('keeps every value', async () => {
  for (const [user, basis] of [[female, 'female'], [male, 'male']] as const) {
    const me = await request().get('/api/me').set(as(user.token));
    expect(me.body.profile).toMatchObject({ formulaBasis: basis, sex: basis });
  }
});

it('is recorded, and safe to run again (a logged no-op)', async () => {
  const knex = getStrapi().db.connection;
  const done = await knex('strapi_migrations').where('name', 'like', '%profile-sex-to-formula-basis%');
  expect(done).toHaveLength(1);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const migration = require(path.join(__dirname, '..', '..', 'database', 'migrations', MIGRATION));
  await migration.up(knex, getStrapi().db);
  expect(await columns()).toMatchObject({ sex: false, formulaBasis: true });
});

it('a fresh database is untouched by it (the tests boot fresh every time)', async () => {
  // Every other test file boots a fresh database with this migration present: its schema has
  // formula_basis from the content type, and the migration skipped (no `sex` column)
  expect((await columns()).formulaBasis).toBe(true);
});
