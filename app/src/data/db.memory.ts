/** Test-only in-memory driver. Never import this from app code. */
import path from 'node:path';

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import type { Db } from './db';
import { schema } from './schema';

export function createMemoryDb(): Db {
  const db = drizzle(new Database(':memory:'), { schema });
  migrate(db, { migrationsFolder: path.resolve(__dirname, '../../drizzle') });
  return db;
}
