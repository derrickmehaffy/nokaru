/**
 * Migrations are append-only: an APK is installed, so a new build must open the
 * database an older build left behind. 0000 and 0001 are pinned to their phase 1
 * bytes, 0002 and 0003 to their merged bytes (#64, #66), 0004 to its bytes on the hygiene
 * branch; every later migration only creates and adds.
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
  // origin/main at #64 (b6bc690): merged, so pinned too.
  '0002_gyms.sql': 'ec32f55de4d5b685bdcdde04828cf5d8856d0b201afed16f92a4a5abd69d721d',
  'meta/0002_snapshot.json': '2bcfae4be8cb8a4fbb7f9bae91bd18c9948c92223e130116e5751c700cc73f5c',
  // origin/main at #66 (5413d6a): merged, so pinned too.
  '0003_session_gym_client_id.sql': '28f78901a95bad413017e436b81d0847e37d9fe27a48b3718c5c570b096938b2',
  'meta/0003_snapshot.json': '8500fe82fd1ad4f77f96354526312cb1755de2b3fc7f76a53b2d2d6ae0622f6f',
  // The hygiene branch (b187c59), below this one in the stack: pinned too.
  '0004_rekey_map.sql': '7ac04e66ad1b820becc80174ca2f3ce4fcdc82bbb86a64daa8745b8f51138574',
  'meta/0004_snapshot.json': '8e29b04a4c6b95d474c40b6a8896febb4486532a3663d6807da31d455da94bf9',
};
const PINNED_JOURNAL = [
  { idx: 0, version: '6', when: 1795923282279, tag: '0000_sour_terrax', breakpoints: true },
  { idx: 1, version: '6', when: 1795934237652, tag: '0001_workout_sessions', breakpoints: true },
  { idx: 2, version: '6', when: 1795951472918, tag: '0002_gyms', breakpoints: true },
  { idx: 3, version: '6', when: 1795955131776, tag: '0003_session_gym_client_id', breakpoints: true },
  { idx: 4, version: '6', when: 1795972743974, tag: '0004_rekey_map', breakpoints: true },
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
  it('0000 to 0004 are unchanged (sha256 pinned)', () => {
    for (const [file, digest] of Object.entries(PINNED)) expect([file, sha256(file)]).toEqual([file, digest]);
    expect(readJournal().entries.slice(0, 5)).toEqual(PINNED_JOURNAL);
  });

  it('the journal lists 0000 to 0005 in order, 0005_incline_feedback last, and migrations.js imports each', () => {
    const tags = readJournal().entries.map((e) => e.tag);
    expect(tags).toEqual([
      '0000_sour_terrax',
      '0001_workout_sessions',
      '0002_gyms',
      '0003_session_gym_client_id',
      '0004_rekey_map',
      '0005_incline_feedback',
    ]);
    expect(readJournal().entries.map((e) => e.idx)).toEqual([0, 1, 2, 3, 4, 5]);
    const js = fs.readFileSync(path.join(MIGRATIONS_FOLDER, 'migrations.js'), 'utf8');
    for (const tag of tags) {
      const name = `m${tag.slice(0, 4)}`;
      expect(js).toContain(`import ${name} from './${tag}.sql';`);
      expect(js).toMatch(new RegExp(`migrations:\\s*\\{[^}]*\\b${name}\\b`));
    }
  });

  it.each(['0002_gyms.sql', '0003_session_gym_client_id.sql', '0004_rekey_map.sql', '0005_incline_feedback.sql'])('%s only creates and adds: no table rebuild, no DROP', (file) => {
    const stmts = statements(file);
    expect(stmts.length).toBeGreaterThan(0);
    for (const s of stmts) {
      expect(s).toMatch(/^(CREATE TABLE `\w+`|CREATE (UNIQUE )?INDEX `\w+` ON `\w+`|ALTER TABLE `\w+` ADD `\w+`)/);
      expect(s).not.toMatch(/__new_|\bDROP\b|\bRENAME\b|INSERT INTO|\bUPDATE\b|PRAGMA/i);
    }
  });

  it('0003 is exactly the gymClientId column and its index', () => {
    expect(statements('0003_session_gym_client_id.sql')).toEqual([
      'ALTER TABLE `workout_sessions` ADD `gymClientId` text;',
      'CREATE INDEX `workout_sessions_gymClientId_idx` ON `workout_sessions` (`gymClientId`);',
    ]);
  });

  it('0004 is exactly the rekey_map table', () => {
    expect(statements('0004_rekey_map.sql')).toEqual([
      'CREATE TABLE `rekey_map` (\n\t`fromClientId` text PRIMARY KEY NOT NULL,\n\t`entity` text NOT NULL,\n\t`toClientId` text NOT NULL,\n\t`createdAt` text NOT NULL\n);',
    ]);
  });

  it('0005 is exactly the incline_feedback table and its index', () => {
    expect(statements('0005_incline_feedback.sql')).toEqual([
      'CREATE TABLE `incline_feedback` (\n\t`sessionClientId` text PRIMARY KEY NOT NULL,\n\t`planWeek` integer NOT NULL,\n\t`action` text NOT NULL,\n\t`durationMin` integer NOT NULL,\n\t`peakInclinePct` integer NOT NULL,\n\t`lastChange` text,\n\t`rating` text,\n\t`painOverADay` integer,\n\t`recordedAt` text NOT NULL,\n\t`localDate` text NOT NULL\n);',
      'CREATE INDEX `incline_feedback_recordedAt_idx` ON `incline_feedback` (`recordedAt`);',
    ]);
  });

  it('upgrading a 0004 database keeps every row and adds an empty incline_feedback', () => {
    const h = memoryDbUpTo('0004_rekey_map');
    h.db.run(sql`insert into gyms (clientId, documentId, updatedAt, name, equipment, isDefault)
      values ('a1000000-0000-4000-8000-000000000001', 'gdoc', ${T}, 'Northside Fitness', '{"treadmill":{"maxInclinePct":12}}', 1)`);
    h.db.run(sql`insert into workout_sessions
      (clientId, documentId, updatedAt, deletedAt, localDate, startedAt, endedAt, sequenceNo, planWeek, sets, cardio, notes, gymId, gymClientId)
      values (${SESSION_ID}, 'doc1', ${T}, null, '2026-11-28', ${T}, ${T}, 13, 5, '[]', '[{"kind":"incline_walk","minutes":25,"inclinePct":4,"speed":3.1}]', null, 'gdoc', 'a1000000-0000-4000-8000-000000000001')`);
    h.db.run(sql`insert into rekey_map (fromClientId, entity, toClientId, createdAt) values ('gym0', 'gyms', 'gym1', ${T})`);
    h.db.run(sql`insert into sync_state (entity, cursorUpdatedAt, cursorDocumentId) values ('gyms', ${T}, 'gdoc')`);
    h.db.run(sql`insert into outbox (entity, clientId, op, payload, attempts, status, createdAt)
      values ('gyms', 'a1000000-0000-4000-8000-000000000001', 'update', '{"name":"Northside"}', 0, 'pending', ${T})`);
    const tables = ['workout_sessions', 'gyms', 'rekey_map', 'sync_state', 'outbox'];
    const before = tables.map((t) => h.db.all(sql.raw(`select * from ${t}`)));
    h.upgrade();
    expect(tables.map((t) => h.db.all(sql.raw(`select * from ${t}`)))).toEqual(before);
    expect(h.db.all(sql`select * from incline_feedback`)).toEqual([]);
  });

  it('upgrading a 0003 database keeps every row and adds an empty rekey_map', () => {
    const h = memoryDbUpTo('0003_session_gym_client_id');
    h.db.run(sql`insert into gyms (clientId, documentId, updatedAt, name, equipment, isDefault)
      values ('a1000000-0000-4000-8000-000000000001', 'gdoc', ${T}, 'Northside Fitness', '{}', 1)`);
    h.db.run(sql`insert into workout_sessions
      (clientId, documentId, updatedAt, deletedAt, localDate, startedAt, endedAt, sequenceNo, planWeek, sets, cardio, notes, gymId, gymClientId)
      values (${SESSION_ID}, 'doc1', ${T}, null, '2026-11-28', ${T}, ${T}, 1, 1, '[]', '[]', null, 'gdoc', 'a1000000-0000-4000-8000-000000000001')`);
    const sessions = h.db.all(sql`select * from workout_sessions`);
    const gymRows = h.db.all(sql`select * from gyms`);
    h.upgrade();
    expect(h.db.all(sql`select * from workout_sessions`)).toEqual(sessions);
    expect(h.db.all(sql`select * from gyms`)).toEqual(gymRows);
    expect(h.db.all(sql`select * from rekey_map`)).toEqual([]);
  });

  it('upgrading a 0002 database keeps sessions and gyms, with gymClientId null', () => {
    const h = memoryDbUpTo('0002_gyms');
    h.db.run(sql`insert into gyms (clientId, documentId, updatedAt, name, equipment, isDefault)
      values ('a1000000-0000-4000-8000-000000000001', 'gdoc', ${T}, 'Northside Fitness', '{}', 1)`);
    h.db.run(sql`insert into workout_sessions
      (clientId, documentId, updatedAt, deletedAt, localDate, startedAt, endedAt, sequenceNo, planWeek, sets, cardio, notes, gymId)
      values (${SESSION_ID}, 'doc1', ${T}, null, '2026-11-28', ${T}, ${T}, 1, 1, '[]', '[]', null, 'gdoc')`);
    const sessions = h.db.all(sql`select * from workout_sessions`);
    const gymRows = h.db.all(sql`select * from gyms`);
    h.upgrade();
    expect(h.db.all(sql`select * from workout_sessions`)).toEqual([{ ...(sessions[0] as object), gymClientId: null }]);
    expect(h.db.all(sql`select * from gyms`)).toEqual(gymRows);
  });

  it('upgrading a 0001 database keeps workout_sessions rows, with gymId null', () => {
    const { db, upgrade } = phase1Db();
    const before = db.all(sql`select * from workout_sessions`);
    upgrade();
    const after = db.all<Record<string, unknown>>(sql`select * from workout_sessions`);
    expect(after).toEqual([{ ...(before[0] as object), gymId: null, gymClientId: null }]);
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
