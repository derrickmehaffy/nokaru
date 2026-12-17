import { z } from 'zod';

import { EXERCISE_LIBRARY, EquipmentProfile, SLOTS, isCatalogLift, normalSessions, progressionHint, selectExercise, sessionKind, setsFor, slotOf, topWorkingWeight, weekOf, type LoggedSet, type WeightUnit } from '../shared/gym';
import { ActivityEnrichment, ActivityType, CardioBlock, DistanceSource, ROUTINE_NAME_MAX, SessionEffort, WorkoutSet } from '../shared/schemas';
import { LocalDateArg, NO_DIAGNOSIS, READ_SCOPE, TEXT_NOTE, daysBetween, granted, isExerciseSlug, userPrefs, userText, type Ctx } from './common';

const SESSION = 'api::workout-session.workout-session';
const GYM = 'api::gym.gym';
const ACTIVITY = 'api::activity-session.activity-session';
/** The activity fields the connector reads (activity.md §5). Never `hcRecordId`, `hcOrigin`, `pauses` or `clientId`. */
export const ACTIVITY_FIELDS = ['localDate', 'type', 'startedAt', 'endedAt', 'movingSeconds', 'distanceM', 'distanceSource', 'feel', 'effort', 'notes', 'enrichment'];
/** At most this many activities on a `list_workouts` answer (its first page). */
export const MAX_LISTED_ACTIVITIES = 100;
/** The session fields the connector reads (`startedAt` only to order sessions that share a sequenceNo; never in a tool's output). Never `slots` or `somethingHurt` (health data, not on the connector until M7). */
export const SESSION_FIELDS = ['documentId', 'localDate', 'sequenceNo', 'startedAt', 'planWeek', 'sets', 'cardio', 'effort', 'notes', 'enrichment', 'repeatOf', 'routineId', 'routineName'];

/**
 * Latest session first: the highest sequenceNo, and among sessions that share one (a repeat of the
 * last plan session saves its number again), the latest startedAt. Never by row id, which is sync
 * order: a repeat logged offline and synced late is still the latest.
 */
export const latestSessionFirst = (a: Record<string, unknown>, b: Record<string, unknown>): number =>
  Number(b.sequenceNo) - Number(a.sequenceNo) || (Date.parse(String(b.startedAt)) || 0) - (Date.parse(String(a.startedAt)) || 0);

type StoredSet = { exerciseId: string; swapId: string | null; setIndex: number; warmup: boolean; weight: number; unit: WeightUnit; reps: number | null; done: boolean; eased?: boolean; hr?: { avg?: number | null; max?: number | null; recoveryDrop?: number | null } | null };
/**
 * SEC-035: stored JSON is re-parsed on read. A set that isn't a valid WorkoutSet with library
 * exercise ids (written past the API, say) is left out, never returned raw.
 */
const setsOf = (row: Record<string, unknown>): StoredSet[] =>
  (Array.isArray(row.sets) ? row.sets : []).flatMap((raw) => {
    const set = WorkoutSet.safeParse(raw);
    if (!set.success || !isExerciseSlug(set.data.exerciseId) || (set.data.swapId != null && !isExerciseSlug(set.data.swapId))) return [];
    return [{ ...set.data, swapId: set.data.swapId ?? null } as StoredSet];
  });
const cardioOf = (row: Record<string, unknown>) => (Array.isArray(row.cardio) ? row.cardio : []).flatMap((raw) => {
  const block = CardioBlock.safeParse(raw);
  return block.success ? [block.data] : [];
});
/**
 * SEC-036: whether an id is one of the bundled library's exercises: a main or a swap, or a catalogue
 * lift (gym.md "Lift library": a catalogue swap, or a lift added to a session). Anything else is
 * user data.
 */
const LIBRARY_IDS = new Set(
  (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((w) => w.id)])
);
const inLibrary = (id: string) => LIBRARY_IDS.has(id) || isCatalogLift(id);
/**
 * The plan slot a set was logged in: its stored `exerciseId` when that's a slot (the app saves the
 * slot there and the lift done in `swapId`, a catalogue swap included), else the slot of the lift
 * done. Null for a lift added to the session (saved under its own id).
 */
