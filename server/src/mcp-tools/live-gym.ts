import { z } from 'zod';

import { FIND_LIFT_MAX_QUERY, findLifts } from '../shared/gym/live';
import { SET_EFFORTS, SET_TAGS } from '../shared/schemas';
import { ClientIdArg, READ_SCOPE, ToolError, WRITE_SCOPE, type Ctx } from './common';

const Unit = z.enum(['lb', 'kg']);
const LiveOut = z.object({
  say: z.string(),
  status: z.enum([
    'in_workout',
    'all_done',
    'no_session',
    'saved',
    'needs_confirmation',
    'nothing_to_undo',
    'limit',
    'ended',
    'update_app',
    'sets_left',
    'already_logged',
    'on_phone',
    'add_on_phone',
    'unknown_lift',
    'already_added',
    'too_many_added',
    'already_in_workout',
    'requested',
    'rating_off',
    'nothing_to_rate',
  ]),
  current: z
    .object({
      exerciseId: z.string(),
      /** mcp-live-gym.md §2: the variant being done, when the phone sent one; `exercise` is its name. */
      variant: z.string().optional(),
      exercise: z.string().nullable(),
      setIndex: z.number(),
      warmup: z.boolean(),
      setNo: z.number().nullable(),
      setsInExercise: z.number().nullable(),
      reps: z.number().nullable(),
      weight: z.number().nullable(),
      unit: Unit,
      /** #1125: an assisted lift: `weight` is help. */
      help: z.literal(true).optional(),
    })
    .nullable(),
  next: z.object({ exerciseId: z.string(), variant: z.string().optional(), exercise: z.string().nullable(), sets: z.number(), reps: z.number().nullable(), weight: z.number().nullable(), unit: Unit, help: z.literal(true).optional() }).nullable(),
  pendingOnPhone: z.number(),
  undid: z.string().optional(),
  setsLeft: z.number().optional(),
});

const SAY_NOTE =
  'Read `say` to the user as it is: one or two sentences in their units. `pendingOnPhone` is how many commands the phone hasn’t applied yet (it applies them when the app is next open). An `exercise` of null is one the user added themselves: call it “this exercise”. `help: true` marks an assisted lift: its weight is help (a counterweight), so more is easier and progress is less help; say “help”, never “weight”, for it.';
/** mcp-voice-control.md §13 (Security on #1027): a drop tag takes a set out of the next weight's working sets. */
const EFFORT_NOTE = 'How the set felt, only if the user said so: easy, ok or hard.';
const TAG_NOTE = '`drop` only when the user said it was a drop set; `failure` only when they said they went to failure.';
const LIVE_ANNOTATIONS = { readOnlyHint: false, destructiveHint: false, idempotentHint: true } as const;
/** The live tools' audit rows: the status and the command's id, never a number or an exercise (§8). */
const audit = (args: Record<string, unknown>, data: Record<string, unknown>) => ({
  status: typeof data.status === 'string' ? data.status : undefined,
  entryId: typeof args.clientId === 'string' ? args.clientId : null,
  revertedId: typeof data.undid === 'string' ? data.undid : null,
});

const need = <T>(op: T | undefined): T => {
  if (!op) throw new ToolError('Not allowed.', 'not_allowed');
  return op;
};

/**
 * The live gym tools (docs/contracts/mcp-live-gym.md §6): voice logging into the workout open on the
 * phone. The main connector serves them at `gym: write` (mcp-one-connector.md §1); `connector: 'gym'`
 * keeps them on the gym connector too, until its cutoff (§7). There's no session id and no exercise argument: a command goes only to the open
 * session's projected set. The phone applies each command when it can, through the same code as a
 * tap; the tools never wait for it. Caps: the live ones (`caps: 'live'`, §8), every attempt counted.
 */
