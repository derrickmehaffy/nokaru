/**
 * training_plans: the user's custom training plans (docs/contracts/training-plans.md §2, server
 * `training-plans`). A per-user synced type with the common sync columns; column names equal the
 * server attributes. Synced only while the server announces `trainingPlans` (sync.ts ENTITY_FLAGS).
 *
 * The web and the phone's editor (planEditor.ts, training-plans.md §7a) build and edit plans; an
 * edit sends `days` whole, so a row this build can't parse whole is never offered for editing. The plan's content (`days`, `lighterWeeks`, `weekSets`, `weekdays`) is kept
 * as the server sent it and parsed with the shared schemas before use (trainingPlans.ts), so a row
 * this build can't read is never run. `revision` is the server's: read, never sent.
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const trainingPlans = sqliteTable('training_plans', {
  clientId: text('clientId').primaryKey(),
  documentId: text('documentId').unique(),
  updatedAt: text('updatedAt').notNull(),
  deletedAt: text('deletedAt'),
  name: text('name').notNull(),
  source: text('source').notNull(),
  templateId: text('templateId'),
  weeks: integer('weeks').notNull(),
  days: text('days', { mode: 'json' }).$type<unknown>().notNull(),
  weekdays: text('weekdays', { mode: 'json' }).$type<unknown>(),
  lighterWeeks: text('lighterWeeks', { mode: 'json' }).$type<unknown>().notNull(),
  weekSets: text('weekSets', { mode: 'json' }).$type<unknown>().notNull(),
  /** plan-week-values.md §2: the plan's lighter-week load (50–95), or null; synced only with app-config planWeekReps. */
  lighterLoadPct: integer('lighterLoadPct'),
  active: integer('active', { mode: 'boolean' }).notNull(),
  revision: integer('revision').notNull(),
});

export type TrainingPlanRow = typeof trainingPlans.$inferSelect;
