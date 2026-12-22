/**
 * Migrations are append-only: an APK is installed, so a new build must open the
 * database an older build left behind. 0000 and 0001 are pinned to their phase 1
 * bytes, 0002 and 0003 to their merged bytes (#64, #66), 0004 to its bytes on the hygiene
 * branch, 0005 to its bytes on the incline-walk branch (#78), 0006 to its merged bytes (#82);
 * every later migration only creates and adds.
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
  // The incline-walk branch (#78), below this one in the stack (PM ruling): pinned too.
  '0005_incline_feedback.sql': '797cae4fe437fd078552c81e026ea9e6d535416e58eda1339519c391fac1faea',
  'meta/0005_snapshot.json': '2771cb59cb42f4937ebbdd4d66617902161bb565f2d2805d5330e7da45fc437b',
  // origin/main at #82 (6400123): shipped, so pinned too (frozen).
  '0006_check_ins.sql': '6a6a165c13581938f4662e8b2833d5d5004b541a9421c6907b116f601c346a54',
  'meta/0006_snapshot.json': '5d1296afdd277553bdf40c09af0219912828b7f3cda98a190b88a94cbf0b5cd1',
  // origin/main at #89 (f98e133): shipped in the 1.1.0 APK, so pinned too (frozen).
  '0007_daily_steps.sql': '2c93730052ddc1e8cf9976df7ecd24c9f32882049d7e38610962288a683e687a',
  'meta/0007_snapshot.json': 'ab6518e7cbbe0ad76cea50de94a61ed73252154d1ef0640b78c07b60a067dc90',
  // origin/main at #104 (1234de3): shipped in 1.2.x, so pinned too (frozen).
  '0008_daily_steps_time_zone.sql': 'f71182e3192d847a7722d63a365053e2ece4ea9aa822163d54a656e91bf9a954',
  'meta/0008_snapshot.json': '87310fff97ca34776933c81b34aa2745aa8eba0f5a7ef575b7058a40e10a431e',
};
const PINNED_JOURNAL = [
  { idx: 0, version: '6', when: 1795923282279, tag: '0000_sour_terrax', breakpoints: true },
  { idx: 1, version: '6', when: 1795934237652, tag: '0001_workout_sessions', breakpoints: true },
  { idx: 2, version: '6', when: 1795951472918, tag: '0002_gyms', breakpoints: true },
  { idx: 3, version: '6', when: 1795955131776, tag: '0003_session_gym_client_id', breakpoints: true },
  { idx: 4, version: '6', when: 1795972743974, tag: '0004_rekey_map', breakpoints: true },
  { idx: 5, version: '6', when: 1795982422015, tag: '0005_incline_feedback', breakpoints: true },
  { idx: 6, version: '6', when: 1795985246329, tag: '0006_check_ins', breakpoints: true },
  { idx: 7, version: '6', when: 1795995136007, tag: '0007_daily_steps', breakpoints: true },
  { idx: 8, version: '6', when: 1796004694247, tag: '0008_daily_steps_time_zone', breakpoints: true },
];

const statements = (file: string) =>
  fs
    .readFileSync(path.join(MIGRATIONS_FOLDER, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);

const T = '2026-11-28T12:00:00.000Z';
/** Columns later migrations add to workout_sessions, as an upgraded row holds them (0017, 0022, 0027, 0030, 0031, 0035, 0036). */
const laterSessionColumns = (r: unknown) => ({ ...(r as object), enrichment: null, effort: null, repeatOf: null, routineId: null, routineName: null, setsRev: null, planId: null, planDay: null, planRevision: null, planWeekNo: null, supersets: null, importedFrom: null, somethingHurt: null });
/** Columns later migrations add to gyms, as an upgraded row holds them (0018, 0034). */
const laterGymColumns = (r: unknown) => ({ ...(r as object), plates: null, setupNotes: null });
/** Columns later migrations add to meal_entries, as an upgraded row holds them (0015, 0020). */
const laterMealColumns = (r: unknown) => ({ ...(r as object), hasPhoto: 0, estimateAdjustment: null, photoKind: null });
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
  it('0000 to 0008 are unchanged (sha256 pinned)', () => {
    for (const [file, digest] of Object.entries(PINNED)) expect([file, sha256(file)]).toEqual([file, digest]);
    expect(readJournal().entries.slice(0, 9)).toEqual(PINNED_JOURNAL);
  });

  it('the journal lists 0000 to 0039 in order, 0039_warmup_templates last, and migrations.js imports each', () => {
    const tags = readJournal().entries.map((e) => e.tag);
    expect(tags).toEqual([
      '0000_sour_terrax',
      '0001_workout_sessions',
      '0002_gyms',
      '0003_session_gym_client_id',
      '0004_rekey_map',
      '0005_incline_feedback',
      '0006_check_ins',
      '0007_daily_steps',
      '0008_daily_steps_time_zone',
      '0009_meal_estimate_exact',
      '0010_meal_correction',
      '0011_water_entries',
      '0012_saved_meal_use',
      '0013_saved_meal_leftovers',
      '0014_my_foods',
      '0015_meal_photo_fields',
      '0016_activity_sessions',
      '0017_session_enrichment',
      '0018_gym_plates',
      '0019_user_recipes',
      '0020_receipt_photo_kind',
      '0021_activity_distance_source',
      '0022_session_effort',
      '0023_sleep_nights',
      '0024_recipe_source',
      '0025_body_measurements',
      '0026_body_photos',
      '0027_gym_repeats',
      '0028_recipe_added_by',
      '0029_kept_lifts',
      '0030_sets_rev',
      '0031_training_plans',
      '0032_pauses',
      '0033_day_tags',
      '0034_gym_setup_notes',
      '0035_session_supersets',
      '0036_imported_from',
      '0037_plan_lighter_load',
      '0038_something_hurt',
      '0039_warmup_templates',
    ]);
    expect(readJournal().entries.map((e) => e.idx)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39]);
    const js = fs.readFileSync(path.join(MIGRATIONS_FOLDER, 'migrations.js'), 'utf8');
    for (const tag of tags) {
      const name = `m${tag.slice(0, 4)}`;
      expect(js).toContain(`import ${name} from './${tag}.sql';`);
      expect(js).toMatch(new RegExp(`migrations:\\s*\\{[^}]*\\b${name}\\b`));
    }
  });

  it.each(['0002_gyms.sql', '0003_session_gym_client_id.sql', '0004_rekey_map.sql', '0005_incline_feedback.sql', '0006_check_ins.sql', '0007_daily_steps.sql', '0008_daily_steps_time_zone.sql', '0009_meal_estimate_exact.sql', '0010_meal_correction.sql', '0011_water_entries.sql', '0012_saved_meal_use.sql', '0013_saved_meal_leftovers.sql', '0014_my_foods.sql', '0015_meal_photo_fields.sql', '0016_activity_sessions.sql', '0017_session_enrichment.sql', '0018_gym_plates.sql', '0019_user_recipes.sql', '0020_receipt_photo_kind.sql', '0021_activity_distance_source.sql', '0022_session_effort.sql', '0023_sleep_nights.sql', '0024_recipe_source.sql', '0025_body_measurements.sql', '0026_body_photos.sql', '0027_gym_repeats.sql', '0028_recipe_added_by.sql', '0029_kept_lifts.sql', '0030_sets_rev.sql', '0031_training_plans.sql', '0032_pauses.sql', '0033_day_tags.sql', '0034_gym_setup_notes.sql', '0035_session_supersets.sql', '0036_imported_from.sql', '0037_plan_lighter_load.sql', '0038_something_hurt.sql', '0039_warmup_templates.sql'])('%s only creates and adds: no table rebuild, no DROP', (file) => {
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

  it('0006 is exactly the check_ins table and its live weekOf index', () => {
    expect(statements('0006_check_ins.sql')).toEqual([
      'CREATE TABLE `check_ins` (\n\t`clientId` text PRIMARY KEY NOT NULL,\n\t`documentId` text,\n\t`updatedAt` text NOT NULL,\n\t`deletedAt` text,\n\t`weekOf` text NOT NULL,\n\t`weekNo` integer NOT NULL,\n\t`stats` text,\n\t`safety` text,\n\t`suggestion` text,\n\t`suggestionResponse` text,\n\t`ifThenEvents` text,\n\t`adjustmentOffered` text,\n\t`adjustmentResponse` text,\n\t`stepsChange` text,\n\t`completedAt` text\n);',
      'CREATE UNIQUE INDEX `check_ins_documentId_unique` ON `check_ins` (`documentId`);',
      'CREATE UNIQUE INDEX `check_ins_weekOf_live_unique` ON `check_ins` (`weekOf`) WHERE "check_ins"."deletedAt" IS NULL;',
    ]);
  });

  it('0007 is exactly the daily_steps table and its live localDate index', () => {
    expect(statements('0007_daily_steps.sql')).toEqual([
      'CREATE TABLE `daily_steps` (\n\t`clientId` text PRIMARY KEY NOT NULL,\n\t`documentId` text,\n\t`updatedAt` text NOT NULL,\n\t`deletedAt` text,\n\t`localDate` text NOT NULL,\n\t`steps` integer NOT NULL,\n\t`source` text NOT NULL\n);',
      'CREATE UNIQUE INDEX `daily_steps_documentId_unique` ON `daily_steps` (`documentId`);',
      'CREATE UNIQUE INDEX `daily_steps_localDate_live_unique` ON `daily_steps` (`localDate`) WHERE "daily_steps"."deletedAt" IS NULL;',
    ]);
  });

  it('0008 only adds the nullable timeZone column to daily_steps', () => {
    expect(statements('0008_daily_steps_time_zone.sql')).toEqual(['ALTER TABLE `daily_steps` ADD `timeZone` text;']);
  });

  it('0009 only adds estimateExact to meal_entries, not null with a false default', () => {
    expect(statements('0009_meal_estimate_exact.sql')).toEqual(['ALTER TABLE `meal_entries` ADD `estimateExact` integer DEFAULT false NOT NULL;']);
  });

  it('0010 only adds the nullable correction column to meal_entries', () => {
    expect(statements('0010_meal_correction.sql')).toEqual(['ALTER TABLE `meal_entries` ADD `correction` text;']);
  });

  it('upgrading a 0009 database to 0010 keeps every meal with a null correction', () => {
    const h = memoryDbUpTo('0009_meal_estimate_exact');
    h.db.run(sql`insert into meal_entries (clientId, documentId, updatedAt, eatenAt, localDate, slot, description, items, calories, proteinG, source, estimateExact)
      values ('a2000000-0000-4000-8000-000000000001', 'mdoc', ${T}, ${T}, '2026-11-28', 'lunch', 'Lentil soup', '[]', 420, 24, 'text', 1)`);
    const before = h.db.all(sql`select * from meal_entries`) as Record<string, unknown>[];
    h.upgrade();
    // Upgraded to the latest: 0015's photo columns come with their defaults too
    expect(h.db.all(sql`select * from meal_entries`)).toEqual(before.map((r) => ({ ...laterMealColumns(r), correction: null })));
  });

  it('0011 is exactly the water_entries table and its indexes', () => {
    expect(statements('0011_water_entries.sql')).toEqual([
      'CREATE TABLE `water_entries` (\n\t`clientId` text PRIMARY KEY NOT NULL,\n\t`documentId` text,\n\t`updatedAt` text NOT NULL,\n\t`deletedAt` text,\n\t`loggedAt` text NOT NULL,\n\t`localDate` text NOT NULL,\n\t`amountMl` real NOT NULL,\n\t`source` text NOT NULL,\n\t`timeZone` text\n);',
      'CREATE UNIQUE INDEX `water_entries_documentId_unique` ON `water_entries` (`documentId`);',
      'CREATE INDEX `water_entries_localDate_idx` ON `water_entries` (`localDate`);',
    ]);
  });

  it('0012 only adds lastUsedAt and useCount (0 by default) to saved_meals', () => {
    expect(statements('0012_saved_meal_use.sql')).toEqual([
      'ALTER TABLE `saved_meals` ADD `lastUsedAt` text;',
      'ALTER TABLE `saved_meals` ADD `useCount` integer DEFAULT 0 NOT NULL;',
    ]);
  });

  it('0013 only adds the nullable kind and expiresAt to saved_meals', () => {
    expect(statements('0013_saved_meal_leftovers.sql')).toEqual([
      'ALTER TABLE `saved_meals` ADD `kind` text;',
      'ALTER TABLE `saved_meals` ADD `expiresAt` text;',
    ]);
  });

  it('0016 only creates activity_sessions and its indexes', () => {
    expect(statements('0016_activity_sessions.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `activity_sessions`',
      'CREATE UNIQUE INDEX `activity_sessions_documentId_unique` ON `activity_sessions`',
      'CREATE INDEX `activity_sessions_localDate_idx` ON `activity_sessions`',
      'CREATE INDEX `activity_sessions_hcRecordId_idx` ON `activity_sessions`',
    ]);
  });

  it('the user_recipes migration only creates its table and the documentId index', () => {
    expect(statements('0019_user_recipes.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `user_recipes`',
      'CREATE UNIQUE INDEX `user_recipes_documentId_unique` ON `user_recipes`',
    ]);
  });

  it('0024 only adds the nullable recipe source to user_recipes', () => {
    expect(statements('0024_recipe_source.sql')).toEqual(['ALTER TABLE `user_recipes` ADD `source` text;']);
  });

  it('0025 only creates body_measurements, its documentId index and the one-live-row-per-date index (P10)', () => {
    expect(statements('0025_body_measurements.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `body_measurements`',
      'CREATE UNIQUE INDEX `body_measurements_documentId_unique` ON `body_measurements`',
      'CREATE UNIQUE INDEX `body_measurements_localDate_live_unique` ON `body_measurements`',
    ]);
    expect(statements('0025_body_measurements.sql')[2]).toContain('WHERE "body_measurements"."deletedAt" IS NULL');
  });

  it('0029 only creates kept_lifts, its documentId index and the one-live-row-per-lift index (lift library)', () => {
    expect(statements('0029_kept_lifts.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `kept_lifts`',
      'CREATE UNIQUE INDEX `kept_lifts_documentId_unique` ON `kept_lifts`',
      'CREATE UNIQUE INDEX `kept_lifts_exerciseId_live_unique` ON `kept_lifts`',
    ]);
    expect(statements('0029_kept_lifts.sql')[2]).toContain('WHERE "kept_lifts"."deletedAt" IS NULL');
  });

  it('0030 only adds the nullable setsRev to workout_sessions (gym.md workout-sessions setsRev)', () => {
    expect(statements('0030_sets_rev.sql')).toEqual(['ALTER TABLE `workout_sessions` ADD `setsRev` integer;']);
  });

  it('0034 only adds the nullable setup notes to gyms (gym.md "Setup notes")', () => {
    expect(statements('0034_gym_setup_notes.sql')).toEqual(['ALTER TABLE `gyms` ADD `setupNotes` text;']);
  });

  it('0035 only adds the nullable supersets to workout_sessions (#956, supersets.md §3)', () => {
    expect(statements('0035_session_supersets.sql')).toEqual(['ALTER TABLE `workout_sessions` ADD `supersets` text;']);
  });

  it('0036 only adds the nullable importedFrom to workout_sessions (#955, gym.md "Imported sessions")', () => {
    expect(statements('0036_imported_from.sql')).toEqual(['ALTER TABLE `workout_sessions` ADD `importedFrom` text;']);
  });

  it('0037 only adds the nullable lighterLoadPct to training_plans (plan-week-values.md §2, #1003)', () => {
    expect(statements('0037_plan_lighter_load.sql')).toEqual(['ALTER TABLE `training_plans` ADD `lighterLoadPct` integer;']);
  });

  it('0038 only adds the nullable somethingHurt to workout_sessions (gym.md "something hurt", #994)', () => {
    expect(statements('0038_something_hurt.sql')).toEqual(['ALTER TABLE `workout_sessions` ADD `somethingHurt` text;']);
  });

  it('0039 only creates warmup_templates, its documentId index and the one-live-row-per-lift index (#976)', () => {
    expect(statements('0039_warmup_templates.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `warmup_templates`',
      'CREATE UNIQUE INDEX `warmup_templates_documentId_unique` ON `warmup_templates`',
      'CREATE UNIQUE INDEX `warmup_templates_exerciseId_live_unique` ON `warmup_templates`',
    ]);
    expect(statements('0039_warmup_templates.sql')[2]).toContain('WHERE "warmup_templates"."deletedAt" IS NULL');
  });

  it('each journal entry is newer than the one before: the runtime skips a migration whose `when` is not after the last applied (drizzle sqlite migrate)', () => {
    const whens = readJournal().entries.map((e) => e.when);
    for (let i = 1; i < whens.length; i++) expect(whens[i]).toBeGreaterThan(whens[i - 1]!);
  });

  it('0032 only creates pauses and its documentId index (pauses.md §1, #981)', () => {
    expect(statements('0032_pauses.sql').map((st) => st.split('(')[0].trim())).toEqual(['CREATE TABLE `pauses`', 'CREATE UNIQUE INDEX `pauses_documentId_unique` ON `pauses`']);
  });

  it('0033 only creates day_tags, its documentId index and the one-live-row-per-day-and-tag index (P15)', () => {
    expect(statements('0033_day_tags.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `day_tags`',
      'CREATE UNIQUE INDEX `day_tags_documentId_unique` ON `day_tags`',
      'CREATE UNIQUE INDEX `day_tags_localDate_tag_live_unique` ON `day_tags`',
    ]);
    expect(statements('0033_day_tags.sql')[2]).toContain('WHERE "day_tags"."deletedAt" IS NULL');
  });

  it('0031 only creates training_plans and its documentId index, and adds the four nullable plan fields to workout_sessions (training-plans.md §2, §5)', () => {
    expect(statements('0031_training_plans.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `training_plans`',
      'CREATE UNIQUE INDEX `training_plans_documentId_unique` ON `training_plans`',
      'ALTER TABLE `workout_sessions` ADD `planId` text;',
      'ALTER TABLE `workout_sessions` ADD `planDay` text;',
      'ALTER TABLE `workout_sessions` ADD `planRevision` integer;',
      'ALTER TABLE `workout_sessions` ADD `planWeekNo` integer;',
    ]);
  });

  it('0026 only creates body_photos and its unique file index (P10 PR B: local only, no sync columns)', () => {
    expect(statements('0026_body_photos.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `body_photos`',
      'CREATE UNIQUE INDEX `body_photos_file_unique` ON `body_photos`',
    ]);
    expect(statements('0026_body_photos.sql')[0]).not.toMatch(/clientId|documentId|updatedAt|deletedAt/);
  });

  it('0027 only adds the nullable repeatOf, routineId and routineName to workout_sessions (P14 phase 2)', () => {
    expect(statements('0027_gym_repeats.sql')).toEqual([
      'ALTER TABLE `workout_sessions` ADD `repeatOf` text;',
      'ALTER TABLE `workout_sessions` ADD `routineId` text;',
      'ALTER TABLE `workout_sessions` ADD `routineName` text;',
    ]);
  });

  it('upgrading a 0026 database to 0027 keeps every session, each a plan session (no repeat or routine fields)', () => {
    const h = memoryDbUpTo('0026_body_photos');
    h.db.run(sql`insert into workout_sessions
      (clientId, documentId, updatedAt, deletedAt, localDate, startedAt, endedAt, sequenceNo, planWeek, sets, cardio, notes, effort)
      values (${SESSION_ID}, 'doc1', ${T}, null, '2026-11-28', ${T}, ${T}, 12, 3, '[]', '[]', null, 7)`);
    h.db.run(sql`insert into workout_sessions
      (clientId, documentId, updatedAt, deletedAt, localDate, startedAt, endedAt, sequenceNo, planWeek, sets, cardio, notes)
      values ('b0000000-0000-4000-8000-000000000002', null, ${T}, null, '2026-11-29', ${T}, null, 12, 3, '[]', '[]', 'again')`);
    const before = h.db.all<Record<string, unknown>>(sql`select * from workout_sessions order by clientId`);
    expect(before).toHaveLength(2);
    h.upgrade();
    expect(h.db.all(sql`select * from workout_sessions order by clientId`)).toEqual(
      before.map((r) => ({ ...r, repeatOf: null, routineId: null, routineName: null, setsRev: null, planId: null, planDay: null, planRevision: null, planWeekNo: null, supersets: null, importedFrom: null, somethingHurt: null })),
    );
  });

  it('0028 only adds the nullable "Added by Claude" mark to user_recipes (mcp-recipes.md §4)', () => {
    expect(statements('0028_recipe_added_by.sql')).toEqual(['ALTER TABLE `user_recipes` ADD `addedBy` text;']);
  });

  it('upgrading a 0027 database to 0028 keeps every recipe, none marked as added by Claude', () => {
    const h = memoryDbUpTo('0027_gym_repeats');
    h.db.run(sql`insert into user_recipes (clientId, documentId, updatedAt, title, ingredients, steps, servings, prepMinutes, tags, source)
      values ('a8000000-0000-4000-8000-000000000002', 'urdoc2', ${T}, 'Soup', '[{"qty":"1 cup","name":"Lentils"}]', '[]', 4, 30, '[]', 'Imported from a photo')`);
    const before = h.db.all<Record<string, unknown>>(sql`select * from user_recipes`);
    expect(before).toHaveLength(1);
    h.upgrade();
    expect(h.db.all(sql`select * from user_recipes`)).toEqual(before.map((r) => ({ ...r, addedBy: null })));
  });

  it('upgrading a 0023 database to 0024 keeps every recipe, with no source yet', () => {
    const h = memoryDbUpTo('0023_sleep_nights');
    h.db.run(sql`insert into user_recipes (clientId, documentId, updatedAt, title, ingredients, steps, servings, prepMinutes, tags)
      values ('a8000000-0000-4000-8000-000000000001', 'urdoc', ${T}, 'Chili', '[{"qty":"1 lb","name":"Chicken"}]', '[]', 4, 40, '[]')`);
    const before = h.db.all<Record<string, unknown>>(sql`select * from user_recipes`);
    expect(before).toHaveLength(1);
    h.upgrade();
    expect(h.db.all(sql`select * from user_recipes`)).toEqual(before.map((r) => ({ ...r, source: null, addedBy: null })));
  });

  it('0020 only adds the nullable receipt mark to meal_entries', () => {
    expect(statements('0020_receipt_photo_kind.sql')).toEqual(['ALTER TABLE `meal_entries` ADD `photoKind` text;']);
    // GPS distance (1.6): one nullable column, nothing else
    expect(statements('0021_activity_distance_source.sql')).toEqual(['ALTER TABLE `activity_sessions` ADD `distanceSource` text;']);
    // Session effort (P13): one nullable column on each session table, nothing else
    expect(statements('0022_session_effort.sql')).toEqual(['ALTER TABLE `workout_sessions` ADD `effort` integer;', 'ALTER TABLE `activity_sessions` ADD `effort` integer;']);
  });

  it('0023 only creates sleep_nights, its documentId index and the one-live-night-per-date index (P7)', () => {
    expect(statements('0023_sleep_nights.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `sleep_nights`',
      'CREATE UNIQUE INDEX `sleep_nights_documentId_unique` ON `sleep_nights`',
      'CREATE UNIQUE INDEX `sleep_nights_localDate_live_unique` ON `sleep_nights`',
    ]);
    expect(statements('0023_sleep_nights.sql')[2]).toContain('WHERE "sleep_nights"."deletedAt" IS NULL');
  });

  it('upgrading a 0019 database to 0020 keeps every meal, none of them from a receipt', () => {
    const h = memoryDbUpTo('0019_user_recipes');
    h.db.run(sql`insert into meal_entries (clientId, documentId, updatedAt, eatenAt, localDate, slot, description, calories, proteinG, source, hasPhoto)
      values ('a8000000-0000-4000-8000-000000000001', 'mdoc', ${T}, ${T}, '2026-12-02', 'lunch', 'Sub', 640, 31, 'photo', 1)`);
    const before = h.db.all<Record<string, unknown>>(sql`select * from meal_entries`);
    h.upgrade();
    expect(h.db.all(sql`select * from meal_entries`)).toEqual(before.map((r) => ({ ...r, photoKind: null })));
  });

  it('0018 only adds the nullable gym plates to gyms', () => {
    expect(statements('0018_gym_plates.sql')).toEqual(['ALTER TABLE `gyms` ADD `plates` text;']);
  });

  it('upgrading a 0017 database to 0018 keeps every gym, with no plates yet', () => {
    const h = memoryDbUpTo('0017_session_enrichment');
    h.db.run(sql`insert into gyms (clientId, documentId, updatedAt, name, equipment, isDefault)
      values ('a8000000-0000-4000-8000-000000000001', 'gdoc', ${T}, 'Downtown', '{"leg-press":{}}', 1)`);
    const before = h.db.all<Record<string, unknown>>(sql`select * from gyms`);
    expect(before).toHaveLength(1);
    h.upgrade();
    const after = h.db.all<Record<string, unknown>>(sql`select * from gyms`);
    expect(after).toEqual(before.map((r) => ({ ...r, plates: null, setupNotes: null })));
  });

  it('0017 only adds the nullable session enrichment to workout_sessions', () => {
    expect(statements('0017_session_enrichment.sql')).toEqual(['ALTER TABLE `workout_sessions` ADD `enrichment` text;']);
  });

  it('upgrading a 0016 database to 0017 keeps every gym session, with no enrichment yet', () => {
    const h = memoryDbUpTo('0016_activity_sessions');
    h.db.run(sql`insert into workout_sessions (clientId, documentId, updatedAt, localDate, startedAt, sequenceNo, planWeek, sets, cardio)
      values ('a7000000-0000-4000-8000-000000000001', 'wdoc', ${T}, '2026-12-02', ${T}, 3, 1, '[]', '[]')`);
    const before = h.db.all<Record<string, unknown>>(sql`select * from workout_sessions`);
    h.upgrade();
    const after = h.db.all<Record<string, unknown>>(sql`select * from workout_sessions`);
    expect(after).toEqual(before.map(laterSessionColumns));
  });

  it('upgrading a 0015 database to 0016 keeps every meal and session, and starts with no activities', () => {
    const h = memoryDbUpTo('0015_meal_photo_fields');
    h.db.run(sql`insert into meal_entries (clientId, documentId, updatedAt, eatenAt, localDate, slot, description, calories, proteinG, source)
      values ('a6000000-0000-4000-8000-000000000001', 'mdoc', ${T}, ${T}, '2026-12-02', 'lunch', 'Soup', 300, 12, 'ai')`);
    const before = h.db.all(sql`select * from meal_entries`);
    h.upgrade();
    expect(h.db.all(sql`select * from meal_entries`)).toEqual(before.map((r) => ({ ...(r as object), photoKind: null })));
    expect(h.db.all(sql`select * from activity_sessions`)).toEqual([]);
  });

  it('0015 only adds hasPhoto (false by default) and the nullable estimateAdjustment to meal_entries', () => {
    expect(statements('0015_meal_photo_fields.sql')).toEqual([
      'ALTER TABLE `meal_entries` ADD `hasPhoto` integer DEFAULT false NOT NULL;',
      'ALTER TABLE `meal_entries` ADD `estimateAdjustment` real;',
    ]);
  });

  it('upgrading a 0014 database to 0015 keeps every meal, with no photo and no adjustment', () => {
    const h = memoryDbUpTo('0014_my_foods');
    h.db.run(sql`insert into meal_entries (clientId, documentId, updatedAt, eatenAt, localDate, slot, description, calories, proteinG, source)
      values ('a5000000-0000-4000-8000-000000000001', 'mdoc', ${T}, ${T}, '2026-11-28', 'lunch', 'Soup', 300, 12, 'ai')`);
    const before = h.db.all(sql`select * from meal_entries`) as Record<string, unknown>[];
    h.upgrade();
    expect(h.db.all(sql`select * from meal_entries`)).toEqual(before.map(laterMealColumns));
  });

  it('0014 only creates my_foods and its indexes', () => {
    expect(statements('0014_my_foods.sql').map((st) => st.split('(')[0].trim())).toEqual([
      'CREATE TABLE `my_foods`',
      'CREATE UNIQUE INDEX `my_foods_documentId_unique` ON `my_foods`',
      'CREATE INDEX `my_foods_name_idx` ON `my_foods`',
    ]);
  });

  it('upgrading a 0013 database to 0014 keeps saved meals and starts with no foods', () => {
    const h = memoryDbUpTo('0013_saved_meal_leftovers');
    h.db.run(sql`insert into saved_meals (clientId, documentId, updatedAt, name, description, items, calories, proteinG, useCount, kind)
      values ('a4000000-0000-4000-8000-000000000001', 'sdoc', ${T}, 'Bowl', 'Rice bowl', '[]', 500, 30, 3, 'usual')`);
    const before = h.db.all(sql`select * from saved_meals`);
    h.upgrade();
    expect(h.db.all(sql`select * from saved_meals`)).toEqual(before);
    expect(h.db.all(sql`select * from my_foods`)).toEqual([]);
  });

  it('upgrading a 0012 database to 0013 keeps every saved meal, as a usual', () => {
    const h = memoryDbUpTo('0012_saved_meal_use');
    h.db.run(sql`insert into saved_meals (clientId, documentId, updatedAt, name, description, items, calories, proteinG, useCount)
      values ('a4000000-0000-4000-8000-000000000001', 'sdoc', ${T}, 'Bowl', 'Rice bowl', '[]', 500, 30, 3)`);
    const before = h.db.all(sql`select * from saved_meals`) as Record<string, unknown>[];
    h.upgrade();
    expect(h.db.all(sql`select * from saved_meals`)).toEqual(before.map((r) => ({ ...r, kind: null, expiresAt: null })));
  });

  it('upgrading a 0011 database to 0012 keeps every saved meal, unused, and the water entries', () => {
    const h = memoryDbUpTo('0011_water_entries');
    h.db.run(sql`insert into saved_meals (clientId, documentId, updatedAt, name, description, items, calories, proteinG)
      values ('a4000000-0000-4000-8000-000000000001', 'sdoc', ${T}, 'Bowl', 'Rice bowl', '[]', 500, 30)`);
    const before = h.db.all(sql`select * from saved_meals`) as Record<string, unknown>[];
    const water = h.db.all(sql`select * from water_entries`);
    h.upgradeTo('0012_saved_meal_use');
    expect(h.db.all(sql`select * from saved_meals`)).toEqual(before.map((r) => ({ ...r, lastUsedAt: null, useCount: 0 })));
    expect(h.db.all(sql`select * from water_entries`)).toEqual(water);
  });

  it('upgrading a 0010 database to 0011 keeps every meal (with its correction), op and cursor, and adds an empty water_entries', () => {
    const h = memoryDbUpTo('0010_meal_correction');
    h.db.run(sql`insert into meal_entries (clientId, documentId, updatedAt, eatenAt, localDate, slot, description, items, label, calories, proteinG, source, estimateExact, correction)
      values ('a3000000-0000-4000-8000-000000000001', 'mdoc', ${T}, ${T}, '2026-11-28', 'lunch', 'Lentil soup', '[]', null, 420, 24, 'text', 1, 'less rice')`);
    h.db.run(sql`insert into sync_state (entity, cursorUpdatedAt, cursorDocumentId, pulledAt) values ('meal_entries', ${T}, 'mdoc', ${T})`);
    h.db.run(sql`insert into outbox (entity, clientId, op, payload, attempts, status, createdAt)
      values ('meal_entries', 'a3000000-0000-4000-8000-000000000001', 'update', '{"calories":400}', 0, 'pending', ${T})`);
    const before = ['meal_entries', 'sync_state', 'outbox'].map((t) => h.db.all(sql.raw(`select * from ${t} order by rowid`)));
    h.upgrade();
    const after = ['meal_entries', 'sync_state', 'outbox'].map((t) => h.db.all(sql.raw(`select * from ${t} order by rowid`)));
    // Upgraded to the latest: 0015's photo columns come with their defaults on each meal
    expect(after).toEqual([(before[0] as Record<string, unknown>[]).map(laterMealColumns), before[1], before[2]]);
    expect(h.db.all(sql`select * from water_entries`)).toEqual([]);
  });

  it('upgrading a 0008 database (the 1.2.x APK) to 0009 keeps every meal, its label, op and cursor, with estimateExact false', () => {
    const h = memoryDbUpTo('0008_daily_steps_time_zone');
    h.db.run(sql`insert into meal_entries (clientId, documentId, updatedAt, eatenAt, localDate, slot, description, items, label, calories, proteinG, source)
      values ('a2000000-0000-4000-8000-000000000001', 'mdoc', ${T}, ${T}, '2026-11-28', 'lunch', 'Lentil soup', '[]', null, 420, 24, 'text'),
             ('a2000000-0000-4000-8000-000000000002', null, ${T}, ${T}, '2026-11-28', 'snack', 'Cereal bar', null, '{"servingSize":"1 bar","kcalPerServing":190,"proteinPerServing":10,"servingsEaten":1}', null, null, 'manual')`);
    h.db.run(sql`insert into sync_state (entity, cursorUpdatedAt, cursorDocumentId, pulledAt) values ('meal_entries', ${T}, 'mdoc', ${T})`);
    h.db.run(sql`insert into outbox (entity, clientId, op, payload, attempts, status, createdAt)
      values ('meal_entries', 'a2000000-0000-4000-8000-000000000001', 'update', '{"restaurantPortion":true}', 0, 'pending', ${T})`);
    const before = ['meal_entries', 'sync_state', 'outbox'].map((t) => h.db.all(sql.raw(`select * from ${t} order by rowid`)));
    h.upgradeTo('0009_meal_estimate_exact');
    const after = ['meal_entries', 'sync_state', 'outbox'].map((t) => h.db.all(sql.raw(`select * from ${t} order by rowid`)));
    expect(after[0]).toEqual((before[0] as Record<string, unknown>[]).map((r) => ({ ...r, estimateExact: 0 })));
    expect(after.slice(1)).toEqual(before.slice(1));
  });

  it('upgrading a 0007 database (the 1.1.0 APK) to 0008 keeps every daily_steps row, its op and cursor, with a null zone', () => {
    const h = memoryDbUpTo('0007_daily_steps');
    h.db.run(sql`insert into daily_steps (clientId, documentId, updatedAt, deletedAt, localDate, steps, source)
      values ('a7000000-0000-4000-8000-000000000001', 'sdoc', ${T}, null, '2026-11-27', 6120, 'health_connect'),
             ('a7000000-0000-4000-8000-000000000002', null, ${T}, null, '2026-11-28', 4812, 'manual')`);
    h.db.run(sql`insert into sync_state (entity, cursorUpdatedAt, cursorDocumentId, pulledAt) values ('daily_steps', ${T}, 'sdoc', ${T})`);
    h.db.run(sql`insert into outbox (entity, clientId, op, payload, attempts, status, createdAt)
      values ('daily_steps', 'a7000000-0000-4000-8000-000000000002', 'create', '{"localDate":"2026-11-28","steps":4812,"source":"manual"}', 0, 'pending', ${T})`);
    const before = ['daily_steps', 'sync_state', 'outbox'].map((t) => h.db.all(sql.raw(`select * from ${t} order by rowid`)));
    h.upgrade();
    const after = ['daily_steps', 'sync_state', 'outbox'].map((t) => h.db.all(sql.raw(`select * from ${t} order by rowid`)));
    expect(after[0]).toEqual((before[0] as Record<string, unknown>[]).map((r) => ({ ...r, timeZone: null })));
    expect(after.slice(1)).toEqual(before.slice(1));
  });

  it('upgrading the previous database to 0007 creates daily_steps and keeps every earlier row', () => {
    const h = memoryDbUpTo('0006_check_ins');
    const GYM = 'a1000000-0000-4000-8000-000000000001';
    h.db.run(sql`insert into meal_entries (clientId, documentId, updatedAt, eatenAt, localDate, slot, description, items, calories, proteinG, source)
      values ('a2000000-0000-4000-8000-000000000001', 'mdoc', ${T}, ${T}, '2026-11-28', 'lunch', 'Lentil soup', '[]', 420, 24, 'text')`);
    h.db.run(sql`insert into weight_entries (clientId, documentId, updatedAt, measuredAt, localDate, weightKg, source)
      values ('a3000000-0000-4000-8000-000000000001', 'wdoc', ${T}, ${T}, '2026-11-28', 65.4, 'manual')`);
    h.db.run(sql`insert into saved_meals (clientId, updatedAt, name, description, items, calories, proteinG)
      values ('a4000000-0000-4000-8000-000000000001', ${T}, 'Bowl', 'Rice bowl', '[]', 500, 30)`);
    h.db.run(sql`insert into day_offs (clientId, updatedAt, localDate, note) values ('a5000000-0000-4000-8000-000000000001', ${T}, '2026-11-27', 'Rest')`);
    h.db.run(sql`insert into gyms (clientId, documentId, updatedAt, name, equipment, isDefault)
      values (${GYM}, 'gdoc', ${T}, 'Northside Fitness', '{}', 1)`);
    h.db.run(sql`insert into workout_sessions
      (clientId, documentId, updatedAt, deletedAt, localDate, startedAt, endedAt, sequenceNo, planWeek, sets, cardio, notes, gymId, gymClientId)
      values (${SESSION_ID}, 'doc1', ${T}, null, '2026-11-28', ${T}, ${T}, 13, 5, '[]', '[]', null, 'gdoc', ${GYM})`);
    h.db.run(sql`insert into rekey_map (fromClientId, entity, toClientId, createdAt) values ('gym0', 'gyms', ${GYM}, ${T})`);
    h.db.run(sql`insert into incline_feedback (sessionClientId, planWeek, action, durationMin, peakInclinePct, lastChange, rating, painOverADay, recordedAt, localDate)
      values (${SESSION_ID}, 5, 'progress', 30, 4, 'time', 'easy', 0, ${T}, '2026-11-28')`);
    h.db.run(sql`insert into check_ins (clientId, documentId, updatedAt, weekOf, weekNo, stats, safety, ifThenEvents, completedAt)
      values ('a6000000-0000-4000-8000-000000000001', 'kdoc', ${T}, '2026-11-23', 2, '{}', '[]', '[{"week":2,"type":"checkIn"}]', ${T})`);
    h.db.run(sql`insert into sync_state (entity, cursorUpdatedAt, cursorDocumentId, pulledAt) values ('check_ins', ${T}, 'kdoc', ${T})`);
    h.db.run(sql`insert into outbox (entity, clientId, op, payload, attempts, status, createdAt)
      values ('check_ins', 'a6000000-0000-4000-8000-000000000001', 'update', '{"suggestionResponse":"skip"}', 0, 'pending', ${T})`);
    const tables = ['meal_entries', 'weight_entries', 'saved_meals', 'day_offs', 'gyms', 'workout_sessions', 'rekey_map', 'incline_feedback', 'check_ins', 'sync_state', 'outbox'];
    const before = tables.map((t) => h.db.all(sql.raw(`select * from ${t}`)));
    for (const rows of before) expect(rows.length).toBeGreaterThan(0);
    h.upgradeTo('0007_daily_steps');
    expect(tables.map((t) => h.db.all(sql.raw(`select * from ${t}`)))).toEqual(before);
    expect(h.db.all(sql`select * from daily_steps`)).toEqual([]);
  });

  it('PM: upgrading a main-shaped 0004 database through 0005 and 0006 keeps every row, and check_ins starts empty', () => {
    const h = memoryDbUpTo('0004_rekey_map');
    const GYM = 'a1000000-0000-4000-8000-000000000001';
    h.db.run(sql`insert into meal_entries (clientId, documentId, updatedAt, eatenAt, localDate, slot, description, items, calories, proteinG, source)
      values ('a2000000-0000-4000-8000-000000000001', 'mdoc', ${T}, ${T}, '2026-11-28', 'lunch', 'Lentil soup', '[{"name":"Lentil soup","portion":"1 bowl","calories":420,"proteinG":24}]', 420, 24, 'text')`);
    h.db.run(sql`insert into weight_entries (clientId, documentId, updatedAt, measuredAt, localDate, weightKg, source)
      values ('a3000000-0000-4000-8000-000000000001', 'wdoc', ${T}, ${T}, '2026-11-28', 65.4, 'manual')`);
    h.db.run(sql`insert into saved_meals (clientId, updatedAt, name, description, items, calories, proteinG)
      values ('a4000000-0000-4000-8000-000000000001', ${T}, 'Bowl', 'Rice bowl', '[]', 500, 30)`);
    h.db.run(sql`insert into day_offs (clientId, updatedAt, localDate, note) values ('a5000000-0000-4000-8000-000000000001', ${T}, '2026-11-27', 'Rest')`);
    h.db.run(sql`insert into gyms (clientId, documentId, updatedAt, name, equipment, isDefault)
      values (${GYM}, 'gdoc', ${T}, 'Northside Fitness', '{"treadmill":{"maxInclinePct":12}}', 1)`);
    h.db.run(sql`insert into workout_sessions
      (clientId, documentId, updatedAt, deletedAt, localDate, startedAt, endedAt, sequenceNo, planWeek, sets, cardio, notes, gymId, gymClientId)
      values (${SESSION_ID}, 'doc1', ${T}, null, '2026-11-28', ${T}, ${T}, 13, 5, '[]', '[{"kind":"incline_walk","minutes":25,"inclinePct":4,"speed":3.1}]', null, 'gdoc', ${GYM})`);
    h.db.run(sql`insert into rekey_map (fromClientId, entity, toClientId, createdAt) values ('gym0', 'gyms', ${GYM}, ${T})`);
    h.db.run(sql`insert into sync_state (entity, cursorUpdatedAt, cursorDocumentId, pulledAt) values ('gyms', ${T}, 'gdoc', ${T}), ('meal_entries', ${T}, 'mdoc', null)`);
    h.db.run(sql`insert into outbox (entity, clientId, op, payload, attempts, status, createdAt)
      values ('gyms', ${GYM}, 'update', '{"name":"Northside"}', 0, 'pending', ${T}),
             ('day_offs', 'a5000000-0000-4000-8000-000000000001', 'create', '{"localDate":"2026-11-27","note":"Rest"}', 3, 'failed', ${T})`);
    // An APK with #78 (0005) in between: the walk feedback it wrote must survive 0006 too.
    h.upgradeTo('0005_incline_feedback');
    h.db.run(sql`insert into incline_feedback (sessionClientId, planWeek, action, durationMin, peakInclinePct, lastChange, rating, painOverADay, recordedAt, localDate)
      values (${SESSION_ID}, 5, 'progress', 30, 4, 'time', 'easy', 0, ${T}, '2026-11-28')`);
    const tables = ['meal_entries', 'weight_entries', 'saved_meals', 'day_offs', 'gyms', 'workout_sessions', 'rekey_map', 'sync_state', 'outbox', 'incline_feedback'];
    const before = tables.map((t) => h.db.all(sql.raw(`select * from ${t}`)));
    for (const rows of before) expect(rows.length).toBeGreaterThan(0);
    h.upgradeTo('0006_check_ins');
    expect(tables.map((t) => h.db.all(sql.raw(`select * from ${t}`)))).toEqual(before);
    expect(h.db.all(sql`select * from check_ins`)).toEqual([]);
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
    expect(tables.map((t) => h.db.all(sql.raw(`select * from ${t}`)))).toEqual(before.map((rows, i) => (tables[i] === 'workout_sessions' ? rows.map(laterSessionColumns) : tables[i] === 'gyms' ? rows.map(laterGymColumns) : rows)));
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
    expect(h.db.all(sql`select * from workout_sessions`)).toEqual(sessions.map(laterSessionColumns));
    expect(h.db.all(sql`select * from gyms`)).toEqual(gymRows.map(laterGymColumns));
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
    expect(h.db.all(sql`select * from workout_sessions`)).toEqual([{ ...laterSessionColumns(sessions[0]), gymClientId: null }]);
    expect(h.db.all(sql`select * from gyms`)).toEqual(gymRows.map(laterGymColumns));
  });

  it('upgrading a 0001 database keeps workout_sessions rows, with gymId null', () => {
    const { db, upgrade } = phase1Db();
    const before = db.all(sql`select * from workout_sessions`);
    upgrade();
    const after = db.all<Record<string, unknown>>(sql`select * from workout_sessions`);
    expect(after).toEqual([{ ...laterSessionColumns(before[0]), gymId: null, gymClientId: null }]);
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
