/**
 * Live gym logging through the connector (docs/contracts/mcp-live-gym.md, MCP parity P1): the
 * snapshot the phone publishes while a session is open, the commands the connector appends, and the
 * projection the server answers from. The phone is the only writer of its draft; nothing here
 * re-derives the gym day's order: the phone sends it as `queue`.
 */
import { z } from 'zod';

import { ClientId, IsoDateTime, MAX_SETS } from '../schemas';
import { EXERCISE_LIBRARY } from './library';

/** At most this many queued sets, exercises, and sets per exercise in a snapshot. */
export const LIVE_MAX_QUEUE = 60;
export const LIVE_MAX_EXERCISES = 12;
export const LIVE_MAX_SETS_PER_EXERCISE = 20;
/** A snapshot not updated for this long reads as closed (§2). */
export const LIVE_STALE_MS = 3 * 60 * 60 * 1000;

const LIBRARY_IDS: ReadonlySet<string> = new Set(
  (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((s) => s.id)])
);

/** A closed set (security on #520): a library exercise's id, or `user` for one outside the library. */
export const LiveExerciseId = z.string().refine((id) => id === 'user' || LIBRARY_IDS.has(id), 'Not a library exercise');

const Reps = z.int().min(0).max(50);
const Weight = z.number().min(0).max(2000);
const Unit = z.enum(['lb', 'kg']);
const SetIndex = z.int().min(0).max(MAX_SETS - 1);

/** One set, by its exercise and index in the session. */
export const LiveSetRef = z.strictObject({ exerciseId: LiveExerciseId, setIndex: SetIndex });
export type LiveSetRef = z.infer<typeof LiveSetRef>;

/** The snapshot (§2): ids and numbers only, never a name, a gym, a location or a note. */
export const LiveSnapshot = z.strictObject({
  sessionClientId: ClientId,
  openedAt: IsoDateTime,
  version: z.int().min(0),
  units: Unit,
  current: z
    .strictObject({
      exerciseId: LiveExerciseId,
      setIndex: SetIndex,
      warmup: z.boolean(),
      setNo: z.int().min(1).max(LIVE_MAX_SETS_PER_EXERCISE),
      setsInExercise: z.int().min(1).max(LIVE_MAX_SETS_PER_EXERCISE),
      reps: Reps,
      weight: Weight,
    })
    .nullable(),
  next: z.strictObject({ exerciseId: LiveExerciseId, sets: z.int().min(1).max(LIVE_MAX_SETS_PER_EXERCISE), reps: Reps, weight: Weight }).nullable(),
  restEndsAt: IsoDateTime.nullable(),
  /** The remaining undone sets in the order the phone will offer them (warm-ups included). */
  queue: z.array(LiveSetRef).max(LIVE_MAX_QUEUE),
  exercises: z
    .array(
      z.strictObject({
        exerciseId: LiveExerciseId,
        sets: z.array(z.strictObject({ setIndex: SetIndex, warmup: z.boolean(), reps: Reps, weight: Weight, done: z.boolean() })).max(LIVE_MAX_SETS_PER_EXERCISE),
      })
    )
    .max(LIVE_MAX_EXERCISES),
});
export type LiveSnapshot = z.infer<typeof LiveSnapshot>;

export const LIVE_COMMAND_KINDS = ['set_done', 'do_later', 'undo'] as const;
export const LiveCommandKind = z.enum(LIVE_COMMAND_KINDS);
export const LIVE_REFUSALS = ['already_done', 'changed', 'session_closed', 'not_this_session', 'invalid'] as const;
export const LiveRefusal = z.enum(LIVE_REFUSALS);

/**
 * A command as stored and as the phone reads it (§3). No free text anywhere. Each kind carries only
 * its own fields: `set_done` the set and its numbers, `undo` the command it reverts, `do_later`
 * nothing more.
 */
