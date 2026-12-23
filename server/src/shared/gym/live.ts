/**
 * Live gym logging through the connector (docs/contracts/mcp-live-gym.md, MCP parity P1): the
 * snapshot the phone publishes while a session is open, the commands the connector appends, and the
 * projection the server answers from. The phone is the only writer of its draft; nothing here
 * re-derives the gym day's order: the phone sends it as `queue`.
 */
import { z } from 'zod';

import { ClientId, IsoDateTime, MAX_SETS, SET_EFFORTS, SET_TAGS } from '../schemas';
import { EQUIPMENT_DATA } from './equipment-data';
import { EXERCISE_LIBRARY, catalogEntry, isCatalogLift } from './library';
import { isLiftId } from './lift-ids';

/** At most this many queued sets, exercises, and sets per exercise in a snapshot. */
export const LIVE_MAX_QUEUE = 60;
/**
 * A day's lifts and 8 added (mcp-voice-control.md §2): 14 lifts is a custom plan's largest day
 * (training-plans.md §2, `MAX_DAY_LIFTS`), so 22; the built-in plan's 6 slots fit well within.
 */
export const LIVE_MAX_EXERCISES = 22;
/** supersets.md §4: the most groups a live session holds (every exercise paired). */
export const LIVE_MAX_GROUPS = LIVE_MAX_EXERCISES / 2;
/** The most lifts a session may add (the app's MAX_ADDED_LIFTS). */
export const LIVE_MAX_ADDED = 8;
export const LIVE_MAX_SETS_PER_EXERCISE = 20;
/** A snapshot not updated for this long reads as closed (§2). */
export const LIVE_STALE_MS = 3 * 60 * 60 * 1000;

/**
 * A closed set (security on #520): a library exercise's id (a main exercise, a swap or, since
 * mcp-voice-control.md §2, a catalogue lift), or `user` for one outside the library.
 */
export const LiveExerciseId = z.string().refine((id) => id === 'user' || isLiftId(id), 'Not a library exercise');
/** A catalogue lift's id: what `add_lift` carries (mcp-voice-control.md §7). */
export const LiveCatalogId = z.string().max(64).refine((id) => isCatalogLift(id), 'Not a catalogue lift');

/** The command kinds an app applies beyond the three every app applies (mcp-voice-control.md §2). */
export const LIVE_ACCEPTS = ['finish', 'skip_lift', 'set_weight', 'add_lift'] as const;
/**
 * Every kind a snapshot's `accepts` may list: LIVE_ACCEPTS, and `rate_set` (mcp-voice-control.md §13),
 * which a build lists only once it applies it, and sends only with app-config `liveRateSet`. Kept out
 * of LIVE_ACCEPTS so a build that spreads that list never claims it early.
 */
export const LIVE_ACCEPT_KINDS = [...LIVE_ACCEPTS, 'rate_set'] as const;
export type LiveAccept = (typeof LIVE_ACCEPT_KINDS)[number];

const Reps = z.int().min(0).max(50);
const Weight = z.number().min(0).max(2000);
const Unit = z.enum(['lb', 'kg']);
const SetIndex = z.int().min(0).max(MAX_SETS - 1);
/** mcp-voice-control.md §13: a set's rating (gym.md "Set effort and tags"). */
const Effort = z.enum(SET_EFFORTS);
const Tag = z.enum(SET_TAGS);

/**
 * mcp-live-gym.md §2: the variant of the slot's lift the user is actually doing (e.g. lying rather
 * than seated leg curl), sent only when it differs from `exerciseId`. Spoken in its place; every key
 * stays `exerciseId`. A library or catalogue lift, never `user`.
 */
