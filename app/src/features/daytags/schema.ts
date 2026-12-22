/**
 * day_tags: one preset tag on one day (P15, docs/contracts/day-tags.md, server `day-tags`). A
 * per-user synced type with the common sync columns; column names equal the server attributes.
 * Synced only while the server announces `dayTags` (sync.ts ENTITY_FLAGS). One live row per
 * (`localDate`, `tag`): a 409 `already_exists` is adopted (sync.ts NATURAL_KEY), and the partial
 * unique index guards it locally. The Period tag is never stored here (periodStore.ts, phone only).
 * Health data: never logged.
 */
import { sql } from 'drizzle-orm';
import { sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type { DayTag } from './tags';

export const dayTags = sqliteTable(
  'day_tags',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    localDate: text('localDate').notNull(),
    tag: text('tag').$type<DayTag>().notNull(),
  },
  (t) => [
    // One live row per day and tag; tombstones may share them.
    uniqueIndex('day_tags_localDate_tag_live_unique')
      .on(t.localDate, t.tag)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export type DayTagRow = typeof dayTags.$inferSelect;