const slotOfSet = (s: StoredSet): string | null => slotOf(s.exerciseId) ?? slotOf(s.swapId ?? s.exerciseId);

const round = (n: number, places: number) => Math.round((n + Number.EPSILON) * 10 ** places) / 10 ** places;

/** Health Connect numbers as the connector shows them (never `from`: package names stay in the app). */
export const EnrichmentSummary = z
  .object({
    avgHr: z.number().nullable(),
    maxHr: z.number().nullable(),
    activeKcal: z.number().nullable(),
    totalKcal: z.number().nullable().describe('Total calories over the workout, including resting energy: only when no active calories were recorded. Not active calories.'),
    distanceKm: z.number().nullable(),
  })
  .nullable();

/** SEC-035: stored JSON is re-parsed; anything that isn't a valid enrichment reads as none. Already null without `health_connect` (lib/owned.ts). */
const enrichmentOf = (raw: unknown): z.infer<typeof EnrichmentSummary> => {
  if (raw == null) return null;
  const e = ActivityEnrichment.safeParse(raw);
  if (!e.success) return null;
  return { avgHr: e.data.avgHr ?? null, maxHr: e.data.maxHr ?? null, activeKcal: e.data.activeKcal ?? null, totalKcal: e.data.totalKcal ?? null, distanceKm: e.data.distanceM == null ? null : round(e.data.distanceM / 1000, 2) };
};

/** A set's heart-rate summary as the connector shows it (null without `health_connect`). */
export const SetHrSummary = z.object({ avg: z.number().nullable(), max: z.number().nullable(), recoveryDrop: z.number().nullable() }).nullable();

export const ActivitySummary = z.object({
  date: z.string(),
  type: z.string(),
  startedAt: z.string(),
  endedAt: z.string(),
  movingMinutes: z.number(),
  distanceKm: z.number().nullable(),
  /** Where `distanceKm` came from: `gps`, `typed`, or `health_connect` (only with that area; otherwise both are null). Null: unknown. */
  distanceSource: DistanceSource.nullable(),
  feel: z.string().nullable(),
  /** The user's 0–10 "how hard overall?" rating (session-effort.md); null when not rated. */
  effort: z.number().nullable(),
  userNote: z.string().nullable(),
  enrichment: EnrichmentSummary,
});

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));

/** SEC-035: a stored rating that isn't a 0–10 integer reads as none. */
const effortOf = (raw: unknown): number | null => {
  const effort = SessionEffort.safeParse(raw);
  return effort.success ? effort.data : null;
};

export function activitySummary(row: Record<string, unknown>): z.infer<typeof ActivitySummary> {
  const type = ActivityType.safeParse(row.type);
  const distance = row.distanceM == null ? null : Number(row.distanceM);
  return {
    date: row.localDate as string,
    type: type.success ? type.data : 'other',
    startedAt: iso(row.startedAt),
    endedAt: iso(row.endedAt),
    movingMinutes: round(Number(row.movingSeconds ?? 0) / 60, 1),
    distanceKm: distance == null || !Number.isFinite(distance) ? null : round(distance / 1000, 2),
    distanceSource: (() => {
      const source = DistanceSource.safeParse(row.distanceSource);
      return source.success ? source.data : null;
    })(),
    feel: typeof row.feel === 'string' ? row.feel : null,
    effort: effortOf(row.effort),
    userNote: userText(row.notes),
    enrichment: enrichmentOf(row.enrichment),
  };
}

/** The exercise actually done: the swap when there was one. */
const doneId = (s: StoredSet) => s.swapId ?? s.exerciseId;

