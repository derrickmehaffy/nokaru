import { z } from 'zod';

import { ClientIdArg, READ_SCOPE, ToolError, WRITE_SCOPE, type Ctx } from './common';

const Unit = z.enum(['lb', 'kg']);
const LiveOut = z.object({
  say: z.string(),
  status: z.enum(['in_workout', 'all_done', 'no_session', 'saved', 'needs_confirmation', 'nothing_to_undo', 'limit']),
  current: z
    .object({
      exerciseId: z.string(),
      exercise: z.string().nullable(),
      setIndex: z.number(),
      warmup: z.boolean(),
      setNo: z.number().nullable(),
      setsInExercise: z.number().nullable(),
      reps: z.number().nullable(),
      weight: z.number().nullable(),
      unit: Unit,
    })
    .nullable(),
  next: z.object({ exerciseId: z.string(), exercise: z.string().nullable(), sets: z.number(), reps: z.number().nullable(), weight: z.number().nullable(), unit: Unit }).nullable(),
  pendingOnPhone: z.number(),
  undid: z.string().optional(),
});

const SAY_NOTE =
  'Read `say` to the user as it is: one or two sentences in their units. `pendingOnPhone` is how many commands the phone hasn’t applied yet (it applies them when the app is next open). An `exercise` of null is one the user added themselves: call it “this exercise”.';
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
      })
      .strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string; reps: number; weight?: number; unit?: 'lb' | 'kg'; confirm?: boolean }, ctx: Ctx) =>
      need(ctx.write?.logSet)({ clientId: args.clientId, reps: args.reps, weight: args.weight, unit: args.unit, confirm: args.confirm }),
  },
  {
    name: 'do_later',
    title: 'Do this lift later',
    description: `Moves the current lift's remaining sets to the end of the workout, still to do (the app's "Do later"). Skipping a lift is done in the app. Resending the same \`clientId\` returns the first result. ${SAY_NOTE}`,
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
    title: 'Undo the last set',
    description: `Takes back the last set this connection logged in the open workout, if it was logged in the last 10 minutes; never a set ticked in the app, and never an undo. Resending the same \`clientId\` returns the first result. ${SAY_NOTE}`,
    scope: WRITE_SCOPE,
    connector: 'gym' as const,
    caps: 'live' as const,
    audit,
    annotations: LIVE_ANNOTATIONS,
    inputSchema: z.object({ clientId: ClientIdArg }).strict(),
    outputSchema: LiveOut,
    handler: async (args: { clientId: string }, ctx: Ctx) => need(ctx.write?.undoLast)({ clientId: args.clientId }),
  },
];
