import { z } from 'zod';

import type { PastSetAnswer } from '../lib/owned';
import { SET_EFFORTS, SET_TAGS } from '../shared/schemas';
import { ClientIdArg, LocalDateArg, ToolError, WRITE_SCOPE, type Ctx } from './common';
import { ExerciseSummary, exerciseSummary } from './workouts';

const Unit = z.enum(['lb', 'kg']);
/** #950 (gym.md "Set effort and tags"): only when the user said how the set felt. */
const Effort = z.enum(SET_EFFORTS).describe('How the set felt, when the user said: easy, ok or hard.');
const Tag = z.enum(SET_TAGS).describe('drop (a drop set) or failure (taken to failure), when the user said.');

const PastSetOut = z.object({
  say: z.string(),
  status: z.enum(['saved', 'needs_confirmation']),
  sessionId: z.string(),
  date: z.string(),
  exercise: ExerciseSummary,
});

/** gym.md's weight row, in every tool's description (mcp-past-sets.md §1). */
const WEIGHT_NOTE =
  'Weight as the app logs it: for a two-dumbbell lift the weight of ONE dumbbell; for a barbell the total including the bar; for a stack machine the pin; for a plate-loaded machine the total with the sled, or the plates only when the sled is unknown. `unit` is the neighbouring set’s when left out.';
const TARGET_NOTE =
  'The session is `sessionId` from list_workouts, or `date` when the user had one session that day. `exercise` is the exercise’s `exercise` or `userExercise` from list_workouts. `set` counts that exercise’s working sets from 1 in list_workouts’ order (`warmup: true` counts its warm-ups instead). Only a finished session of the last 30 days.';
const CONFIRM_NOTE = 'Read `say` to the user. On `needs_confirmation` nothing was saved: ask the user, then call again with `confirm: true` and a new `clientId`. Resending the same `clientId` returns the first result. The phone shows the change after its next sync.';
const ANNOTATIONS = { readOnlyHint: false, destructiveHint: true, idempotentHint: true } as const;
/** The audit row: the status and the call's id, never a number or an exercise. */
const audit = (args: Record<string, unknown>, data: Record<string, unknown>) => ({
  status: typeof data.status === 'string' ? data.status : undefined,
  entryId: typeof args.clientId === 'string' ? args.clientId : null,
});

const Target = {
  clientId: ClientIdArg,
  sessionId: z.string().min(1).max(64).optional().describe('The session’s sessionId from list_workouts.'),
  date: LocalDateArg.optional().describe('The session’s date, when the user had one session that day.'),
  exercise: z.string().min(1).max(64).describe('The exercise’s `exercise` or `userExercise` from list_workouts.'),
  warmup: z.boolean().optional().describe('true to count (or add) warm-ups instead of working sets.'),
  confirm: z.boolean().optional().describe('true only after the user confirmed what this tool asked about.'),
};

const out = (a: PastSetAnswer) => ({ say: a.say, status: a.status, sessionId: a.sessionId, date: a.date, exercise: exerciseSummary(a.exercise, a.sets) });

const need = <T>(op: T | undefined): T => {
  if (!op) throw new ToolError('Not allowed.', 'not_allowed');
  return op;
};

/**
 * Editing a finished gym session (docs/contracts/mcp-past-sets.md): the app's History › Edit sets,
 * one set per call, at `gym: write` on the main connector only. Each goes through its own writer
 * (lib/mcp-past-sets.ts).
 */
