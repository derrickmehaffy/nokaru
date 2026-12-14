import fs from 'node:fs';
import path from 'node:path';

import { createStrapi } from '@strapi/strapi';
import knex from 'knex';
import type { Core } from '@strapi/strapi';
import supertest from 'supertest';

import { APP_DIR, DIST_DIR, applyTestEnv } from './env';

let instance: Core.Strapi | undefined;

const workerId = (): string => process.env.JEST_WORKER_ID ?? '0';

/** The SQLite file of this worker, relative to the app root (what `config/database.ts` expects). */
export const dbFilename = (): string => path.join('.tmp', `test-${workerId()}.db`);

/** The Postgres schema of this worker, when the suite runs on Postgres. */
export const pgSchema = (): string => `nokaru_test_${workerId()}`;

/** sqlite (the default), or postgres when DATABASE_CLIENT=postgres and DATABASE_URL are exported. */
export const testDatabaseClient = (): 'sqlite' | 'postgres' => (process.env.DATABASE_CLIENT === 'postgres' ? 'postgres' : 'sqlite');

/** A fresh, empty schema for this worker on the Postgres server in DATABASE_URL. */
async function freshPostgresSchema(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_CLIENT=postgres needs DATABASE_URL (a database the tests may write to)');
  const db = knex({ client: 'pg', connection: url });
  try {
    await db.raw('drop schema if exists ?? cascade', [pgSchema()]);
    await db.raw('create schema ??', [pgSchema()]);
  } finally {
    await db.destroy();
  }
  process.env.DATABASE_SCHEMA = pgSchema();
}

/**
 * Boots Strapi against a fresh database for this test file: a SQLite file by default, or, with
 * `DATABASE_CLIENT=postgres DATABASE_URL=postgres://…`, a schema of its own on that server (so the
 * index and constraint tests can run on Postgres; not in CI yet). Jest runs one file at a time per
 * worker, so the worker id keeps parallel files apart and the reset gives each file a clean start.
 */
export async function setupStrapi({ keepDatabase = false }: { keepDatabase?: boolean } = {}): Promise<Core.Strapi> {
  if (instance) return instance;

  applyTestEnv();
  if (keepDatabase) {
    // Boot again on this file's database as it is (a migration test): nothing is reset
  } else if (testDatabaseClient() === 'postgres') {
    await freshPostgresSchema();
  } else {
    process.env.DATABASE_CLIENT = 'sqlite';
    process.env.DATABASE_FILENAME = dbFilename();
    const file = path.join(APP_DIR, dbFilename());
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(file + suffix, { force: true });
  }

  const strapi = createStrapi({ appDir: APP_DIR, distDir: DIST_DIR, autoReload: false, serveAdminPanel: false });
  await strapi.load();
  // The gym connector's real cutoff (GYM_CONNECTOR_STOPS_AT) would end its grants once that date
  // passes, so tests run without it; the tests of the cutoff set it themselves
  strapi.config.set('nokaru.gymConnectorStopsAt', null);
  await strapi.server.mount();
  instance = strapi;
  return strapi;
}

export async function teardownStrapi(): Promise<void> {
  if (!instance) return;
  const strapi = instance;
  instance = undefined;
  await strapi.destroy();
}

export function getStrapi(): Core.Strapi {
  if (!instance) throw new Error('setupStrapi() has not run in this test file');
  return instance;
}

/** A supertest agent bound to the running Koa server. */
export function request(): supertest.Agent {
  return supertest.agent(getStrapi().server.httpServer);
}
