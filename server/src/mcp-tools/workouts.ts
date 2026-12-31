import { z } from 'zod';

import { EXERCISE_LIBRARY, EquipmentProfile, SLOTS, canDo, exerciseLoad, isCatalogLift, dropsOnLighterWeek, emptyBarWeight, lighterLoadOf, normalSessions, progressionHint, progressionHintFor, planGroupOf, repsInWeek, selectExercise, sessionKind, setsFor, setsInWeek, slotOf, topWorkingWeight, weekOf, type LoggedSet, type WeightUnit } from '../shared/gym';
import { activePlanOf, planPositionOf } from './plans';
import { kgToLb, lbToKg } from '../shared/units';

const convertWeight = (weight: number, from: WeightUnit, to: WeightUnit): number => (from === to ? weight : to === 'lb' ? kgToLb(weight) : lbToKg(weight));
import { ActivityEnrichment, ActivityType, CARDIO_SPEED_UNITS, CardioBlock, DistanceSource, ROUTINE_NAME_MAX, SESSION_SUPERSETS_MAX, SET_EFFORTS, SET_TAGS, SessionEffort, WorkoutSet, pruneSupersets, supersetGroupOf } from '../shared/schemas';
import { LocalDateArg, NO_DIAGNOSIS, READ_SCOPE, TEXT_NOTE, daysBetween, granted, isExerciseSlug, userPrefs, userText, type Ctx } from './common';

const SESSION = 'api::workout-session.workout-session';
const GYM = 'api::gym.gym';
const ACTIVITY = 'api::activity-session.activity-session';
/** The activity fields the connector reads (activity.md §5). Never `hcRecordId`, `hcOrigin`, `pauses` or `clientId`. */

/** #1125: an assisted lift's weight is help (a counterweight): marked so Claude says help, never weight. */
/** #1125: the descriptions' line on assisted lifts. */
export const HELP_NOTE = 'An exercise with `help: true` is an assisted lift: its weight is help (a counterweight), so more is easier, progress is less help and the best is the least help; say “help”, never “weight”, for it.';
const helpMark = (exerciseId: string | null): { help?: true } => (exerciseId && exerciseLoad(exerciseId) === 'assisted' ? { help: true } : {});
export const ACTIVITY_FIELDS = ['localDate', 'type', 'startedAt', 'endedAt', 'movingSeconds', 'distanceM', 'distanceSource', 'feel', 'effort', 'notes', 'enrichment'];
/** At most this many activities on a `list_workouts` answer (its first page). */
export const MAX_LISTED_ACTIVITIES = 100;
/** The session fields the connector reads (`startedAt` only to order sessions that share a sequenceNo; never in a tool's output). Never `slots` or `somethingHurt` (health data, not on the connector until M7). */
export const SESSION_FIELDS = ['documentId', 'planId', 'localDate', 'sequenceNo', 'startedAt', 'planWeek', 'sets', 'cardio', 'effort', 'notes', 'enrichment', 'repeatOf', 'routineId', 'routineName', 'importedFrom', 'supersets'];

/**
 * Latest session first: the highest sequenceNo, and among sessions that share one (a repeat of the
 * last plan session saves its number again), the latest startedAt. Never by row id, which is sync
 * order: a repeat logged offline and synced late is still the latest.
 */
export const latestSessionFirst = (a: Record<string, unknown>, b: Record<string, unknown>): number =>
  // gym.md "Imported sessions": Nokaru sessions first, then imports (placeholder sequenceNo 1) by startedAt
  Number(a.importedFrom != null) - Number(b.importedFrom != null) ||
  (a.importedFrom != null ? 0 : Number(b.sequenceNo) - Number(a.sequenceNo)) ||
  (Date.parse(String(b.startedAt)) || 0) - (Date.parse(String(a.startedAt)) || 0);

type StoredSet = { exerciseId: string; swapId: string | null; setIndex: number; warmup: boolean; weight: number; unit: WeightUnit; reps: number | null; done: boolean; eased?: boolean; effort?: unknown; tag?: unknown; hr?: { avg?: number | null; max?: number | null; recoveryDrop?: number | null } | null };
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
  sets: z.array(z.object({ weight: z.number(), unit: z.string(), reps: z.number().nullable(), done: z.boolean(), warmup: z.boolean(), eased: z.boolean().describe('A lighter set (the user’s choice, or a scheduled lighter week); not a drop in strength.'), effort: z.enum(SET_EFFORTS).nullable().describe('How the set felt, when the user rated it (#950).'), tag: z.enum(SET_TAGS).nullable().describe('A drop set, or a set taken to failure (#950).'), hr: SetHrSummary })),
  /** supersets.md §5: the same number for lifts done as a superset in this session; null when not grouped. */
  group: z.int().min(1).max(SESSION_SUPERSETS_MAX).nullable(),
  /** #1125: an assisted lift: each set's weight is help (more is easier). */
  help: z.literal(true).optional(),
});

