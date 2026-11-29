/**
 * Db factory.
 *
 * `Db` is `BaseSQLiteDatabase<'sync', any, Schema>`: the common base of both
 * drizzle drivers (expo-sqlite and better-sqlite3 are both synchronous). The
 * run-result type parameter differs between them, hence `any`; queries and
 * the schema are fully typed.
 *
 * The 'memory' driver (better-sqlite3, tests only) lives in db.memory.ts and is
 * required lazily so Metro never bundles it: the require sits behind the
 * driver check and the app only ever calls createDb('expo').
 */
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

import { schema, type Schema } from './schema';

export type Db = BaseSQLiteDatabase<'sync', any, Schema>;

export type DbDriver = 'expo' | 'memory';

export function createDb(driver: DbDriver): Db {
  if (driver === 'memory') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createMemoryDb } = require('./db.memory') as typeof import('./db.memory');
    return createMemoryDb();
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openDatabaseSync } = require('expo-sqlite') as typeof import('expo-sqlite');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require('drizzle-orm/expo-sqlite') as typeof import('drizzle-orm/expo-sqlite');
  // enableChangeListener is required by useLiveQuery.
  const sqlite = openDatabaseSync('nokaru.db', { enableChangeListener: true });
  return drizzle(sqlite, { schema });
}
