/**
 * water_entries: one drink (docs/contracts/water.md, server `water-entries`, draft). A per-user
 * synced type with the common sync columns (src/data/schema.ts). Column names equal the server
 * attributes: ENTITY_FIELDS derives `fields[]` from them. The amount is always ml (one decimal);
 * the app shows it in the profile's unit.
 */
import { index, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const waterEntries = sqliteTable(
  'water_entries',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    /** When it was logged (ISO with offset). */
    loggedAt: text('loggedAt').notNull(),
    /** The phone's local day, `YYYY-MM-DD`. */
    localDate: text('localDate').notNull(),
    amountMl: real('amountMl').notNull(),
    source: text('source').$type<'manual'>().notNull(),
    timeZone: text('timeZone'),
  },
  (t) => [index('water_entries_localDate_idx').on(t.localDate)],
);

export type WaterEntryRow = typeof waterEntries.$inferSelect;
