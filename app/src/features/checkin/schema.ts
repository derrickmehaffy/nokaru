/**
 * check_ins: the weekly check-ins (spec §8.4–8.6, server S-CI2 `check-ins`). A per-user synced
 * type with the common sync columns (src/data/schema.ts). Column names equal the server
 * attributes: ENTITY_FIELDS derives `fields[]` from them.
 *
 * One live row per `weekOf` (a Monday): the server keeps no uniqueness, so the app merges a
 * clash on pull (sync.ts NATURAL_KEY, merge.ts) and the partial unique index guards it locally,
 * like day_offs.localDate. JSON columns are nullable: the server's `json` attributes are, and a
 * pulled null must not fail the pull (the readers treat null as empty).
 *
 * Type-only imports from @nokaru/shared, so drizzle-kit can still read this file.
 */
import type { IfThenEventRecord } from '@nokaru/shared';
import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export type AdjustmentResponse = 'accepted' | 'declined' | 'later';
export interface StepsChange {
  action: string;
  from: number;
  to: number;
  undone: boolean;
}

export const checkIns = sqliteTable(
  'check_ins',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    /** The check-in's Monday, `YYYY-MM-DD`. */
    weekOf: text('weekOf').notNull(),
    weekNo: integer('weekNo').notNull(),
    stats: text('stats', { mode: 'json' }).$type<Record<string, unknown> | null>(),
    /** The safety message keys shown. */
    safety: text('safety', { mode: 'json' }).$type<string[] | null>(),
    suggestion: text('suggestion', { mode: 'json' }).$type<Record<string, unknown> | null>(),
    suggestionResponse: text('suggestionResponse'),
    /** The if-then events recorded this week, in order (replayed through the shared ifThenReduce). */
    ifThenEvents: text('ifThenEvents', { mode: 'json' }).$type<IfThenEventRecord[] | null>(),
    adjustmentOffered: text('adjustmentOffered', { mode: 'json' }).$type<Record<string, unknown> | null>(),
    /** An accepted fast +200 that was undone is stored as null (inputs.ts PastCheckIn). */
    adjustmentResponse: text('adjustmentResponse').$type<AdjustmentResponse | null>(),
    stepsChange: text('stepsChange', { mode: 'json' }).$type<StepsChange | null>(),
    /** ISO-8601; null while opened but not completed. */
    completedAt: text('completedAt'),
  },
  (t) => [
    // One live check-in per week; tombstones may share it.
    uniqueIndex('check_ins_weekOf_live_unique')
      .on(t.weekOf)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export type CheckInRow = typeof checkIns.$inferSelect;