export const LiveCommand = z
  .strictObject({
    clientId: ClientId,
    sessionClientId: ClientId,
    kind: LiveCommandKind,
    expectedSet: LiveSetRef.nullable(),
    reps: Reps.nullable(),
    weight: Weight.nullable(),
    unit: Unit.nullable(),
    undoes: ClientId.nullable(),
    at: IsoDateTime,
  })
  .superRefine((c, ctx) => {
    const setFields = c.expectedSet !== null && c.reps !== null && c.weight !== null && c.unit !== null;
    const noSetFields = c.expectedSet === null && c.reps === null && c.weight === null && c.unit === null;
    if (c.kind === 'set_done' && !setFields) ctx.addIssue({ code: 'custom', path: ['expectedSet'], message: 'set_done carries the set, reps, weight and unit' });
    if (c.kind !== 'set_done' && !noSetFields) ctx.addIssue({ code: 'custom', path: ['expectedSet'], message: 'Only set_done carries a set' });
    if ((c.kind === 'undo') !== (c.undoes !== null)) ctx.addIssue({ code: 'custom', path: ['undoes'], message: 'undoes goes with undo only' });
  });
export type LiveCommand = z.infer<typeof LiveCommand>;

/** What the phone posts for one command (§3): the enums only. */
export const LiveCommandResult = z
  .strictObject({ status: z.enum(['applied', 'refused']), refusal: LiveRefusal.nullable().optional() })
  .refine((r) => (r.status === 'refused') === (r.refusal != null), { path: ['refusal'], message: 'A refusal goes with refused only' });
export type LiveCommandResult = z.infer<typeof LiveCommandResult>;

const sameSet = (a: LiveSetRef, b: LiveSetRef) => a.exerciseId === b.exerciseId && a.setIndex === b.setIndex;

/**
 * The server's view of the session (§5): the snapshot's queue with the pending commands applied in
 * order. `set_done` takes its set out of the queue; `do_later` moves every queued set of the first
 * entry's exercise to the end; `undo` puts the set the reverted command ticked back at the front.
 * `ticked` maps a `set_done` command's clientId to its set, for undos of commands the phone already
 * applied (and so no longer pending). Pure: the inputs are never changed.
 */
export function projectLive(
  snapshot: Pick<LiveSnapshot, 'queue'>,
  pending: ReadonlyArray<Pick<LiveCommand, 'clientId' | 'kind' | 'expectedSet' | 'undoes'>>,
  ticked: ReadonlyMap<string, LiveSetRef> = new Map()
): { queue: LiveSetRef[]; current: LiveSetRef | null } {
  let queue = snapshot.queue.map((r) => ({ ...r }));
  const sets = new Map(ticked);
  for (const c of pending) {
    if (c.kind === 'set_done' && c.expectedSet) {
      const at = queue.findIndex((r) => sameSet(r, c.expectedSet!));
      if (at >= 0) queue.splice(at, 1);
      sets.set(c.clientId, c.expectedSet);
    } else if (c.kind === 'do_later' && queue.length > 0) {
      const lift = queue[0].exerciseId;
      queue = [...queue.filter((r) => r.exerciseId !== lift), ...queue.filter((r) => r.exerciseId === lift)];
    } else if (c.kind === 'undo' && c.undoes) {
      const set = sets.get(c.undoes);
      if (set && !queue.some((r) => sameSet(r, set))) queue = [{ ...set }, ...queue];
      sets.delete(c.undoes);
    }
  }
  return { queue, current: queue[0] ?? null };
}

/** Why a spoken set looks wrong, or null when it looks right (§6; a usability check, not security). */
export type Implausible = 'tenfold' | 'weight_far' | 'reps_range';

/**
 * The plausibility check for `log_set` (§6, Research #517 §4): a weight that looks like a tenfold
 * slip of the plan (9 for 90), a weight 25% or more from the planned one, or reps outside 1–30. A
 * spoken 0 against a weighted plan is `weight_far` (more likely misheard than a real set; QA 3). A
 * planned weight of 0 (body weight) checks reps only. Both weights are in the same unit: the caller
 * converts a spoken weight to the plan's unit first.
 */
export function implausibleSet(input: { reps: number; weight: number; plannedWeight: number }): Implausible | null {
  const { reps, weight, plannedWeight: planned } = input;
  if (planned > 0 && weight <= 0) return 'weight_far';
  if (planned > 0 && weight > 0) {
    const near = (a: number, b: number) => Math.abs(a - b) <= 0.05 * b;
    if (near(weight * 10, planned) || near(weight, planned * 10)) return 'tenfold';
    if (Math.abs(weight - planned) >= 0.25 * planned) return 'weight_far';
  }
  if (reps < 1 || reps > 30) return 'reps_range';
  return null;
}
