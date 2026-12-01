/**
 * incline_feedback: how each bonus incline walk went (plan I2, open question 2). Device-only:
 * the rating and the next-day pain answer aren't in the contract, so this table is never in
 * the sync entity map, never gets an outbox op, and is emptied with the account's other tables
 * (wipeTables reads every table from the database). On another device the incline state falls
 * back to the last synced `incline_walk` block (incline.ts).
 *
 * One row per walk, keyed by its workout session's clientId. The state columns are the state
 * this walk was planned from (inclineStep's result), not what a capped treadmill allowed.
 */
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { InclineChange, InclineStep, WalkRating } from '@nokaru/shared';

export type InclineAction = InclineStep['action'];

export const inclineFeedback = sqliteTable(
  'incline_feedback',
  {
    sessionClientId: text('sessionClientId').primaryKey(),
    /** The plan week the walk was in ("one change a week"). */
    planWeek: integer('planWeek').notNull(),
    /** What inclineStep did for this walk: a `progress` or `stepBack` is the week's change. */
    action: text('action').$type<InclineAction>().notNull(),
    durationMin: integer('durationMin').notNull(),
    peakInclinePct: integer('peakInclinePct').notNull(),
    lastChange: text('lastChange').$type<InclineChange | null>(),
    rating: text('rating').$type<WalkRating | null>(),
    /** Asked at the next walk; null until answered. */
    painOverADay: integer('painOverADay', { mode: 'boolean' }),
    recordedAt: text('recordedAt').notNull(),
    /**
     * The walk's date in the profile's zone (YYYY-MM-DD, profileToday at save). The newest `progress` or
     * `stepBack` row's localDate is inclineStep's `lastChangeDate` (7 days between steps up).
     */
    localDate: text('localDate').notNull(),
  },
  (t) => [index('incline_feedback_recordedAt_idx').on(t.recordedAt)],
);

export type InclineFeedbackRow = typeof inclineFeedback.$inferSelect;