const LiveVariant = LiveExerciseId.refine((id) => id !== 'user', 'Not a library exercise');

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
      variant: LiveVariant.optional(),
      setIndex: SetIndex,
      warmup: z.boolean(),
      setNo: z.int().min(1).max(LIVE_MAX_SETS_PER_EXERCISE),
      setsInExercise: z.int().min(1).max(LIVE_MAX_SETS_PER_EXERCISE),
      reps: Reps,
      weight: Weight,
      /** mcp-live-gym.md §2a: the lift's own unit; its weight is in it. Absent: in `units`. */
      unit: Unit.optional(),
    })
    .nullable(),
  next: z
    .strictObject({ exerciseId: LiveExerciseId, variant: LiveVariant.optional(), sets: z.int().min(1).max(LIVE_MAX_SETS_PER_EXERCISE), reps: Reps, weight: Weight, unit: Unit.optional() })
    .nullable(),
  restEndsAt: IsoDateTime.nullable(),
  /** The remaining undone sets in the order the phone will offer them (warm-ups included). */
  queue: z.array(LiveSetRef).max(LIVE_MAX_QUEUE),
  exercises: z
    .array(
      z.strictObject({
        exerciseId: LiveExerciseId,
        variant: LiveVariant.optional(),
        sets: z
          .array(
            z.strictObject({
              setIndex: SetIndex,
              warmup: z.boolean(),
              reps: Reps,
              weight: Weight,
              done: z.boolean(),
              /** mcp-voice-control.md §13: a done set's rating, for the read-back. Absent: unrated. Sent only with `liveRateSet`. */
              effort: Effort.optional(),
              tag: Tag.optional(),
            })
          )
          .max(LIVE_MAX_SETS_PER_EXERCISE),
        /**
         * mcp-live-gym.md §2a: the lift's card unit. All its weights here, and `current` or `next` when
         * they are this lift, are in it, unconverted. Absent: in `units`, as before. Sent only when
         * app-config says `liveLiftUnit`.
         */
        unit: Unit.optional(),
        /** mcp-voice-control.md §2: an added lift, skipped today, or a kept lift this gym can't do. */
        added: z.literal(true).optional(),
        skipped: z.literal(true).optional(),
        notSetUp: z.literal(true).optional(),
        /**
         * supersets.md §4 (#956): the same number for the lifts paired in this session, 1–11 (22
         * exercises, paired). Sent only with app-config `supersets`; absent is not grouped.
         */
        group: z.int().min(1).max(LIVE_MAX_GROUPS).optional(),
      })
    )
    .max(LIVE_MAX_EXERCISES),
  /** mcp-voice-control.md §2: the kinds this app build applies beyond the first three. Missing means none. */
  accepts: z.array(z.enum(LIVE_ACCEPT_KINDS)).max(LIVE_ACCEPT_KINDS.length).optional(),
  /** How many lifts were added this session. */
  added: z.int().min(0).max(LIVE_MAX_ADDED).optional(),
  /**
   * training-plans.md §8: the session runs a custom plan, so its plan lifts are the day's (not the
   * built-in slots). Sent only by an app that saw `trainingPlans`; absent is the built-in plan.
   */
  customPlan: z.literal(true).optional(),
}).superRefine((snap, ctx) => {
  // mcp-live-gym.md §2a: a lift's entries never disagree on its unit
  const unitOf = (exerciseId: string, setIndex?: number) => {
    const ex = snap.exercises.find((e) => e.exerciseId === exerciseId && (setIndex === undefined || e.sets.some((s) => s.setIndex === setIndex)));
    return ex?.unit;
  };
  const c = snap.current;
  if (c?.unit !== undefined) {
    const own = unitOf(c.exerciseId, c.setIndex);
    if (own !== undefined && own !== c.unit) ctx.addIssue({ code: 'custom', path: ['current', 'unit'], message: 'current.unit differs from its lift’s unit' });
  }
  const n = snap.next;
  if (n?.unit !== undefined) {
    const own = unitOf(n.exerciseId);
    if (own !== undefined && own !== n.unit) ctx.addIssue({ code: 'custom', path: ['next', 'unit'], message: 'next.unit differs from its lift’s unit' });
  }
});
export type LiveSnapshot = z.infer<typeof LiveSnapshot>;

export const LIVE_COMMAND_KINDS = ['set_done', 'do_later', 'undo', ...LIVE_ACCEPT_KINDS] as const;
export type LiveCommandKindName = (typeof LIVE_COMMAND_KINDS)[number];
export const LiveCommandKind = z.enum(LIVE_COMMAND_KINDS);
export const LIVE_REFUSALS = ['already_done', 'changed', 'session_closed', 'not_this_session', 'invalid'] as const;
export const LiveRefusal = z.enum(LIVE_REFUSALS);