export const gymEditTools = () => [
  {
    name: 'add_past_set',
    title: 'Add a set to a past workout',
    description: `Adds a done set to an exercise of a finished workout, at position \`set\` (\`set: 1\` puts it before the others; left out, after the last). \`reps\` as done; \`weight\` defaults to the neighbouring set’s. ${WEIGHT_NOTE} ${TARGET_NOTE} If the numbers look unlikely (a tenfold slip, far from the exercise’s other sets, reps outside 1–30) it answers \`needs_confirmation\`. ${CONFIRM_NOTE}`,
    scope: WRITE_SCOPE,
    audit,
    annotations: ANNOTATIONS,
    inputSchema: z
      .object({
        ...Target,
        set: z.int().min(1).max(60).optional().describe('Where it goes, from 1; left out, after the last.'),
        reps: z.int().min(0).max(50).describe('The reps done.'),
        weight: z.number().min(0).max(2000).optional().describe('The weight, as described.'),
        unit: Unit.optional(),
        effort: Effort.optional(),
        tag: Tag.optional(),
      })
      .strict(),
    outputSchema: PastSetOut,
    handler: async (args: Parameters<NonNullable<NonNullable<Ctx['write']>['addPastSet']>>[0], ctx: Ctx) => out(await need(ctx.write?.addPastSet)(args)),
  },
  {
    name: 'update_past_set',
    title: 'Fix a set in a past workout',
    description: `Changes one set’s \`reps\`, \`weight\`, \`effort\` (how it felt) and/or \`tag\` in a finished workout; everything else about the set stays. Reps on a set that wasn’t done mark it done. ${WEIGHT_NOTE} ${TARGET_NOTE} If the numbers look unlikely it answers \`needs_confirmation\`. ${CONFIRM_NOTE}`,
    scope: WRITE_SCOPE,
    audit,
    annotations: ANNOTATIONS,
    inputSchema: z
      .object({
        ...Target,
        set: z.int().min(1).max(60).describe('Which set, from 1.'),
        reps: z.int().min(0).max(50).optional().describe('The reps done.'),
        weight: z.number().min(0).max(2000).optional().describe('The weight, as described.'),
        unit: Unit.optional(),
        effort: Effort.nullable().optional().describe('How the set felt: easy, ok or hard; null clears it. A done working set only.'),
        tag: Tag.nullable().optional().describe('drop (a drop set) or failure (taken to failure); null clears it. Not on a warm-up.'),
      })
      .strict(),
    outputSchema: PastSetOut,
    handler: async (args: Parameters<NonNullable<NonNullable<Ctx['write']>['updatePastSet']>>[0], ctx: Ctx) => out(await need(ctx.write?.updatePastSet)(args)),
  },
  {
    name: 'remove_past_set',
    title: 'Remove a set from a past workout',
    description: `Removes one set from a finished workout. An exercise’s only set stays (change that in the app). It always asks first with \`needs_confirmation\`. ${TARGET_NOTE} ${CONFIRM_NOTE}`,
    scope: WRITE_SCOPE,
    audit,
    annotations: ANNOTATIONS,
    inputSchema: z.object({ ...Target, set: z.int().min(1).max(60).describe('Which set, from 1.') }).strict(),
    outputSchema: PastSetOut,
    handler: async (args: Parameters<NonNullable<NonNullable<Ctx['write']>['removePastSet']>>[0], ctx: Ctx) => out(await need(ctx.write?.removePastSet)(args)),
  },
  {
    name: 'change_past_lift',
    title: 'Change which lift a past exercise was',
    description: `Makes one exercise of a finished workout a different lift, every set of it (when it was logged as the wrong lift). \`newExercise\` is a lift id from the Nokaru library (find_lift). Reps, done and the rest stay; weights stay as stored unless \`weightFactor\` (0.1–10) is sent, which multiplies every set's weight: use it when the weight basis differs. ${WEIGHT_NOTE} The session must not already have \`newExercise\`. If the two lifts count weight differently (an assisted lift's weight is help) or the factor is unlikely, it answers \`needs_confirmation\`. The session is \`sessionId\` from list_workouts, or \`date\` when the user had one session that day; \`exercise\` is the exercise's \`exercise\` or \`userExercise\` from list_workouts. Only a finished session of the last 30 days. ${CONFIRM_NOTE}`,
    scope: WRITE_SCOPE,
    audit,
    annotations: ANNOTATIONS,
    inputSchema: z
      .object({
        clientId: Target.clientId,
        sessionId: Target.sessionId,
        date: Target.date,
        exercise: Target.exercise,
        newExercise: z.string().min(1).max(64).describe('The lift it really was: a Nokaru library lift id.'),
        weightFactor: z.number().min(0.1).max(10).optional().describe('Every set’s weight times this, rounded; left out, weights stay.'),
        confirm: Target.confirm,
      })
      .strict(),
    outputSchema: PastSetOut,
    handler: async (args: Parameters<NonNullable<NonNullable<Ctx['write']>['changePastLift']>>[0], ctx: Ctx) => out(await need(ctx.write?.changePastLift)(args)),
  },
  {
    name: 'add_past_lift',
    title: 'Add a lift to a past workout',
    description: `Adds a lift the finished workout doesn't have yet, with its done sets (add_past_set adds a set to an exercise already there). \`exercise\` is a catalogue lift id from find_lift that isn't one of the plan's lifts. \`sets\`: 1–20, each \`reps\`, \`weight\` (0 by default) and optionally \`warmup\`, \`effort\` and \`tag\`; warm-ups go first. \`unit\` is for every sent weight; left out, the session's last set's. ${WEIGHT_NOTE} \`groupWith\` (optional, an exercise of the session as list_workouts shows it) groups the new lift with it as a superset. If the numbers look unlikely (a tenfold slip between sets, reps outside 1–30) it answers \`needs_confirmation\`. The session is \`sessionId\` from list_workouts, or \`date\` when the user had one session that day. Only a finished session of the last 30 days. ${CONFIRM_NOTE}`,
    scope: WRITE_SCOPE,
    audit,
    annotations: ANNOTATIONS,
    inputSchema: z
      .object({
        clientId: Target.clientId,
        sessionId: Target.sessionId,
        date: Target.date,
        exercise: z.string().min(1).max(64).describe('The lift to add: a catalogue lift id from find_lift.'),
        sets: z
          .array(
            z
              .object({
                reps: z.int().min(1).max(50).describe('The reps done.'),
                weight: z.number().min(0).max(2000).optional().describe('The weight, as described; 0 by default.'),
                warmup: z.boolean().optional().describe('true for a warm-up set.'),
                effort: Effort.optional(),
                tag: Tag.optional(),
              })
              .strict()
          )
          .min(1)
          .max(20)
          .describe('The sets done, in order.'),
        unit: Unit.optional(),
        groupWith: z.string().min(1).max(64).optional().describe('An exercise of the session to pair it with as a superset.'),
        confirm: Target.confirm,
      })
      .strict(),
    outputSchema: PastSetOut,
    handler: async (args: Parameters<NonNullable<NonNullable<Ctx['write']>['addPastLift']>>[0], ctx: Ctx) => out(await need(ctx.write?.addPastLift)(args)),
  },
];
