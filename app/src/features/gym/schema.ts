/**
 * workout_sessions (contract: docs/contracts/gym.md, `workout-sessions`).
 * Same common sync columns as every other per-user table (src/data/schema.ts).
 */
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { ActivityEnrichment, CardioBlock, SessionSuperset, SomethingHurt, WorkoutSet as SharedWorkoutSet } from '@nokaru/shared';

/** Validation is the shared contract schema (docs/contracts/gym.md); no local copy. */
export { WorkoutSessionInput } from '@nokaru/shared';

/** One logged set: weight as entered in `unit`, never converted; reps null when not done. */
export type WorkoutSet = SharedWorkoutSet;
export type WorkoutCardio = CardioBlock;

export const workoutSessions = sqliteTable(
  'workout_sessions',
  {
    clientId: text('clientId').primaryKey(),
    documentId: text('documentId').unique(),
    updatedAt: text('updatedAt').notNull(),
    deletedAt: text('deletedAt'),
    localDate: text('localDate').notNull(),
    startedAt: text('startedAt').notNull(),
    endedAt: text('endedAt'),
    sequenceNo: integer('sequenceNo').notNull(),
    planWeek: integer('planWeek').notNull(),
    sets: text('sets', { mode: 'json' }).$type<WorkoutSet[]>().notNull(),
    cardio: text('cardio', { mode: 'json' }).$type<WorkoutCardio[]>().notNull(),
    notes: text('notes'),
    /**
     * Health Connect numbers for the whole session's window (activity.md §2, v1.4.0): heart rate,
     * active calories, the apps they came from. Null until read; a later read replaces it whole.
     */
    enrichment: text('enrichment', { mode: 'json' }).$type<ActivityEnrichment>(),
    /**
     * The gym it was at: the gym's documentId once synced (a plain id, like a meal's
     * `recipe`; a dangling one is kept). Null for sessions from before My gyms.
     */
    gymId: text('gymId'),
    /**
     * Local only (LOCAL_ONLY_FIELDS, never sent or requested): the gym's clientId when
     * the session went to the server with gymId null because the gym's create had
     * failed. When that gym's create later succeeds, the session is patched with the
     * gym's documentId (refs.ts backfillRefs). Pulls never touch it.
     */
    gymClientId: text('gymClientId'),
    /**
     * The user's 0–10 "how hard overall?" (session-effort.md, 1.6; the gym review prompt writes it,
     * App 1). Sent and requested only while the server announces `sessionEffort` (sync.ts
     * FLAGGED_FIELDS); null: not rated.
     */
    effort: integer('effort'),
    /**
     * P14 phase 2 (gym-repeats.md §1): the clientId of the session this one repeats ("Do this
     * again"); null on a plan session. Written on this phone with every repeat; sent and requested
     * only while the server announces `gymRepeats` (sync.ts FLAGGED_FIELDS). Never looked up on
     * write: the source may be deleted, or not on this phone.
     */
    repeatOf: text('repeatOf'),
    /**
     * P14 phase 2: the saved routine this session came from (its clientId) and a snapshot of its
     * name, set together, never with repeatOf (gym-repeats.md §1). Routines aren't built yet: the app
     * keeps what a pull brings and writes neither. Flagged like repeatOf.
     */
    routineId: text('routineId'),
    routineName: text('routineName'),
    /**
     * The server's revision of `sets` (gym.md workout-sessions, `setsRev`): bumped by every write that
     * changes the sets (an app save, Claude's past-set tools, an undo), never by a heart-rate patch.
     * Server-owned: never sent; requested only while the server announces `setsPrecondition`.
     * Edit sets sends the one it opened on as `ifSetsRev`, so a save made on stale sets is refused
     * (409 `stale_sets`) instead of overwriting a newer change. Null: not read from the server yet.
     */
    setsRev: integer('setsRev'),
    /**
     * A custom training plan's session (training-plans.md §5): the plan's documentId, the day's key,
     * the plan's revision and the plan week it was done in. All four or none, never with repeatOf or
     * routineId. Written on this phone only from the active plan; sent and requested only while the
     * server announces `trainingPlans` (sync.ts FLAGGED_FIELDS). A session with a planId never moves
     * the built-in plan (shared isPlanSession).
     */
    planId: text('planId'),
    planDay: text('planDay'),
    planRevision: integer('planRevision'),
    planWeekNo: integer('planWeekNo'),
    /**
     * supersets.md §3 (#956): the lifts done paired this session, each group 2–3 sets' `exerciseId`s
     * (never a swapId). Null or absent: none. Sent and requested only while the server announces
     * `supersets` (sync.ts FLAGGED_FIELDS); a write without it keeps the stored groups (omit-keeps).
     */
    supersets: text('supersets', { mode: 'json' }).$type<SessionSuperset[]>(),
    /**
     * #955 (gym.md "Imported sessions"): 'strong' or 'hevy' when the session came from another app's
     * export, else null. Written once by the import (the bulk endpoint), never sent by sync (the
     * server refuses it on an ordinary write); requested only while the server announces `liftImport`.
     * An import never moves the plan or the sequence, never goes to Health Connect, and is never
     * celebrated.
     */
    importedFrom: text('importedFrom').$type<'strong' | 'hevy'>(),
    /**
     * gym.md "Slot outcomes and something hurt" (#994): the review's "Did anything hurt?" answer, or
     * null (not asked). Health data: owner-only, in export and deletion with the session, never on the
     * connector, and **never logged**. The note is the only free text; at most its length is recorded.
     */
    somethingHurt: text('somethingHurt', { mode: 'json' }).$type<SomethingHurt>(),
  },
  (t) => [
    index('workout_sessions_sequenceNo_idx').on(t.sequenceNo),
    index('workout_sessions_gymId_idx').on(t.gymId),
    index('workout_sessions_gymClientId_idx').on(t.gymClientId),
  ],
);

export type WorkoutSessionRow = typeof workoutSessions.$inferSelect;
