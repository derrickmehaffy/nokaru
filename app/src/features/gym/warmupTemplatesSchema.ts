/**
 * warmup_templates: the user's saved warm-up per lift (docs/contracts/warmup-templates.md, server
 * `warmup-templates`, #976). A per-user synced type with the common sync columns; column names equal
 * the server attributes. Synced only while the server announces `warmupTemplates` (sync.ts
 * ENTITY_FLAGS). One live row per `exerciseId`: a 409 `already_exists` is adopted (sync.ts
 * NATURAL_KEY), and the partial unique index guards it locally. `sets` is kept as the server sent it
 * and parsed with the shared schema before use (warmupTemplates.ts).
 */
import { sql } from 'drizzle-orm';
import { sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const warmupTemplates = sqliteTable(
  'warmup_templates',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    exerciseId: text('exerciseId').notNull(),
    sets: text('sets', { mode: 'json' }).$type<unknown>().notNull(),
  },
  (t) => [
    // One live row per lift; tombstones may share it.
    uniqueIndex('warmup_templates_exerciseId_live_unique')
      .on(t.exerciseId)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export type WarmupTemplateRow = typeof warmupTemplates.$inferSelect;