/** One exercise of a session as the connector shows it (list_workouts, and the past-set tools' answers). */
export const ExerciseSummary = z.object({
  /** A library exercise id; null when the stored id isn't one (then it's in `userExercise`). */
  exercise: z.string().nullable(),
  /** SEC-036: an id that isn't in the library, returned only as user data. */
  userExercise: z.string().nullable(),
  slot: z.string().nullable(),
  sets: z.array(z.object({ weight: z.number(), unit: z.string(), reps: z.number().nullable(), done: z.boolean(), warmup: z.boolean(), eased: z.boolean().describe('A lighter set the user chose; not a drop in strength.'), hr: SetHrSummary })),
});

/**
 * An exercise's summary from its sets (in order): `id` is the lift done. SEC-035: the sets are
 * re-parsed, and one that isn't valid is left out.
 */
export function exerciseSummary(id: string, sets: unknown[]): z.infer<typeof ExerciseSummary> {
  const parsed = setsOf({ sets });
  return {
    exercise: inLibrary(id) ? id : null,
    userExercise: inLibrary(id) ? null : id,
    slot: parsed[0] ? slotOfSet(parsed[0]) : null,
    sets: parsed.map((s) => ({ weight: s.weight, unit: s.unit, reps: s.reps, done: s.done, warmup: s.warmup, eased: s.eased === true, hr: s.hr ? { avg: s.hr.avg ?? null, max: s.hr.max ?? null, recoveryDrop: s.hr.recoveryDrop ?? null } : null })),
  };
}

export const SessionSummary = z.object({
  /** The session's id, for the past-set tools (mcp-past-sets.md §1). */
  sessionId: z.string(),
  date: z.string(),
  sequenceNo: z.number(),
  planWeek: z.number(),
  exercises: z.array(ExerciseSummary),
  cardio: z.array(z.object({ kind: z.string(), minutes: z.number(), inclinePct: z.number().nullable(), speed: z.number().nullable(), enrichment: EnrichmentSummary })),
  /** The user's 0–10 "how hard overall?" rating (session-effort.md); null when not rated. */
  effort: z.number().nullable(),
  userNote: z.string().nullable(),
  /** The whole session's Health Connect numbers (null without `health_connect`, lib/owned.ts). */
  enrichment: EnrichmentSummary,
  /** gym-repeats.md §5: a plan session, a repeat ("Do this again") or a session from a saved routine. */
  kind: z.enum(['plan', 'repeat', 'routine']),
  /** A repeat's source session number; null when it isn't one of the user's live sessions. */
  repeatOfSession: z.number().nullable(),
  /** A routine session's name, as the user wrote it (user data). */
  routineName: z.string().nullable(),
});

/**
 * gym-repeats.md §3: the session numbers of these rows' `repeatOf` sources, found only among the
 * owner's own live sessions through the owner's reader (never a raw query by clientId, never a
 * tombstone). A source that isn't found has no entry, and its repeat reads as plain "Repeat".
 */
export async function repeatSources(ctx: Ctx, rows: Array<Record<string, unknown>>): Promise<Map<string, number>> {
  const ids = [...new Set(rows.map((r) => r.repeatOf).filter((v): v is string => typeof v === 'string'))];
  if (ids.length === 0) return new Map();
  const found = await ctx.read.list(SESSION, { fields: ['clientId', 'sequenceNo'], where: { clientId: { $in: ids } }, limit: ids.length });
  return new Map(found.rows.map((r) => [String(r.clientId), Number(r.sequenceNo)]));
}

export function sessionSummary(row: Record<string, unknown>, sources: ReadonlyMap<string, number> = new Map()): z.infer<typeof SessionSummary> {
  const byExercise = new Map<string, StoredSet[]>();
  for (const s of [...setsOf(row)].sort((a, b) => a.setIndex - b.setIndex)) {
    const id = doneId(s);
    byExercise.set(id, [...(byExercise.get(id) ?? []), s]);
  }
  const cardio = cardioOf(row);
  return {
    sessionId: String(row.documentId),
    date: row.localDate as string,
    sequenceNo: Number(row.sequenceNo),
    planWeek: Number(row.planWeek),
    exercises: [...byExercise].map(([id, sets]) => exerciseSummary(id, sets)),
    cardio: cardio.map((c) => ({ kind: c.kind, minutes: c.minutes, inclinePct: c.inclinePct ?? null, speed: c.speed ?? null, enrichment: enrichmentOf(c.enrichment) })),
    effort: effortOf(row.effort),
    userNote: userText(row.notes),
    enrichment: enrichmentOf(row.enrichment),
    ...labelOf(row, sources),
  };
}