/**
 * An exercise's summary from its sets (in order): `id` is the lift done. SEC-035: the sets are
 * re-parsed, and one that isn't valid is left out.
 */
export function exerciseSummary(id: string, sets: unknown[], groups: ReadonlyMap<string, number> = new Map()): z.infer<typeof ExerciseSummary> {
  const parsed = setsOf({ sets });
  return {
    exercise: inLibrary(id) ? id : null,
    userExercise: inLibrary(id) ? null : id,
    slot: parsed[0] ? slotOfSet(parsed[0]) : null,
    sets: parsed.map((s) => ({ weight: s.weight, unit: s.unit, reps: s.reps, done: s.done, warmup: s.warmup, eased: s.eased === true, effort: setEffortOf(s.effort), tag: tagOf(s.tag), hr: s.hr ? { avg: s.hr.avg ?? null, max: s.hr.max ?? null, recoveryDrop: s.hr.recoveryDrop ?? null } : null })),
    // supersets.md §5 (Security on #1056): built here from the pruned groups by the set's exerciseId, never echoed
    group: (parsed[0] && groups.get(parsed[0].exerciseId)) ?? null,
    ...(inLibrary(id) ? helpMark(id) : {}),
  };
}

export const SessionSummary = z.object({
  /** The session's id, for the past-set tools (mcp-past-sets.md §1). */
  sessionId: z.string(),
  date: z.string(),
  sequenceNo: z.number(),
  planWeek: z.number(),
  exercises: z.array(ExerciseSummary),
  cardio: z.array(z.object({ kind: z.string(), minutes: z.number(), inclinePct: z.number().nullable(), speed: z.number().nullable(), speedUnit: z.enum(CARDIO_SPEED_UNITS).nullable().describe('The unit speed is in; null when unknown.'), enrichment: EnrichmentSummary })),
  /** The user's 0–10 "how hard overall?" rating (session-effort.md); null when not rated. */
  effort: z.number().nullable(),
  userNote: z.string().nullable(),
  /** The whole session's Health Connect numbers (null without `health_connect`, lib/owned.ts). */
  enrichment: EnrichmentSummary,
  /** gym-repeats.md §5: a plan session, a repeat ("Do this again") or a session from a saved routine. */
  /** gym-repeats.md §5, training-plans.md §8: `custom` is a session done on the user's own plan. */
  kind: z.enum(['plan', 'repeat', 'routine', 'custom']),
  /** A repeat's source session number; null when it isn't one of the user's live sessions. */
  repeatOfSession: z.number().nullable(),
  /** A routine session's name, as the user wrote it (user data). */
  routineName: z.string().nullable(),
  /** gym.md "Imported sessions": the app it was imported from, or null for a Nokaru session. */
  importedFrom: z.enum(['strong', 'hevy']).nullable(),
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
  // supersets.md §5: the stored groups, pruned against the sets (SEC-035: anything invalid is dropped)
  const groups = supersetGroupOf(pruneSupersets(row.supersets, setsOf(row)));
  return {
    sessionId: String(row.documentId),
    date: row.localDate as string,
    sequenceNo: Number(row.sequenceNo),
    planWeek: Number(row.planWeek),
    exercises: [...byExercise].map(([id, sets]) => exerciseSummary(id, sets, groups)),
    cardio: cardio.map((c) => ({ kind: c.kind, minutes: c.minutes, inclinePct: c.inclinePct ?? null, speed: c.speed ?? null, speedUnit: c.speedUnit ?? null, enrichment: enrichmentOf(c.enrichment) })),
    effort: effortOf(row.effort),
    userNote: userText(row.notes),
    enrichment: enrichmentOf(row.enrichment),
    ...labelOf(row, sources),
    importedFrom: row.importedFrom === 'strong' || row.importedFrom === 'hevy' ? row.importedFrom : null,
  };
}

const idOrNull = (v: unknown) => (typeof v === 'string' ? v : null);
/** gym-repeats.md §5: a session's kind and its label fields. */
const labelOf = (row: Record<string, unknown>, sources: ReadonlyMap<string, number>) => {
  // training-plans.md §8 (QA 3 on #833): a custom-plan session isn't the built-in plan's
  const kind: 'plan' | 'repeat' | 'routine' | 'custom' = idOrNull(row.planId) !== null ? 'custom' : sessionKind({ repeatOf: idOrNull(row.repeatOf), routineId: idOrNull(row.routineId) });
  return {
    kind,
    repeatOfSession: kind === 'repeat' ? (sources.get(row.repeatOf as string) ?? null) : null,
    routineName: kind === 'routine' ? userText(row.routineName, ROUTINE_NAME_MAX) : null,
  };
};

/** #950: a stored set's effort and tag, re-read (anything off the lists is null). */
const setEffortOf = (v: unknown) => ((SET_EFFORTS as readonly unknown[]).includes(v) ? (v as (typeof SET_EFFORTS)[number]) : null);
const tagOf = (v: unknown) => ((SET_TAGS as readonly unknown[]).includes(v) ? (v as (typeof SET_TAGS)[number]) : null);

/** A stored set as the shared progression rules read it, `eased`, `effort` and `tag` included (eased-sets.md §3, #950). */
const logged = (s: StoredSet): LoggedSet => ({ weight: s.weight, unit: s.unit, reps: s.reps, done: s.done, warmup: s.warmup, eased: s.eased === true, effort: setEffortOf(s.effort), tag: tagOf(s.tag) });

export const workoutTools = () => [
  {
    name: 'list_workouts',
    title: 'Workouts',
    description: `Workouts from \`from\` to \`to\` (at most 31 days, user-local dates). \`sessions\`: gym sessions, oldest first, 10 per page: the session number and plan week, each exercise with its sets, and cardio. \`kind\` is \`plan\` (Nokaru's built-in plan), \`custom\` (the user's own training plan), \`repeat\` (a repeat of an earlier session, which shares its number and doesn't advance the plan; \`repeatOfSession\` is that session's number when known) or \`routine\` (from a saved routine, \`routineName\`). A set with \`eased: true\` is a lighter set the user chose; it isn't a drop in strength, and the next suggestion ignores it. ${HELP_NOTE} An exercise not in the app's library (its lifts and catalogue) is in \`userExercise\` (user data). \`sessionId\` names a session for \`add_past_set\`, \`update_past_set\` and \`remove_past_set\`. Pass \`cursor\` to continue. \`activities\`: walks, runs, rides and other workouts outside the plan, oldest first, on the first page only (at most ${MAX_LISTED_ACTIVITIES}; \`activitiesTruncated\` is true when there were more: ask for a shorter range). \`enrichment\` holds heart rate, active calories and distance from Health Connect when shared. When only a total was recorded, \`totalKcal\` holds it instead: it includes resting energy, so it isn't active calories. ${TEXT_NOTE} ${NO_DIAGNOSIS}`,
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
    description: `The user’s next gym session: in their own training plan when one is active (\`plan\` is set: the plan’s week and the next day, \`userPlanName\` and \`userDayName\` being names the user typed; each exercise is the plan’s lift, \`slot\` null, \`status\` \`missing\` when their default gym can’t do it), otherwise in Nokaru’s 12-week plan (each slot with the exercise their default gym allows). Both give the sets to do and the progression hint from their last sessions (the same rules as the app). It describes the next session to start: a workout already open on the phone keeps its own sets. ${HELP_NOTE} ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    outputSchema: z.object({
      sequenceNo: z.number(),
      planWeek: z.number(),
      slotInWeek: z.number(),
      beyondPlan: z.boolean(),
      gymName: z.string().nullable(),
      /** training-plans.md §8: set when a custom plan is active; names are user text. */
      plan: z.object({ userPlanName: z.string().nullable(), userDayName: z.string().nullable(), week: z.number() }).optional(),
      exercises: z.array(
        z.object({
          /** A built-in slot; null on a custom plan's lift. */
          slot: z.string().nullable(),
          exercise: z.string().nullable(),
          status: z.string(),
          requiredSets: z.number().nullable(),
          optionalSets: z.number().nullable(),
          hint: z.object({ type: z.string(), nextWeight: z.number().optional(), unit: z.string().optional(), targetReps: z.number().optional() }).nullable(),
          /** supersets.md §5: the same number for lifts done as a superset; null when not grouped. */
          group: z.int().min(1).max(7).nullable(),
          /** plan-week-values.md §4: a scheduled lighter week (fewer sets, and for some lifts less weight). */
          lighter: z.literal(true).optional(),
          /** #1125: an assisted lift: the hint's weight is help (more is easier). */
          help: z.literal(true).optional(),
        })
      ),
    }),
    handler: async (_args: Record<string, unknown>, ctx: Ctx) => {
      const setup = await userPrefs(ctx);
      // gym.md "Imported sessions": "last time" is the latest Nokaru session with the lift, falling back to
      // the latest import only when none has it, so the imports are read on their own, newest first
      const own = await ctx.read.listAll(SESSION, { fields: ['sequenceNo', 'startedAt', 'sets', 'importedFrom', 'planId', 'planWeekNo'], where: { importedFrom: null }, orderBy: 'sequenceNo', direction: 'desc', max: 60 });
      const imported = await ctx.read.listAll(SESSION, { fields: ['sequenceNo', 'startedAt', 'sets', 'importedFrom'], where: { importedFrom: { $notNull: true } }, orderBy: 'startedAt', direction: 'desc', max: 60 });
      const sessions = [...own, ...imported].sort(latestSessionFirst);
      const gyms = await ctx.read.list(GYM, { fields: ['name', 'equipment'], where: { isDefault: true }, limit: 1 });
      const gym = gyms.rows[0];
      const equipment = gym ? EquipmentProfile.safeParse(gym.equipment ?? {}) : null;
      // gym-repeats.md §2, training-plans.md §5: the next built-in number counts built-in sessions
      // only (no repeatOf, no routineId, no planId)
      // …and never an import (gym.md "Imported sessions": placeholders that never count)
      const plan = await ctx.read.list(SESSION, { fields: ['sequenceNo'], where: { repeatOf: null, routineId: null, planId: null, importedFrom: null }, orderBy: 'sequenceNo', direction: 'desc', limit: 1 });
      const highest = plan.rows[0] ? Number(plan.rows[0].sequenceNo) : 0;
      const next = highest + 1;
      const week = weekOf(next);
      const defaultUnit: WeightUnit = setup.units === 'metric' ? 'kg' : 'lb';
      /** The lift's history by the lift done, newest first, as the app reads it (eased-sets.md §3). */
      const historyOf = (exercise: string) => normalSessions(sessions.map((s) => setsOf(s).filter((x) => doneId(x) === exercise).map(logged)).filter((x) => x.length > 0));
      const increment = (unit: WeightUnit) => ({ value: unit === 'lb' ? 5 : 2.5, unit });

      // training-plans.md §8: the active custom plan's next day, when there is one
      const custom = await activePlanOf(ctx);
      if (custom) {
        const at = await planPositionOf(ctx, custom);
        const groups = planGroupOf(at.day);
        // plan-week-values.md §2: a scheduled lighter week (the week past the plan's end reads as its last)
        const lighterWeek = custom.lighterWeeks.includes(Math.min(at.week, custom.weeks));
        // §2a: the plan week of the last full session on this plan with the lift (none: today's rule)
        const lastFullWeekOf = (exercise: string): number | null => {
          const row = sessions.find((s) => s.planId === custom.documentId && setsOf(s).some((x) => doneId(x) === exercise && x.done && !x.warmup && x.eased !== true));
          const week = Number(row?.planWeekNo);
          return Number.isInteger(week) && week >= 1 ? week : null;
        };
        const exercises = at.day.lifts.map((lift) => {
          const status = equipment?.success ? (canDo(equipment.data, lift.exerciseId) ? 'main' : 'missing') : 'noDefaultGym';
          const sets = setsInWeek(custom, lift, at.week);
          const history = historyOf(lift.exerciseId);
          const last = history[0] ?? null;
          const unit = last?.[0]?.unit ?? defaultUnit;
          let hint: Record<string, unknown> | null = null;
          // plan-week-values.md §1: this week's reps; §2: the drop only on a scheduled lighter week, for a lift that drops
          const reps = repsInWeek(custom, lift, at.week);
          const pct = lighterWeek && dropsOnLighterWeek(lift) ? lighterLoadOf(custom, lift) : null;
          const fullWeek = lastFullWeekOf(lift.exerciseId);
          const previous = fullWeek !== null ? repsInWeek(custom, lift, fullWeek) : null;
          if (lift.progression !== 'none') {
            // §6: the plan lift's rep range; `reps` never suggests weight (the body-weight rule)
            const raw = progressionHintFor({
              lastSessionSets: last,
              increment: increment(unit),
              // #1125: the previous top by the lift's load (an assisted lift's is its least help)
              previousTopWeight: history[1] ? topWorkingWeight(history[1], exerciseLoad(lift.exerciseId)) : null,
              load: lift.progression === 'reps' ? 'bodyweight' : exerciseLoad(lift.exerciseId),
              repRange: { min: reps.repMin, max: reps.repMax },
              ...(previous ? { previousRange: { min: previous.repMin, max: previous.repMax } } : {}),
              // §2 (#1155): a barbell lift's lighter week never drops below the empty bar
              ...(pct !== null ? { lighterPct: pct, floor: emptyBarWeight(lift.exerciseId, unit) } : {}),
            });
            const { copyKey: _copyKey, ...hintData } = raw as Record<string, unknown> & { copyKey: string };
            hint = hintData;
            // §6: the plan's start weight, only with no history, in the user's unit
            if (!last && lift.startWeight) hint = { ...hint, nextWeight: Math.round(convertWeight(lift.startWeight.weight, lift.startWeight.unit, defaultUnit) * 10) / 10, unit: defaultUnit };
          }
          return { slot: null, exercise: lift.exerciseId, status, requiredSets: sets.requiredSets, optionalSets: sets.optionalSets, hint: hint as { type: string } | null, group: groups.get(lift.key) ?? null, ...(lighterWeek ? { lighter: true } : {}), ...helpMark(lift.exerciseId) };
        });
        // §5: a custom-plan session takes the highest built-in number (1 before any), as a repeat does
        const taken = weekOf(Math.max(1, highest));
        return {
          sequenceNo: Math.max(1, highest),
          planWeek: taken.planWeek,
          slotInWeek: at.dayIndex + 1,
          beyondPlan: at.beyondPlan,
          gymName: gym ? userText(gym.name, 100) : null,
          plan: { userPlanName: custom.userPlanName, userDayName: userText(at.day.name, 40), week: at.week },
          exercises,
        };
      }

      const exercises = SLOTS.map((slot) => {
        // As the app's lastUsedBySlot: the newest set logged in this slot, by the slot it was logged in
        const usedHere = sessions.flatMap((s) => setsOf(s)).find((x) => slotOfSet(x) === slot);
        // SEC-036: only a library lift; a swap outside it reads as none (the slot itself without a gym)
        const lastUsed = usedHere && inLibrary(doneId(usedHere)) ? doneId(usedHere) : null;
        const selection = equipment?.success ? selectExercise({ equipment: equipment.data, slot, lastUsed }) : { exercise: lastUsed ?? slot, status: 'noDefaultGym' as const };
        if (!selection.exercise) return { slot, exercise: null, status: selection.status, requiredSets: null, optionalSets: null, hint: null, group: null };
        const exercise = selection.exercise;
        const sets = setsFor({ planWeek: week.planWeek, exercise, lighterWeek: false });
        // eased-sets.md §3: "last time" is the last session with a completed working set that isn't
        // eased, and the previous top weight the one before it, as the app reads them
        const history = historyOf(exercise);
        const last = history[0] ?? null;
        const unit = last?.[0]?.unit ?? defaultUnit;
        // #1125: the lift's load, as the app passes it: an assisted lift takes help off, never adds it
        const load = exerciseLoad(exercise);
        const hint = progressionHint({
          lastSessionSets: last,
          increment: increment(unit),
          previousTopWeight: history[1] ? topWorkingWeight(history[1], load) : null,
          load,
        });
        const { copyKey: _copyKey, ...hintData } = hint as Record<string, unknown> & { copyKey: string };
        // supersets.md §3: the built-in plan is never grouped
        return { slot, exercise, status: selection.status, requiredSets: sets.requiredSets, optionalSets: sets.optionalSets, hint: hintData as { type: string }, group: null, ...helpMark(exercise) };
      });
      return { sequenceNo: next, planWeek: week.planWeek, slotInWeek: week.slotInWeek, beyondPlan: week.beyondPlan, gymName: gym ? userText(gym.name, 100) : null, exercises };
    },
  },
];
