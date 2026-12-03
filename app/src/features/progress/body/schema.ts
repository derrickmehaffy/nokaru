/**
 * body_measurements: one day's body measurements (P10, design 2026-12-02-p10-body-tracking §1-§2,
 * server `body-measurements`). A per-user synced type with the common sync columns; column names
 * equal the server attributes. Synced only while the server announces `bodyMeasurements`
 * (sync.ts ENTITY_FLAGS). One live row per `localDate`: a 409 `already_exists` is adopted (sync.ts
 * NATURAL_KEY), and the partial unique index guards it locally. Each value is the average of the
 * readings taken, in cm. Health data: never logged.
 */
import { sql } from 'drizzle-orm';
import { real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const bodyMeasurements = sqliteTable(
  'body_measurements',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    localDate: text('localDate').notNull(),
    measuredAt: text('measuredAt').notNull(),
    waistCm: real('waistCm'),
    hipsCm: real('hipsCm'),
    chestCm: real('chestCm'),
    armCm: real('armCm'),
    thighCm: real('thighCm'),
    armSide: text('armSide').$type<'left' | 'right'>(),
  },
  (t) => [
    // One live row per day; tombstones may share it.
    uniqueIndex('body_measurements_localDate_live_unique')
      .on(t.localDate)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export type BodyMeasurementRow = typeof bodyMeasurements.$inferSelect;
