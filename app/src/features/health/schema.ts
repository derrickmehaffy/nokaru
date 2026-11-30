/**
 * daily_steps: a day's step total (spec §11, server `daily-steps`). A per-user synced type with
 * the common sync columns (src/data/schema.ts). Column names equal the server attributes:
 * ENTITY_FIELDS derives `fields[]` from them.
 *
 * `localDate` is the phone's own local day (PM ruling: device-local days), and `timeZone` the
 * phone's IANA zone it was counted in (server #90, migration 0008). Rows from before 0008, typed-in
 * days and rows pulled without one have a null zone; it is never backfilled or guessed. One live row per `localDate`: the server
 * keeps no uniqueness, so the app merges a clash on pull (sync.ts NATURAL_KEY, merge.ts) and the
 * partial unique index guards it locally, like day_offs.localDate.
 */
import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export type StepsOrigin = 'health_connect' | 'manual';

export const dailySteps = sqliteTable(
  'daily_steps',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    /** The phone's local day, `YYYY-MM-DD`. */
    localDate: text('localDate').notNull(),
    steps: integer('steps').notNull(),
    source: text('source').$type<StepsOrigin>().notNull(),
    /** The phone's IANA zone when the day was counted (readSteps); null when unknown. */
    timeZone: text('timeZone'),
  },
  (t) => [
    // One live row per day; tombstones may share it.
    uniqueIndex('daily_steps_localDate_live_unique')
      .on(t.localDate)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export type DailyStepsRow = typeof dailySteps.$inferSelect;
