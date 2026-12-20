/**
 * kept_lifts: the lifts the user chose to keep for later sessions (lift library, docs/contracts/
 * gym.md "Kept lifts", server `kept-lifts`). A per-user synced type with the common sync columns;
 * column names equal the server attributes. Synced only while the server announces `liftLibrary`
 * (sync.ts ENTITY_FLAGS). One live row per `exerciseId`: a 409 `already_exists` is adopted (sync.ts
 * NATURAL_KEY), and the partial unique index guards it locally. No sets or weights: those follow
 * the plan's week.
 */
import { sql } from 'drizzle-orm';
import { sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const keptLifts = sqliteTable(
  'kept_lifts',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    exerciseId: text('exerciseId').notNull(),
    addedAt: text('addedAt').notNull(),
  },
  (t) => [
    // One live row per lift; tombstones may share it.
    uniqueIndex('kept_lifts_exerciseId_live_unique')
      .on(t.exerciseId)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export type KeptLiftRow = typeof keptLifts.$inferSelect;
