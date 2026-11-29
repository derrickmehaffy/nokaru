/**
 * Test-only upgrade harness: an in-memory database migrated only up to `tag` (as an
 * older APK left it), then `upgrade()` runs every migration in app/drizzle, exactly
 * like a new build opening that database. The older state comes from a trimmed copy
 * of the journal in a mkdtemp folder; the real drizzle folder is never written.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import type { Db } from '../db';
import { schema } from '../schema';

export const MIGRATIONS_FOLDER = path.resolve(__dirname, '../../../drizzle');

interface JournalEntry {
  idx: number;
  tag: string;
  when: number;
}

export function readJournal(): { entries: JournalEntry[] } {
  return JSON.parse(fs.readFileSync(path.join(MIGRATIONS_FOLDER, 'meta/_journal.json'), 'utf8')) as {
    entries: JournalEntry[];
  };
}

/** A trimmed copy of the drizzle folder holding the migrations up to `tag`, for `run`, then removed. */
function withMigrationsUpTo(tag: string, run: (folder: string) => void): void {
  const journal = readJournal();
  const last = journal.entries.findIndex((e) => e.tag === tag);
  if (last < 0) throw new Error(`migrationHarness: no migration ${tag}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nokaru-migrations-'));
  try {
    fs.mkdirSync(path.join(dir, 'meta'));
    const entries = journal.entries.slice(0, last + 1);
    fs.writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
    for (const e of entries) fs.copyFileSync(path.join(MIGRATIONS_FOLDER, `${e.tag}.sql`), path.join(dir, `${e.tag}.sql`));
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * `upgradeTo(tag)` runs the migrations up to `tag` only (an APK between the old one and
 * this build); `upgrade()` runs every migration, like this build.
 */
export function memoryDbUpTo(tag: string): { db: Db; upgrade(): void; upgradeTo(tag: string): void } {
  const db = drizzle(new Database(':memory:'), { schema });
  withMigrationsUpTo(tag, (folder) => migrate(db, { migrationsFolder: folder }));
  return {
    db: db as unknown as Db,
    upgrade: () => migrate(db, { migrationsFolder: MIGRATIONS_FOLDER }),
    upgradeTo: (to: string) => withMigrationsUpTo(to, (folder) => migrate(db, { migrationsFolder: folder })),
  };
}
