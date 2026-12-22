/**
 * pauses: planned breaks (docs/contracts/pauses.md §1, server `pauses`, #981). A per-user synced
 * type with the common sync columns; column names equal the server attributes. Dates only: no
 * reason and no free text. Synced only while the server announces `pauses` (sync.ts ENTITY_FLAGS).
 * The rules (28 days, 14 back, 365 ahead, no overlap, 5 open) are checked on the phone first with
 * the shared helpers (pauses/data.ts) and again by the server.
 */
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const pauses = sqliteTable('pauses', {
  clientId: text('clientId').primaryKey(),
  documentId: text('documentId').unique(),
  updatedAt: text('updatedAt').notNull(),
  deletedAt: text('deletedAt'),
  fromDate: text('fromDate').notNull(),
  toDate: text('toDate').notNull(),
});

export type PauseRow = typeof pauses.$inferSelect;
