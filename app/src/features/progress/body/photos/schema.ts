/**
 * body_photos: progress photos on this phone (P10 PR B, design §4). Local only: never synced, not
 * in ENTITY_TABLES, and no sync columns. `file` is the photo's name in the module's private folder
 * (`noBackupFilesDir/body`, 32 random hex digits + `.jpg`), never a path. The table empties with
 * every local table on every wipe, and the files go with it (data/localTables.ts). Health data:
 * never logged (S6).
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export type BodyPose = 'front' | 'side' | 'back';
export const BODY_POSES: readonly BodyPose[] = ['front', 'side', 'back'];

export const bodyPhotos = sqliteTable('body_photos', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  localDate: text('localDate').notNull(),
  pose: text('pose').$type<BodyPose>().notNull(),
  file: text('file').notNull().unique(),
});

export type BodyPhotoRow = typeof bodyPhotos.$inferSelect;
