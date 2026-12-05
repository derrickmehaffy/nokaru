/**
 * sleep_nights: one night's sleep totals read from Health Connect (P7, docs/contracts/sleep.md §1,
 * server `sleep-nights`). A per-user synced type with the common sync columns (src/data/schema.ts);
 * column names equal the server attributes, so ENTITY_FIELDS derives `fields[]` from them. Synced
 * only while the server announces `sleepNights` (sync.ts ENTITY_FLAGS).
 *
 * `localDate` is the wake-up date (the window 18:00 the day before to 18:00 on it, in `timeZone`).
 * One live row per `localDate`: the server answers 409 `already_exists` for a second one, which the
 * app adopts (sync.ts NATURAL_KEY), and the partial unique index guards it locally. No stages are
 * stored, only the totals. Health data: never logged.
 */
import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const sleepNights = sqliteTable(
  'sleep_nights',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    /** The wake-up date, `YYYY-MM-DD`. */
    localDate: text('localDate').notNull(),
    /** Time asleep (staged), else the block's span. */
    minutesAsleep: integer('minutesAsleep').notNull(),
    minutesInBed: integer('minutesInBed'),
    sleepStart: text('sleepStart'),
    /** True when stages gave minutesAsleep; false: the span, shown as "in bed". */
    staged: integer('staged', { mode: 'boolean' }).notNull(),
    source: text('source').$type<'health_connect'>().notNull(),
    timeZone: text('timeZone').notNull(),
  },
  (t) => [
    // One live row per night; tombstones may share it.
    uniqueIndex('sleep_nights_localDate_live_unique')
      .on(t.localDate)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export type SleepNightRowDb = typeof sleepNights.$inferSelect;