/**
 * A command as stored and as the phone reads it (§3). No free text anywhere. Each kind carries only
 * its own fields: `set_done` the set and its numbers, `undo` the command it reverts, `do_later` and
 * `finish` nothing more; `skip_lift` the lift it expects, `set_weight` that lift and the weight,
 * `add_lift` the catalogue lift (mcp-voice-control.md §8).
 *
 * The three newer fields are **absent** unless a kind uses them, never null: an older app's strict
 * parse of an ordinary command keeps working (it never gets a newer kind: §1).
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
    expectedExercise: LiveExerciseId.optional(),
    addExercise: LiveCatalogId.optional(),
    weightOf: ClientId.optional(),
    /** mcp-voice-control.md §13: `rate_set` only. Absent keeps the set's value; null clears it. */
    effort: Effort.nullable().optional(),
    tag: Tag.nullable().optional(),
  })
  .superRefine((c, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (c.kind === 'set_done') {
      if (c.expectedSet === null || c.reps === null || c.weight === null || c.unit === null) issue('expectedSet', 'set_done carries the set, reps, weight and unit');
    } else if (c.kind === 'rate_set') {
      if (c.expectedSet === null) issue('expectedSet', 'rate_set carries the set');
      if (c.reps !== null) issue('reps', 'rate_set carries no reps');
      if (c.effort === undefined && c.tag === undefined) issue('effort', 'rate_set carries effort, tag or both');
      if (c.weightOf !== undefined) issue('weightOf', 'weightOf goes with set_done only');
    } else {
      if (c.expectedSet !== null || c.reps !== null) issue('expectedSet', 'Only set_done and rate_set carry a set');
      if (c.weightOf !== undefined) issue('weightOf', 'weightOf goes with set_done only');
    }
    if (c.kind === 'set_weight') {
      if (c.weight === null || c.unit === null) issue('weight', 'set_weight carries the weight and unit');
    } else if (c.kind !== 'set_done' && (c.weight !== null || c.unit !== null)) issue('weight', 'Only set_done and set_weight carry a weight');
    if ((c.kind === 'skip_lift' || c.kind === 'set_weight') !== (c.expectedExercise !== undefined)) issue('expectedExercise', 'expectedExercise goes with skip_lift and set_weight only');
    if ((c.kind === 'add_lift') !== (c.addExercise !== undefined)) issue('addExercise', 'addExercise goes with add_lift only');
    if ((c.kind === 'undo') !== (c.undoes !== null)) issue('undoes', 'undoes goes with undo only');
    if (c.kind !== 'rate_set' && (c.effort !== undefined || c.tag !== undefined)) issue('effort', 'effort and tag go with rate_set only');
  });
export type LiveCommand = z.infer<typeof LiveCommand>;

/** What the phone posts for one command (§3): the enums only. */
export const LiveCommandResult = z
  .strictObject({ status: z.enum(['applied', 'refused']), refusal: LiveRefusal.nullable().optional() })
  .refine((r) => (r.status === 'refused') === (r.refusal != null), { path: ['refusal'], message: 'A refusal goes with refused only' });
export type LiveCommandResult = z.infer<typeof LiveCommandResult>;

const sameSet = (a: LiveSetRef, b: LiveSetRef) => a.exerciseId === b.exerciseId && a.setIndex === b.setIndex;

/** A command as projectLive reads it. */
export type ProjectedCommand = Pick<LiveCommand, 'clientId' | 'kind' | 'expectedSet' | 'undoes'> &
  Partial<Pick<LiveCommand, 'expectedExercise' | 'addExercise' | 'weight' | 'unit'>>;

/** What projectLive answers: the queue, its first set, and the session's pending changes. */
export interface Projection {
  queue: LiveSetRef[];
  current: LiveSetRef | null;
  /** A `finish` is pending: the workout reads as ended (mcp-voice-control.md §4). */
  closed: boolean;
  /** A pending `set_weight` per lift: the weight its undone working sets now have, and the command's id (§6). */
  weights: Map<string, { weight: number; unit: 'lb' | 'kg'; clientId: string }>;
}

