/**
 * activity_sessions: an ad-hoc workout (docs/contracts/activity.md §1, server `activity-sessions`,
 * 1.4.0). A per-user synced type with the common sync columns. Column names equal the server's
 * attributes (ENTITY_FIELDS derives `fields[]` from them). Distance is always metres; `pauses` and
 * `enrichment` are JSON.
 */
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { ActivityType } from './timer';

export interface PauseIso {
  from: string;
  to: string;
}

/** Health Connect numbers for the workout's window (§2): shown with their source app. */
export interface ActivityEnrichment {
  avgHr: number | null;
  maxHr: number | null;
  activeKcal: number | null;
  /** Total calories, resting included (#496): only when activeKcal is null. Absent on older rows. */
  totalKcal?: number | null;
  distanceM: number | null;
  from: string[];
  readAt: string;
}

export const activitySessions = sqliteTable(
  'activity_sessions',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    /** The phone's local day the workout started on, `YYYY-MM-DD`. */
    localDate: text('localDate').notNull(),
    type: text('type').$type<ActivityType>().notNull(),
    startedAt: text('startedAt').notNull(),
    endedAt: text('endedAt').notNull(),
    movingSeconds: integer('movingSeconds').notNull(),
    pauses: text('pauses', { mode: 'json' }).$type<PauseIso[]>().notNull(),
    distanceM: real('distanceM'),
    /** What `distanceM` came from (activity.md §1a, 1.6): sent only while the server announces `gpsDistance`. */
    distanceSource: text('distanceSource').$type<'gps' | 'health_connect' | 'typed'>(),
    feel: text('feel').$type<'easy' | 'ok' | 'hard'>(),
    notes: text('notes'),
    source: text('source').$type<'nokaru' | 'health_connect'>().notNull(),
    hcRecordId: text('hcRecordId'),
    hcOrigin: text('hcOrigin'),
    enrichment: text('enrichment', { mode: 'json' }).$type<ActivityEnrichment>(),
    timeZone: text('timeZone'),
    /** The user's 0–10 "how hard overall?" (session-effort.md, 1.6); null: not rated. */
    effort: integer('effort'),
  },
  (t) => [index('activity_sessions_localDate_idx').on(t.localDate), index('activity_sessions_hcRecordId_idx').on(t.hcRecordId)],
);

export type ActivitySessionRow = typeof activitySessions.$inferSelect;
