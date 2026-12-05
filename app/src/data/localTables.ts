/**
 * The account's local tables, read from the database itself so a table a later
 * feature adds (e.g. workout_sessions) is never missed by a wipe or a "has data"
 * check. Shared by the cross-account guard (auth/accountGuard.ts) and the server
 * switch (features/settings/serverSwitch.ts).
 */
import { sql } from 'drizzle-orm';

import type { Db } from './db';
import { clearBodyPhotos } from '../features/progress/body/photos/files';
import { clearQueuedPhotos } from './photoFiles';

/** Not account data: drizzle's migrations journal (and SQLite's own tables). */
const isUserTable = (name: string) => !name.startsWith('sqlite_') && !name.startsWith('__drizzle');

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Every user table in the database (data tables, sync_state and the outbox). */
export function userTables(db: Db): string[] {
  const rows = db.all(sql`select name from sqlite_master where type = 'table'`) as { name: string }[];
  return rows.map((r) => r.name).filter(isUserTable).sort();
}

/** Every user table except the outbox: the synced data plus sync_state. */
export function dataTables(db: Db): string[] {
  return userTables(db).filter((name) => name !== 'outbox');
}

/** True when any data table (outbox excluded) has a row. */
export function hasLocalData(db: Db): boolean {
  return dataTables(db).some((name) => db.get(sql.raw(`select 1 as x from ${quote(name)} limit 1`)) != null);
}

/** Empties the data tables (and the outbox too when asked), in the caller's transaction or its own. */
export function wipeTables(db: Db, { includeOutbox }: { includeOutbox: boolean }): void {
  const names = includeOutbox ? userTables(db) : dataTables(db);
  db.transaction((tx) => {
    for (const name of names) tx.run(sql.raw(`DELETE FROM ${quote(name)}`));
  });
  // Photos of queued meals go with the outbox (data/photoFiles.ts)
  if (includeOutbox) clearQueuedPhotos();
  // Progress photos go with body_photos, on every wipe (P10 S5): the files are never left behind
  clearBodyPhotos();
}