/**
 * The server's view of the session (§5): the snapshot's queue with the pending commands applied in
 * order. `set_done` takes its set out of the queue; `do_later` moves every queued set of the first
 * entry's exercise to the end, and with supersets.md §4 every queued set of its group (in order); `undo` puts the set the reverted command ticked back at the front.
 * `ticked` maps a `set_done` command's clientId to its set, for undos of commands the phone already
 * applied (and so no longer pending). Pure: the inputs are never changed.
 *
 * mcp-voice-control.md: `skip_lift` takes the lift's queued sets out, and its undo puts the lift's
 * undone sets back at the front (from the snapshot's `exercises`, in set order, leaving out any
 * already queued); an undo of an `add_lift` takes that lift's queued sets out (§7); `set_weight`
 * gives the lift a weight; `finish` closes the session. `earlier` holds the phone's already applied
 * `skip_lift` and `add_lift` commands, for their undos.
 */
export function projectLive(
  snapshot: Pick<LiveSnapshot, 'queue'> & Partial<Pick<LiveSnapshot, 'exercises'>>,
  pending: ReadonlyArray<ProjectedCommand>,
  ticked: ReadonlyMap<string, LiveSetRef> = new Map(),
  earlier: ReadonlyMap<string, ProjectedCommand> = new Map()
): Projection {
  let queue = snapshot.queue.map((r) => ({ ...r }));
  const sets = new Map(ticked);
  const others = new Map(earlier);
  const weights: Projection['weights'] = new Map();
  let closed = false;
  for (const c of pending) {
    if (c.kind === 'set_done' && c.expectedSet) {
      const at = queue.findIndex((r) => sameSet(r, c.expectedSet!));
      if (at >= 0) queue.splice(at, 1);
      sets.set(c.clientId, c.expectedSet);
    } else if (c.kind === 'do_later' && queue.length > 0) {
      // supersets.md §4: a grouped lift takes its group's queued sets along (a finished partner has none)
      const lift = queue[0].exerciseId;
      const group = (snapshot.exercises ?? []).find((e) => e.exerciseId === lift)?.group;
      const moved = new Set(group === undefined ? [lift] : (snapshot.exercises ?? []).filter((e) => e.group === group).map((e) => e.exerciseId));
      queue = [...queue.filter((r) => !moved.has(r.exerciseId)), ...queue.filter((r) => moved.has(r.exerciseId))];
    } else if (c.kind === 'skip_lift' && c.expectedExercise) {
      queue = queue.filter((r) => r.exerciseId !== c.expectedExercise);
      others.set(c.clientId, c);
    } else if (c.kind === 'add_lift') {
      others.set(c.clientId, c);
    } else if (c.kind === 'set_weight' && c.expectedExercise && c.weight != null && c.unit != null) {
      weights.set(c.expectedExercise, { weight: c.weight, unit: c.unit, clientId: c.clientId });
    } else if (c.kind === 'finish') {
      closed = true;
    } else if (c.kind === 'undo' && c.undoes) {
      const set = sets.get(c.undoes);
      const other = others.get(c.undoes);
      if (set) {
        if (!queue.some((r) => sameSet(r, set))) queue = [{ ...set }, ...queue];
        sets.delete(c.undoes);
      } else if (other?.kind === 'skip_lift' && other.expectedExercise) {
        const lift = (snapshot.exercises ?? []).find((e) => e.exerciseId === other.expectedExercise);
        const back = (lift?.sets ?? [])
          .filter((x) => !x.done)
          .sort((a, b) => a.setIndex - b.setIndex)
          .map((x) => ({ exerciseId: other.expectedExercise!, setIndex: x.setIndex }))
          .filter((r) => !queue.some((q) => sameSet(q, r)));
        queue = [...back, ...queue];
        others.delete(c.undoes);
      } else if (other?.kind === 'add_lift' && other.addExercise) {
        queue = queue.filter((r) => r.exerciseId !== other.addExercise);
        others.delete(c.undoes);
      }
    }
  }
  return { queue, current: queue[0] ?? null, closed, weights };
}