export const liveGymTools = () => [
  {
    name: 'workout_status',
    title: 'Workout now',
    description: `What the user is doing in the workout open in the Nokaru app now, and what's next: the exercise, the set and its planned reps and weight. If no workout is open, it says so. ${SAY_NOTE}`,
    scope: READ_SCOPE,
    connector: 'gym' as const,
    annotations: { readOnlyHint: true },
    outputSchema: LiveOut,
    handler: async (_args: Record<string, never>, ctx: Ctx) => ctx.read.liveStatus(),
  },
  {
    name: 'log_set',
    title: 'Log a set',
    description: `Logs the set the user just finished, in the workout open in the app: always the current set (there's no exercise or set argument). \`reps\` as said; \`weight\` is the set's planned weight when left out, and \`unit\` the user's. If the numbers look unlikely (far from the plan, a tenfold slip, reps outside 1–30) or repeat the last set within a minute, it saves nothing and answers \`needs_confirmation\`: ask the user, then call again with \`confirm: true\` and a new \`clientId\`. Resending the same \`clientId\` returns the first result. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    connector: 'gym' as const,
    caps: 'live' as const,
    audit,
    annotations: LIVE_ANNOTATIONS,
    inputSchema: z
      .object({
        clientId: ClientIdArg,
        reps: z.int().min(0).max(50).describe('The reps done.'),
        weight: z.number().min(0).max(2000).optional().describe('The weight lifted, if the user said one.'),
        unit: Unit.optional().describe('The weight’s unit, if the user said one.'),
        confirm: z.boolean().optional().describe('true only after the user confirmed numbers this tool asked about.'),
        effort: z.enum(SET_EFFORTS).optional().describe(EFFORT_NOTE),
        tag: z.enum(SET_TAGS).optional().describe(TAG_NOTE),
      })
      .strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string; reps: number; weight?: number; unit?: 'lb' | 'kg'; confirm?: boolean; effort?: (typeof SET_EFFORTS)[number]; tag?: (typeof SET_TAGS)[number] }, ctx: Ctx) =>
      need(ctx.write?.logSet)({ clientId: args.clientId, reps: args.reps, weight: args.weight, unit: args.unit, confirm: args.confirm, ...(args.effort ? { effort: args.effort } : {}), ...(args.tag ? { tag: args.tag } : {}) }),
  },
  {
    name: 'do_later',
    title: 'Do this lift later',
    description: `Moves the current lift's remaining sets to the end of the workout, still to do (the app's "Do later"). To skip a lift instead, use \`skip_lift\`. Resending the same \`clientId\` returns the first result. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    connector: 'gym' as const,
    caps: 'live' as const,
    audit,
    annotations: LIVE_ANNOTATIONS,
    inputSchema: z.object({ clientId: ClientIdArg }).strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string }, ctx: Ctx) => need(ctx.write?.doLater)({ clientId: args.clientId }),
  },
  {
    name: 'undo_last',
    title: 'Undo the last change',
    description: `Takes back the last set this connection logged, lift it skipped, or lift it added in the open workout, if that was in the last 10 minutes; never a set ticked in the app, a weight change, an ended workout, or an undo. Resending the same \`clientId\` returns the first result. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    connector: 'gym' as const,
    caps: 'live' as const,
    audit,
    annotations: LIVE_ANNOTATIONS,
    inputSchema: z.object({ clientId: ClientIdArg }).strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string }, ctx: Ctx) => need(ctx.write?.undoLast)({ clientId: args.clientId }),
  },
  // mcp-voice-control.md: more voice control, on the main connector only (the gym connector takes no
  // new tools before its cutoff)
  {
    name: 'start_workout',
    title: 'Start a workout',
    description: `Asks the Nokaru app to start today's planned workout, or a repeat of the last one with \`repeat: true\`. It never starts one itself: the app offers Start the next time it's opened, and the user taps it there (the readiness check stays on the phone). If a workout is already open, it says so. Resending the same \`clientId\` returns the first result. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    caps: 'live' as const,
    audit,
    annotations: LIVE_ANNOTATIONS,
    inputSchema: z.object({ clientId: ClientIdArg, repeat: z.boolean().optional().describe('true to repeat the last workout instead of the planned one.') }).strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string; repeat?: boolean }, ctx: Ctx) => need(ctx.write?.startWorkout)({ clientId: args.clientId, repeat: args.repeat }),
  },
  {
    name: 'end_workout',
    title: 'End the workout',
    description: `Ends the workout open in the app, once every working set is done; with sets left it saves nothing and answers \`sets_left\` (ending early is done in the app). It always asks first with \`needs_confirmation\`: ask the user, then call again with \`confirm: true\` and a new \`clientId\`. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    caps: 'live' as const,
    audit,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ clientId: ClientIdArg, confirm: z.boolean().optional().describe('true only after the user confirmed ending the workout.') }).strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string; confirm?: boolean }, ctx: Ctx) => need(ctx.write?.endWorkout)({ clientId: args.clientId, confirm: args.confirm }),
  },
  {
    name: 'skip_lift',
    title: 'Skip this lift',
    description: `Skips the current lift for today, before any of its working sets is logged; it counts as skipped in the user's plan. It always asks first with \`needs_confirmation\`: ask the user, then call again with \`confirm: true\` and a new \`clientId\`. \`undo_last\` takes it back. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    caps: 'live' as const,
    audit,
    annotations: LIVE_ANNOTATIONS,
    inputSchema: z.object({ clientId: ClientIdArg, confirm: z.boolean().optional().describe('true only after the user confirmed the skip.') }).strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string; confirm?: boolean }, ctx: Ctx) => need(ctx.write?.skipLift)({ clientId: args.clientId, confirm: args.confirm }),
  },
  {
    name: 'set_next_weight',
    title: 'Change the weight',
    description: `Changes the weight of the current lift's remaining working sets, as the user said it; \`unit\` is the user's when left out. If the weight looks unlikely (far from the plan, or a tenfold slip) it saves nothing and answers \`needs_confirmation\`: ask the user, then call again with \`confirm: true\` and a new \`clientId\`. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    caps: 'live' as const,
    audit,
    annotations: LIVE_ANNOTATIONS,
    inputSchema: z
      .object({
        clientId: ClientIdArg,
        weight: z.number().min(0).max(2000).describe('The new weight.'),
        unit: Unit.optional().describe('The weight’s unit, if the user said one.'),
        confirm: z.boolean().optional().describe('true only after the user confirmed a weight this tool asked about.'),
      })
      .strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string; weight: number; unit?: 'lb' | 'kg'; confirm?: boolean }, ctx: Ctx) =>
      need(ctx.write?.setNextWeight)({ clientId: args.clientId, weight: args.weight, unit: args.unit, confirm: args.confirm }),
  },
  {
    name: 'rate_set',
    title: 'Rate the last set',
    description: `Rates the last set this connection logged in the open workout ("that was hard", "that was a drop set"): \`effort\` and/or \`tag\`, each null to clear it; one left out stays as it is. Never a warm-up. If the app can't rate sets yet, or rating is off in the user's settings, it saves nothing and says so. Resending the same \`clientId\` returns the first result. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    caps: 'live' as const,
    audit,
    annotations: LIVE_ANNOTATIONS,
    inputSchema: z
      .object({
        clientId: ClientIdArg,
        effort: z.enum(SET_EFFORTS).nullable().optional().describe(`${EFFORT_NOTE} null clears it.`),
        tag: z.enum(SET_TAGS).nullable().optional().describe(`${TAG_NOTE} null clears it.`),
      })
      .strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string; effort?: (typeof SET_EFFORTS)[number] | null; tag?: (typeof SET_TAGS)[number] | null }, ctx: Ctx) =>
      need(ctx.write?.rateSet)({ clientId: args.clientId, ...(args.effort !== undefined ? { effort: args.effort } : {}), ...(args.tag !== undefined ? { tag: args.tag } : {}) }),
  },
  {
    name: 'add_lift',
    title: 'Add a lift',
    description: `Adds a lift from the Nokaru library to the end of today's open workout. \`exerciseId\` comes from \`find_lift\`. Some lifts (a barbell squat or bench, or lifts with a readiness note) are added on the phone only: it answers \`add_on_phone\`. \`undo_last\` takes it back before any set is logged. Resending the same \`clientId\` returns the first result. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    caps: 'live' as const,
    audit,
    annotations: LIVE_ANNOTATIONS,
    inputSchema: z.object({ clientId: ClientIdArg, exerciseId: z.string().min(1).max(64).describe('A lift id from find_lift.') }).strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string; exerciseId: string }, ctx: Ctx) => need(ctx.write?.addLift)({ clientId: args.clientId, exerciseId: args.exerciseId }),
  },
  {
    name: 'find_lift',
    title: 'Find a lift',
    description: 'Finds lifts in the Nokaru library by name, for `add_lift`: at most 5, each `{ exerciseId, name }`. It reads only the public library, nothing of the user’s.',
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    // mcp-voice-control.md §7: the query is never logged, so the audit row carries no entry
    audit: () => ({ entryId: null }),
    inputSchema: z.object({ query: z.string().min(1).max(FIND_LIFT_MAX_QUERY).describe('Words of the lift’s name, as the user said them.') }).strict(),
    outputSchema: z.object({ lifts: z.array(z.object({ exerciseId: z.string(), name: z.string() })) }),
    handler: async (args: { query: string }) => ({ lifts: findLifts(args.query) }),
  },
];
