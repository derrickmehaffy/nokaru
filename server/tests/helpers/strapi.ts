import fs from 'node:fs';
import path from 'node:path';

import { createStrapi } from '@strapi/strapi';
import type { Core } from '@strapi/strapi';
import supertest from 'supertest';

import { APP_DIR, DIST_DIR, applyTestEnv } from './env';

let instance: Core.Strapi | undefined;

const workerId = (): string => process.env.JEST_WORKER_ID ?? '0';

/** The SQLite file of this worker, relative to the app root (what `config/database.ts` expects). */
export const dbFilename = (): string => path.join('.tmp', `test-${workerId()}.db`);

/**
 * Boots Strapi against a fresh SQLite database for this test file. Jest runs one file at a time per
 * worker, so the worker id keeps parallel files apart and the delete gives each file a clean start.
 */
export async function setupStrapi(): Promise<Core.Strapi> {
  if (instance) return instance;

  applyTestEnv();
  process.env.DATABASE_CLIENT = 'sqlite';
  process.env.DATABASE_FILENAME = dbFilename();

  const file = path.join(APP_DIR, dbFilename());
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(file + suffix, { force: true });

  const strapi = createStrapi({ appDir: APP_DIR, distDir: DIST_DIR, autoReload: false, serveAdminPanel: false });
  await strapi.load();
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
