/**
 * Migrations are append-only: an APK is installed, so a new build must open the
 * database an older build left behind. 0000 and 0001 are pinned to their phase 1
 * bytes; every later migration only creates and adds.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { sql } from 'drizzle-orm';

import { memoryDbUpTo, MIGRATIONS_FOLDER, readJournal } from './migrationHarness';

const sha256 = (file: string) => createHash('sha256').update(fs.readFileSync(path.join(MIGRATIONS_FOLDER, file))).digest('hex');

/** origin/main at the phase 1 APK (dbcb5ad). Never change these: write a new migration instead. */
const PINNED = {
  '0000_sour_terrax.sql': '18692426718eeef646c4b52cc234311cd056ef63b4ef7f6a76820bf6dc11686c',
  '0001_workout_sessions.sql': 'a8dd243d51cd656d2fc39010ce8dbe11656b3f829f4fc44f6cde9cf57287dee9',
  'meta/0000_snapshot.json': '3bd484fdac2c106b064974d60493474de0f7594cb2274d8aa3c9a0e40712a1eb',
  'meta/0001_snapshot.json': '2a38a5484d90ffd64cad6e44e1f98e2c03821998c0e9a0ee9a22386048c7335a',
};
const PINNED_JOURNAL = [
  { idx: 0, version: '6', when: 1795923282279, tag: '0000_sour_terrax', breakpoints: true },
  { idx: 1, version: '6', when: 1795934237652, tag: '0001_workout_sessions', breakpoints: true },
];

const statements = (file: string) =>
  fs
    .readFileSync(path.join(MIGRATIONS_FOLDER, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);

const T = '2026-11-28T12:00:00.000Z';
const SESSION_ID = 'b0000000-0000-4000-8000-000000000001';

/** A 0001-era database with a session, a pull cursor and a pending op, as the phase 1 APK leaves it. */
function phase1Db() {
  const h = memoryDbUpTo('0001_workout_sessions');
  h.db.run(sql`insert into workout_sessions
    (clientId, documentId, updatedAt, deletedAt, localDate, startedAt, endedAt, sequenceNo, planWeek, sets, cardio, notes)
    values (${SESSION_ID}, 'doc1', ${T}, null, '2026-11-28', ${T}, ${T}, 1, 1, '[]', '[{"kind":"warmup","minutes":5}]', 'felt fine')`);
  h.db.run(sql`insert into sync_state (entity, cursorUpdatedAt, cursorDocumentId)
    values ('workout_sessions', ${T}, 'doc1'), ('meal_entries', ${T}, 'docm')`);
  h.db.run(sql`insert into outbox (entity, clientId, op, payload, attempts, status, createdAt)
    values ('workout_sessions', ${SESSION_ID}, 'update', '{"notes":"felt fine"}', 2, 'pending', ${T})`);
  return h;
}

describe('migrations (append-only)', () => {
  it('0000 and 0001 are unchanged since the phase 1 APK (sha256 pinned)', () => {
    for (const [file, digest] of Object.entries(PINNED)) expect([file, sha256(file)]).toEqual([file, digest]);
    expect(readJournal().entries.slice(0, 2)).toEqual(PINNED_JOURNAL);
  });

  it('the journal lists 0000_sour_terrax, 0001_workout_sessions, 0002_gyms in order and migrations.js imports each', () => {
    const tags = readJournal().entries.map((e) => e.tag);
    expect(tags).toEqual(['0000_sour_terrax', '0001_workout_sessions', '0002_gyms']);
    expect(readJournal().entries.map((e) => e.idx)).toEqual([0, 1, 2]);
    const js = fs.readFileSync(path.join(MIGRATIONS_FOLDER, 'migrations.js'), 'utf8');
    for (const tag of tags) {
      const name = `m${tag.slice(0, 4)}`;
      expect(js).toContain(`import ${name} from './${tag}.sql';`);
      expect(js).toMatch(new RegExp(`migrations:\\s*\\{[^}]*\\b${name}\\b`));
    }
  });

  it('0002 only creates and adds: no table rebuild, no DROP', () => {
    const stmts = statements('0002_gyms.sql');
    expect(stmts.length).toBeGreaterThan(0);
    for (const s of stmts) {
      expect(s).toMatch(/^(CREATE TABLE `\w+`|CREATE (UNIQUE )?INDEX `\w+` ON `\w+`|ALTER TABLE `\w+` ADD `\w+`)/);
      expect(s).not.toMatch(/__new_|\bDROP\b|\bRENAME\b|INSERT INTO|PRAGMA/i);
    }
  });

  it('upgrading a 0001 database keeps workout_sessions rows, with gymId null', () => {
    const { db, upgrade } = phase1Db();
    const before = db.all(sql`select * from workout_sessions`);
    upgrade();
    const after = db.all<Record<string, unknown>>(sql`select * from workout_sessions`);
    expect(after).toEqual([{ ...(before[0] as object), gymId: null }]);
  });

  it('upgrading a 0001 database keeps sync_state cursors, with pulledAt null', () => {
    const { db, upgrade } = phase1Db();
    const before = db.all<Record<string, unknown>>(sql`select * from sync_state order by entity`);
    upgrade();
    const after = db.all(sql`select * from sync_state order by entity`);
    expect(after).toEqual(before.map((r) => ({ ...r, pulledAt: null })));
  });

  it('upgrading keeps outbox ops unchanged', () => {
    const { db, upgrade } = phase1Db();
    const before = db.all(sql`select * from outbox`);
    upgrade();
    expect(db.all(sql`select * from outbox`)).toEqual(before);
    // And the upgraded database has the new table, empty.
    expect(db.all(sql`select * from gyms`)).toEqual([]);
  });
});