/** Why a spoken set looks wrong, or null when it looks right (§6; a usability check, not security). */
export type Implausible = 'tenfold' | 'weight_far' | 'reps_range';

/**
 * The plausibility check for `log_set` (§6, Research #517 §4): a weight that looks like a tenfold
 * slip of the plan (9 for 90), a weight 25% or more from the planned one, or reps outside 1–30. A
 * spoken 0 against a weighted plan is `weight_far` (more likely misheard than a real set; QA 3). A
 * planned weight of 0 (body weight) checks reps only. Both weights are in the same unit: the caller
 * converts a spoken weight to the plan's unit first.
 *
 * #1033: a set tagged `drop` is lighter by design, so a weight below the plan isn't `weight_far`. A
 * tenfold slip, a 0, a heavier "drop" and the reps are still checked.
 * #1125: on an assisted lift (`assisted`) the weight is help, so a drop set is *more* help: above the
 * plan, not below.
 */
export function implausibleSet(input: { reps: number; weight: number; plannedWeight: number; drop?: boolean; assisted?: boolean }): Implausible | null {
  const { reps, weight, plannedWeight: planned, drop = false, assisted = false } = input;
  if (planned > 0 && weight <= 0) return 'weight_far';
  if (planned > 0 && weight > 0) {
    const near = (a: number, b: number) => Math.abs(a - b) <= 0.05 * b;
    if (near(weight * 10, planned) || near(weight, planned * 10)) return 'tenfold';
    const easier = assisted ? weight > planned : weight < planned;
    if (Math.abs(weight - planned) >= 0.25 * planned && !(drop && easier)) return 'weight_far';
  }
  if (reps < 1 || reps > 30) return 'reps_range';
  return null;
}

// ——— mcp-voice-control.md §7: finding and adding a library lift by voice ———

type Need = readonly [string, Readonly<Record<string, unknown>>];
const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, readonly Need[] | undefined>;

/** Whether a lift needs a rack whose safeties catch the bar (the app's `needsRackSafeties`). Prototype names are unknown lifts: false. */
export const needsRackSafeties = (id: string): boolean => ((Object.hasOwn(REQUIREMENTS, id) ? REQUIREMENTS[id] : undefined) ?? []).some(([family, need]) => family === 'rack' && need.safeties === true);

/**
 * Whether voice may add this lift (§7): never one behind the rack-safeties question or a readiness
 * tier note. Both gates live only in the app's picker, so these lifts are added on the phone. A
 * static check on the catalogue: it needs neither the gym's equipment nor the user's tier.
 */
export const voiceAddGated = (id: string): boolean => needsRackSafeties(id) || Boolean((catalogEntry(id) as { tierNote?: string } | null)?.tierNote);

/** Lower-case, accents and punctuation folded (the app's picker search). */
const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The longest query `find_lift` takes, and the most lifts it answers. */
export const FIND_LIFT_MAX_QUERY = 60;
export const FIND_LIFT_MAX = 5;

const CATALOG = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string; name: string; equipment: string }>).map((l) => ({ id: l.id, name: l.name, hay: `${fold(l.name)} ${fold(l.equipment)}`, folded: fold(l.name) }));

/**
 * `find_lift` (§7): the catalogue only, by name, as the app's picker matches (every word of the query
 * in the name or the equipment). A name that starts with the query comes first, then by name. At
 * most 5 `{ exerciseId, name }`; no user data.
 */
export function findLifts(query: string): Array<{ exerciseId: string; name: string }> {
  const q = fold(query);
  const words = q.split(' ').filter(Boolean);
  if (words.length === 0) return [];
  return CATALOG.filter((l) => words.every((w) => l.hay.includes(w)))
    .sort((a, b) => Number(b.folded.startsWith(q)) - Number(a.folded.startsWith(q)) || a.name.localeCompare(b.name))
    .slice(0, FIND_LIFT_MAX)
    .map((l) => ({ exerciseId: l.id, name: l.name }));
}