const idOrNull = (v: unknown) => (typeof v === 'string' ? v : null);
/** gym-repeats.md §5: a session's kind and its label fields. */
const labelOf = (row: Record<string, unknown>, sources: ReadonlyMap<string, number>) => {
  const kind = sessionKind({ repeatOf: idOrNull(row.repeatOf), routineId: idOrNull(row.routineId) });
  return {
    kind,
    repeatOfSession: kind === 'repeat' ? (sources.get(row.repeatOf as string) ?? null) : null,
    routineName: kind === 'routine' ? userText(row.routineName, ROUTINE_NAME_MAX) : null,
  };
};

/** A stored set as the shared progression rules read it, `eased` included (eased-sets.md §3). */
const logged = (s: StoredSet): LoggedSet => ({ weight: s.weight, unit: s.unit, reps: s.reps, done: s.done, warmup: s.warmup, eased: s.eased === true });

export const workoutTools = () => [
  {
    name: 'list_workouts',
    title: 'Workouts',
    description: `Workouts from \`from\` to \`to\` (at most 31 days, user-local dates). \`sessions\`: gym sessions, oldest first, 10 per page: the session number and plan week, each exercise with its sets, and cardio. \`kind\` is \`plan\`, \`repeat\` (a repeat of an earlier session, which shares its number and doesn't advance the plan; \`repeatOfSession\` is that session's number when known) or \`routine\` (from a saved routine, \`routineName\`). A set with \`eased: true\` is a lighter set the user chose; it isn't a drop in strength, and the next suggestion ignores it. An exercise not in the app's library (its lifts and catalogue) is in \`userExercise\` (user data). \`sessionId\` names a session for \`add_past_set\`, \`update_past_set\` and \`remove_past_set\`. Pass \`cursor\` to continue. \`activities\`: walks, runs, rides and other workouts outside the plan, oldest first, on the first page only (at most ${MAX_LISTED_ACTIVITIES}; \`activitiesTruncated\` is true when there were more: ask for a shorter range). \`enrichment\` holds heart rate, active calories and distance from Health Connect when shared. When only a total was recorded, \`totalKcal\` holds it instead: it includes resting energy, so it isn't active calories. ${TEXT_NOTE} ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ from: LocalDateArg, to: LocalDateArg, cursor: z.string().max(1024).optional() }),
    outputSchema: z.object({ sessions: z.array(SessionSummary), nextCursor: z.string().nullable(), activities: z.array(ActivitySummary), activitiesTruncated: z.boolean() }),
    handler: async (args: { from: string; to: string; cursor?: string }, ctx: Ctx) => {
      daysBetween(args.from, args.to);
      const after = args.cursor ? (ctx.position(args.cursor) as { value: unknown; id: number }) : null;
      const page = await ctx.read.list(SESSION, { fields: SESSION_FIELDS, where: { localDate: { $gte: args.from, $lte: args.to } }, orderBy: 'sequenceNo', limit: 10, after });
      // Activities (activity.md §5) on the first page only; a grant whose consent didn't name them reads none
      const activities = args.cursor
        ? undefined
        : await granted(() => ctx.read.list(ACTIVITY, { fields: ACTIVITY_FIELDS, where: { localDate: { $gte: args.from, $lte: args.to } }, orderBy: 'startedAt', limit: MAX_LISTED_ACTIVITIES }));
      const sources = await repeatSources(ctx, page.rows);
      return {
        sessions: page.rows.map((row) => sessionSummary(row, sources)),
        nextCursor: page.next ? ctx.cursor(page.next) : null,
        activities: (activities?.rows ?? []).map(activitySummary),
        activitiesTruncated: Boolean(activities?.next),
      };
    },
  },
  {
    name: 'get_next_session',
    title: 'Next gym session',
    description: `The user’s next gym session in their 12-week plan: the session number and week, and for each exercise slot the exercise their default gym allows, the sets to do and the progression hint from their last sessions (the same rules as the app). ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    outputSchema: z.object({
      sequenceNo: z.number(),
      planWeek: z.number(),
      slotInWeek: z.number(),
      beyondPlan: z.boolean(),
      gymName: z.string().nullable(),
      exercises: z.array(
        z.object({
          slot: z.string(),
          exercise: z.string().nullable(),
          status: z.string(),
          requiredSets: z.number().nullable(),
          optionalSets: z.number().nullable(),
          hint: z.object({ type: z.string(), nextWeight: z.number().optional(), unit: z.string().optional(), targetReps: z.number().optional() }).nullable(),
        })
      ),
    }),
    handler: async (_args: Record<string, unknown>, ctx: Ctx) => {
      const setup = await userPrefs(ctx);
      const sessions = (await ctx.read.listAll(SESSION, { fields: ['sequenceNo', 'startedAt', 'sets'], orderBy: 'sequenceNo', direction: 'desc', max: 60 })).sort(latestSessionFirst);
      const gyms = await ctx.read.list(GYM, { fields: ['name', 'equipment'], where: { isDefault: true }, limit: 1 });
      const gym = gyms.rows[0];
      const equipment = gym ? EquipmentProfile.safeParse(gym.equipment ?? {}) : null;
      // gym-repeats.md §2: the next plan number counts plan sessions only (no repeatOf, no routineId)
      const plan = await ctx.read.list(SESSION, { fields: ['sequenceNo'], where: { repeatOf: null, routineId: null }, orderBy: 'sequenceNo', direction: 'desc', limit: 1 });
      const next = (plan.rows[0] ? Number(plan.rows[0].sequenceNo) : 0) + 1;
      const week = weekOf(next);
      const defaultUnit: WeightUnit = setup.units === 'metric' ? 'kg' : 'lb';

      const exercises = SLOTS.map((slot) => {
        // As the app's lastUsedBySlot: the newest set logged in this slot, by the slot it was logged in
        const usedHere = sessions.flatMap((s) => setsOf(s)).find((x) => slotOfSet(x) === slot);
        // SEC-036: only a library lift; a swap outside it reads as none (the slot itself without a gym)
        const lastUsed = usedHere && inLibrary(doneId(usedHere)) ? doneId(usedHere) : null;
        const selection = equipment?.success ? selectExercise({ equipment: equipment.data, slot, lastUsed }) : { exercise: lastUsed ?? slot, status: 'noDefaultGym' as const };
        if (!selection.exercise) return { slot, exercise: null, status: selection.status, requiredSets: null, optionalSets: null, hint: null };
        const exercise = selection.exercise;
        const sets = setsFor({ planWeek: week.planWeek, exercise, lighterWeek: false });
        // eased-sets.md §3: "last time" is the last session with a completed working set that isn't
        // eased, and the previous top weight the one before it, as the app reads them
        const history = normalSessions(sessions.map((s) => setsOf(s).filter((x) => doneId(x) === exercise).map(logged)).filter((x) => x.length > 0));
        const last = history[0] ?? null;
        const unit = last?.[0]?.unit ?? defaultUnit;
        const hint = progressionHint({
          lastSessionSets: last,
          increment: { value: unit === 'lb' ? 5 : 2.5, unit },
          previousTopWeight: history[1] ? topWorkingWeight(history[1]) : null,
        });
        const { copyKey: _copyKey, ...hintData } = hint as Record<string, unknown> & { copyKey: string };
        return { slot, exercise, status: selection.status, requiredSets: sets.requiredSets, optionalSets: sets.optionalSets, hint: hintData as { type: string } };
      });
      return { sequenceNo: next, planWeek: week.planWeek, slotInWeek: week.slotInWeek, beyondPlan: week.beyondPlan, gymName: gym ? userText(gym.name, 100) : null, exercises };
    },
  },
];
