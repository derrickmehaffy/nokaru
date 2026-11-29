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

const WRITE = /^\s*(?:insert\s+into|update|delete\s+from)\s+["`]?(\w+)["`]?/i;

/**
 * A change feed for live.ts over a memory DB: reports the table of every
 * insert/update/delete statement that runs (what expo-sqlite's change listener
 * reports in the app). Pass the result to setDbChangeSource.
 */
export function memoryChangeSource(db: Db): (onChange: (table: string) => void) => () => void {
  const client = (db as unknown as { $client: Database.Database }).$client;
  const listeners = new Set<(table: string) => void>();
  const original = client.prepare.bind(client);
  client.prepare = ((sql: string) => {
    const stmt = original(sql);
    const table = WRITE.exec(sql)?.[1];
    if (table) {
      const run = stmt.run.bind(stmt);
      stmt.run = ((...args: unknown[]) => {
        const out = run(...(args as []));
        for (const l of [...listeners]) l(table);
        return out;
      }) as typeof stmt.run;
    }
    return stmt;
  }) as typeof client.prepare;
  return (onChange) => {
    listeners.add(onChange);
    return () => void listeners.delete(onChange);
  };
}
