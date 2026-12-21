import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import { accessAllowed, type AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { EXERCISE_LIBRARY, exerciseLoad } from '../shared/gym/library';
import { SLOTS } from '../shared/gym/equipment';
import { isCatalogLift } from '../shared/gym/library';
import { randomUUID } from 'node:crypto';

import { MAX_SETS, type SET_EFFORTS, type SET_TAGS } from '../shared/schemas';
import { LIVE_MAX_ADDED, LIVE_MAX_SETS_PER_EXERCISE, LIVE_STALE_MS, LiveCommand, LiveSnapshot, implausibleSet, projectLive, voiceAddGated, type LiveAccept, type LiveSetRef, type ProjectedCommand } from '../shared/gym/live';
import { LIVE_COMMAND, LIVE_SESSION, LIVE_START, allows, connectorOf, effectiveAreas, levelNeededFor, type Level } from './mcp-areas';
import { acquireLocalLock, sharedLockInTransaction } from './owner-lock';

/**
 * Live gym logging through the connector (docs/contracts/mcp-live-gym.md, MCP parity P1), the server
 * side: the snapshot the phone publishes (§2), the commands the gym connector appends (§3), the
 * projection the tools answer from (§5), and the tools' writes with their limits (§6, §8).
 *
 * The phone is the only writer of its draft: nothing here touches a workout session. Every answer
 * is built from server templates with ids and numbers only (§6): exercise names come from the
 * library, a user exercise is "this exercise", and no user text is ever put into `say`. Nothing is
 * logged with values.
 */

const GRANT = 'plugin::end-users-mcp.mcp-grant';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const CHANGE = 'api::mcp-change.mcp-change';
const USER = 'plugin::end-users.user';
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** Commands are kept this long, then the daily cron purges them (§3). */
export const LIVE_COMMAND_RETENTION_DAYS = 7;
/** At most this many pending commands per session (§8). */
export const LIVE_MAX_PENDING = 50;
/** `undo_last` reverts only a set logged this recently (§8). */
export const LIVE_UNDO_WINDOW_MS = 10 * MINUTE;
/** A `log_set` with the same numbers as the grant's last, this soon, asks first (§6). */
export const LIVE_REPEAT_WINDOW_MS = 60 * 1000;
/** A snapshot's `openedAt` may be at most this far ahead of the server's clock (security). */
export const LIVE_OPENED_AHEAD_MS = 5 * MINUTE;
/** A start request lasts this long (mcp-voice-control.md §3). */
export const LIVE_START_TTL_MS = 30 * MINUTE;

type Knex = Core.Strapi['db']['connection'];
type Effort = (typeof SET_EFFORTS)[number];
type Tag = (typeof SET_TAGS)[number];

/** The voice answers' statuses (§6). */
export type LiveStatus =
  | 'in_workout'
  | 'all_done'
  | 'no_session'
  | 'saved'
  | 'needs_confirmation'
  | 'nothing_to_undo'
  | 'limit'
  // mcp-voice-control.md
  | 'ended'
  | 'update_app'
  | 'sets_left'
  | 'already_logged'
  | 'on_phone'
  | 'add_on_phone'
  | 'unknown_lift'
  | 'already_added'
  | 'too_many_added'
  | 'already_in_workout'
  | 'requested'
  // mcp-voice-control.md §13: rating is off in the user's settings
  | 'rating_off'
  | 'nothing_to_rate';

export interface LiveCurrent {
  exerciseId: string;
  /** The variant being done, when the phone says it differs from `exerciseId` (§2). */
  variant?: string;
  /** The library's name (of the variant when there is one), or null for a user exercise ("this exercise"). */
  exercise: string | null;
  setIndex: number;
  warmup: boolean;
  /** Working sets count from 1 ("set 2 of 3"); a warm-up counts among the warm-ups. Null when the snapshot doesn't say. */
  setNo: number | null;
  setsInExercise: number | null;
  reps: number | null;
  weight: number | null;
  unit: 'lb' | 'kg';
  /** #1125: an assisted lift: `weight` is help (more is easier). Absent otherwise. */
  help?: true;
}

export interface LiveNext {
  exerciseId: string;
  variant?: string;
  exercise: string | null;
  sets: number;
  reps: number | null;
  weight: number | null;
  unit: 'lb' | 'kg';
  /** #1125: an assisted lift: `weight` is help (more is easier). Absent otherwise. */
  help?: true;
}

/** Every live tool's answer (§6): a sayable sentence or two, and the structured fields. */
export interface LiveAnswer extends Record<string, unknown> {
  say: string;
  status: LiveStatus;
  current: LiveCurrent | null;
  next: LiveNext | null;
  /** Commands the phone hasn't applied yet. */
  pendingOnPhone: number;
  /** undo_last only: the command it reverted (an id, for the audit row). */
  undid?: string;
  /** end_workout's `sets_left` only: how many working sets are left. */
  setsLeft?: number;
}

// ——— Names and words: the library's, never the user's ———

const NAMES: ReadonlyMap<string, string> = new Map(
  (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; name: string; swaps?: ReadonlyArray<{ id: string; name: string }> }>).flatMap((e) => [
    [e.id, e.name] as [string, string],
    ...(e.swaps ?? []).map((s) => [s.id, s.name] as [string, string]),
  ]).concat((EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string; name: string }>).map((c) => [c.id, c.name] as [string, string]))
);
/** An exercise's library name (a main exercise, swap or catalogue lift), or null for a user exercise or an unknown id. */
export const libraryName = (exerciseId: string): string | null => (exerciseId === 'user' ? null : (NAMES.get(exerciseId) ?? null));
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** At the start of a sentence. */
const Subject = (exerciseId: string) => libraryName(exerciseId) ?? 'This exercise';
/** Inside a sentence. */
const object = (exerciseId: string) => {
  const name = libraryName(exerciseId);
  return name ? lowerFirst(name) : 'this exercise';
};
/** The lift to name: the variant being done when the phone sent one (§2), else the slot's lift. Keys stay `exerciseId`. */
const spoken = (v: { exerciseId: string; variant?: string }) => v.variant ?? v.exerciseId;
/** `variant` and the name to say, for a view built from the snapshot. */
const named = (exerciseId: string, variant: string | undefined) => (variant && variant !== exerciseId ? { variant, exercise: libraryName(variant) } : { exercise: libraryName(exerciseId) });
const unitWord = (unit: 'lb' | 'kg', n: number) => (unit === 'lb' ? (n === 1 ? 'pound' : 'pounds') : n === 1 ? 'kilogram' : 'kilograms');
const num = (n: number) => String(Math.round(n * 100) / 100);
/** #1125: whether the lift being done (the variant when there is one) is assisted: its weight is help. */
const helpOf = (v: { exerciseId: string; variant?: string }): boolean => exerciseLoad(spoken(v)) === 'assisted';
/** "8 at 60 pounds", "8 with 40 pounds of help" on an assisted lift (#1125), or "8 reps" at body weight. */
const setPhrase = (reps: number | null, weight: number | null, unit: 'lb' | 'kg', help = false) => {
  const amount = weight ? `${num(weight)} ${unitWord(unit, weight)}${help ? ' of help' : ''}` : null;
  if (reps === null) return amount ?? 'as planned';
  return amount ? `${reps} ${help ? 'with' : 'at'} ${amount}` : `${reps} ${reps === 1 ? 'rep' : 'reps'}`;
};
/** "40 pounds, not 50?" or, on an assisted lift, "40 pounds of help, not 50?" (#1125). */
const notPlanned = (weight: number, unit: 'lb' | 'kg', planned: number, help: boolean) =>
  `${num(weight)} ${unitWord(unit, weight)}${help ? ' of help' : ''}, not ${num(planned)}?`;
const rightWord = (help: boolean) => (help ? 'the right amount of help' : 'the right weight');
const setLabel = (c: LiveCurrent) => (c.setNo === null ? 'the next set' : c.warmup ? `warm-up ${c.setNo}` : c.setsInExercise ? `set ${c.setNo} of ${c.setsInExercise}` : `set ${c.setNo}`);
const exercisePhrase = (n: LiveNext) => `${object(spoken(n))}, ${n.sets} ${n.sets === 1 ? 'set' : 'sets'}${n.reps !== null ? ` of ${setPhrase(n.reps, n.weight, n.unit, helpOf(n))}` : ''}`;

export const SAY = {
  noSession: 'You’re not in a workout. Start it in the app first.',
  limit: 'That’s the limit for now. Log the rest in the app.',
  allDone: 'Every set is done. Finish the workout in the app.',
  /** Nothing queued, but working sets are still open on the phone: skipped or held there (QA 1 on #792). */
  nothingQueued: (left: number) => `There’s nothing left for me to log, but ${left} ${left === 1 ? 'set is' : 'sets are'} still open in the app (skipped or waiting there). Finish ${left === 1 ? 'it' : 'them'} or end the workout on your phone.`,
  nothingToUndo: 'There’s no set I logged in the last 10 minutes to undo. You can untick it in the app.',
  phoneBehind: 'your phone will show it when you open Nokaru',
  ended: 'You’ve ended the workout. Your phone will save it when you open Nokaru.',
  updateApp: 'Update Nokaru to do that by voice.',
  // mcp-voice-control.md §13
  rateUpdate: 'Update Nokaru to rate sets.',
  rateOff: 'Rating sets is off in Nokaru.',
  rateWarmup: 'Warm-up sets aren’t rated.',
  noSetToRate: 'No set to rate yet.',
  addOnPhone: 'Add that one on your phone. It has a check to go through first.',
  alreadyAdded: 'That’s already in today’s workout.',
  tooManyAdded: 'That’s the most lifts you can add.',
  unknownLift: 'I can only add a lift from the Nokaru library. Ask me to find it first.',
  alreadyInWorkout: 'You’re already in a workout.',
  requested: 'Open Nokaru and tap Start. It’ll be ready for you.',
} as const;

// ——— The snapshot and the projection ———

type SessionRow = { id: number; ownerId: number; sessionClientId: string; openedAt: string | Date; version: number; snapshot: unknown; receivedAt: string | Date };
type CommandRow = {
  id: number;
  clientId: string;
  grantId: number;
  ownerId: number;
  sessionClientId: string;
  kind: LiveCommand['kind'];
  exerciseId: string | null;
  setIndex: number | null;
  reps: number | null;
  weight: number | string | null;
  unit: 'lb' | 'kg' | null;
  undoes: string | null;
  expectedExercise: string | null;
  addExercise: string | null;
  weightOf: string | null;
  /** mcp-voice-control.md §13, `rate_set` only: the rating, and whether a null clears it (else it's absent). */
  effort?: Effort | null;
  effortCleared?: boolean | null;
  tag?: Tag | null;
  tagCleared?: boolean | null;
  /** mcp-voice-control.md §4: a `skip_lift`'s undone working sets when it was appended. Server-only. */
  skippedSets?: unknown;
  at: string | Date;
  status: 'pending' | 'applied' | 'refused';
  refusal: string | null;
  reportedAt: string | Date | null;
  /** When the phone reported its result (applied or refused); null while pending. */
  resultAt?: string | Date | null;
};

const iso = (v: string | Date) => (v instanceof Date ? v : new Date(v)).toISOString();
const ms = (v: string | Date) => (v instanceof Date ? v : new Date(v)).getTime();

/**
 * A stored command as the phone reads it (§3, the shared `LiveCommand` shape). The newer fields
 * (mcp-voice-control.md §8) are present only on the kinds that use them, so an older app's strict
 * parse of an ordinary command never meets them.
 */
export const commandOf = (r: CommandRow): LiveCommand => {
  const set = r.kind === 'set_done';
  const rate = r.kind === 'rate_set';
  const weighted = set || r.kind === 'set_weight';
  return {
    clientId: r.clientId,
    sessionClientId: r.sessionClientId,
    kind: r.kind,
    expectedSet: (set || rate) && r.exerciseId !== null && r.setIndex !== null ? { exerciseId: r.exerciseId, setIndex: Number(r.setIndex) } : null,
    reps: set && r.reps !== null ? Number(r.reps) : null,
    weight: weighted && r.weight !== null ? Number(r.weight) : null,
    unit: weighted ? r.unit : null,
    undoes: r.kind === 'undo' ? r.undoes : null,
    at: iso(r.at),
    ...((r.kind === 'skip_lift' || r.kind === 'set_weight') && r.expectedExercise ? { expectedExercise: r.expectedExercise } : {}),
    ...(r.kind === 'add_lift' && r.addExercise ? { addExercise: r.addExercise } : {}),
    ...(set && r.weightOf ? { weightOf: r.weightOf } : {}),
    // §13: present only when sent (a value, or null to clear it)
    ...(rate && (r.effort != null || r.effortCleared) ? { effort: r.effort ?? null } : {}),
    ...(rate && (r.tag != null || r.tagCleared) ? { tag: r.tag ?? null } : {}),
  };
};

export const sessionOf = async (strapi: Core.Strapi, userId: number): Promise<SessionRow | null> =>
  (await strapi.db.query(LIVE_SESSION).findOne({ where: { ownerId: userId } })) as SessionRow | null;

/** Whether a snapshot is still open: updated within the last 3 hours (§2). */
export const isFresh = (row: Pick<SessionRow, 'receivedAt'>, now: Date): boolean => now.getTime() - ms(row.receivedAt) < LIVE_STALE_MS;

/**
 * The user's live grants that may append commands: not revoked, with `gym` at `write` in effect
 * on their own connector (the main one or, until its cutoff, the gym one: mcp-one-connector.md §1,
 * §7), and the user's sharing on and in good standing (the
 * token check's own rule, `accessAllowed`; Security on #547). A command of any other grant is never
 * returned or applied (§3), so once sharing is off or the user is banned or demoted, none is.
 */
export async function liveWriteGrantIds(strapi: Core.Strapi, userId: number): Promise<number[]> {
  const grants = (await strapi.db.query(GRANT).findMany({
    where: { user: { id: userId }, revokedAt: null },
    select: ['id', 'areas', 'includeHealthConnect', 'connector'],
  })) as Array<{ id: number; areas: unknown; includeHealthConnect: boolean | null; connector: string | null }>;
  const ids = grants
    .filter((g) => allows(effectiveAreas(g.areas, Boolean(g.includeHealthConnect), connectorOf(g.connector)), 'gym', 'write'))
    .map((g) => g.id);
  if (ids.length === 0) return ids;
  const user = (await strapi.db.query(USER).findOne({ where: { id: userId }, select: ['documentId'] })) as { documentId: string } | null;
  return user && (await accessAllowed(strapi, user.documentId)) ? ids : [];
}

type LiveChangeStatus = 'pending' | 'applied' | 'refused' | null;

/**
 * §8a: the `mcp-change` rows of these commands take `liveStatus`, in the caller's transaction (the
 * same write as the commands' own change). Only the owner's gym rows.
 */
async function followOnChanges(strapi: Core.Strapi, userId: number, clientIds: string[], liveStatus: LiveChangeStatus): Promise<void> {
  if (clientIds.length === 0) return;
  const rows = (await strapi.db.query(CHANGE).findMany({ where: { owner: { id: userId }, type: 'gym', entryDocumentId: { $in: clientIds } }, select: ['id'] })) as Array<{ id: number }>;
  if (rows.length === 0) return;
  await strapi.db.query(CHANGE).updateMany({ where: { id: { $in: rows.map((r) => r.id) } }, data: { liveStatus } });
}

/**
 * Marks the owner's pending commands matching `where` refused with `refusal` (first write wins: only
 * `pending` rows), and their change rows with them (§8a). Run inside the owner's live lock, so the
 * rows read are the rows marked; if the count says otherwise, only those now refused this way follow.
 */
async function refusePending(strapi: Core.Strapi, userId: number, where: Record<string, unknown>, refusal: string): Promise<number> {
  const rows = (await strapi.db.query(LIVE_COMMAND).findMany({ where: { ...where, ownerId: userId, status: 'pending' }, select: ['id', 'clientId'] })) as Array<{ id: number; clientId: string }>;
  if (rows.length === 0) return 0;
  const ids = rows.map((r) => r.id);
  const { count } = (await strapi.db.query(LIVE_COMMAND).updateMany({ where: { id: { $in: ids }, status: 'pending' }, data: { status: 'refused', refusal } })) as { count: number };
  if (count === 0) return 0;
  const changed =
    count === rows.length ? rows : ((await strapi.db.query(LIVE_COMMAND).findMany({ where: { id: { $in: ids }, status: 'refused', refusal }, select: ['clientId'] })) as Array<{ clientId: string }>);
  await followOnChanges(strapi, userId, changed.map((r) => r.clientId), 'refused');
  return count;
}

/** The dead-grant refusal, for a caller already holding the owner's live lock. */
async function refuseDeadInLock(strapi: Core.Strapi, userId: number): Promise<number> {
  const live = await liveWriteGrantIds(strapi, userId);
  return refusePending(strapi, userId, live.length > 0 ? { grantId: { $notIn: live } } : {}, 'invalid');
}

/**
 * Security on #520 (option: marked on the server): a revoked grant's pending commands, those of a
 * grant whose `gym` level dropped below `write`, and every one once the user's sharing is off or
 * they're no longer in good standing, are marked `refused` with `invalid`, so the pending list never
 * returns them and the projection never counts them. Run before every pending list and result, and
 * after every change of a grant or of sharing in the app; the projection also filters them, for a
 * revocation that happened elsewhere (SEC-054, a ban). First write wins: only `pending` rows are
 * touched, and their change rows follow (§8a). Under the owner's live lock, in one transaction.
 */
export async function refuseDeadGrantCommands(strapi: Core.Strapi, userId: number): Promise<number> {
  return withLiveLock(strapi, userId, () => refuseDeadInLock(strapi, userId));
}

type Weights = ReadonlyMap<string, { weight: number; unit: 'lb' | 'kg'; clientId: string }>;

/**
 * The set's details from the snapshot (planned values, counted as the phone counts them). A pending
 * `set_weight` (mcp-voice-control.md §6) gives the lift's undone working sets its weight, in the
 * user's unit.
 */
function detailOf(snapshot: LiveSnapshot, ref: LiveSetRef, weights: Weights = new Map()): LiveCurrent {
  for (const ex of snapshot.exercises) {
    if (ex.exerciseId !== ref.exerciseId) continue;
    const set = ex.sets.find((s) => s.setIndex === ref.setIndex);
    if (!set) continue;
    const sorted = [...ex.sets].sort((a, b) => a.setIndex - b.setIndex);
    const same = sorted.filter((s) => s.warmup === set.warmup);
    const changed = !set.warmup && !set.done ? weights.get(ref.exerciseId) : undefined;
    return {
      exerciseId: ref.exerciseId,
      ...named(ref.exerciseId, ex.variant),
      setIndex: ref.setIndex,
      warmup: set.warmup,
      setNo: same.findIndex((s) => s.setIndex === set.setIndex) + 1,
      setsInExercise: same.length,
      reps: set.reps,
      weight: changed ? toUnit(changed.weight, changed.unit, ex.unit ?? snapshot.units) : set.weight,
      // mcp-live-gym.md §2a: the lift's own unit when the phone sends it, else the snapshot's
      unit: ex.unit ?? snapshot.units,
    };
  }
  const c = snapshot.current;
  if (c && c.exerciseId === ref.exerciseId && c.setIndex === ref.setIndex) {
    return { exerciseId: c.exerciseId, ...named(c.exerciseId, c.variant), setIndex: c.setIndex, warmup: c.warmup, setNo: c.setNo, setsInExercise: c.setsInExercise, reps: c.reps, weight: c.weight, unit: c.unit ?? snapshot.units };
  }
  return { exerciseId: ref.exerciseId, exercise: libraryName(ref.exerciseId), setIndex: ref.setIndex, warmup: false, setNo: null, setsInExercise: null, reps: null, weight: null, unit: snapshot.units };
}

/** Which of the snapshot's exercises a set belongs to (two user exercises are told apart this way). */
const groupOf = (snapshot: LiveSnapshot, ref: LiveSetRef): number => snapshot.exercises.findIndex((ex) => ex.exerciseId === ref.exerciseId && ex.sets.some((s) => s.setIndex === ref.setIndex));
const sameGroup = (snapshot: LiveSnapshot, a: LiveSetRef, b: LiveSetRef) => {
  const ga = groupOf(snapshot, a);
  return ga >= 0 ? ga === groupOf(snapshot, b) : a.exerciseId === b.exerciseId;
};

/** The next exercise after the current one's, in the projected queue: its working sets still to do. */
function nextOf(snapshot: LiveSnapshot, queue: LiveSetRef[], weights: Weights = new Map()): LiveNext | null {
  if (queue.length === 0) return null;
  const first = queue.find((r) => !sameGroup(snapshot, r, queue[0]));
  if (!first) return null;
  const rest = queue.filter((r) => sameGroup(snapshot, r, first)).map((r) => detailOf(snapshot, r, weights));
  const working = rest.filter((d) => !d.warmup);
  const head = working[0] ?? rest[0];
  const variant = snapshot.exercises[groupOf(snapshot, first)]?.variant ?? (snapshot.next?.exerciseId === first.exerciseId ? snapshot.next.variant : undefined);
  return { exerciseId: first.exerciseId, ...named(first.exerciseId, variant), sets: Math.max(1, working.length), reps: head.reps, weight: head.weight, unit: head.unit };
}

interface View {
  row: SessionRow;
  snapshot: LiveSnapshot;
  /** The open session's pending commands of live grants, oldest first. */
  pending: CommandRow[];
  /** Those, and the commands applied after the stored snapshot was received: what the projection replays. */
  replayed: CommandRow[];
  /** Those, and every command the phone applied in this session, oldest first. */
  rows: CommandRow[];
  queue: LiveSetRef[];
  current: LiveCurrent | null;
  next: LiveNext | null;
  /** A `finish` is pending (mcp-voice-control.md §4). */
  closed: boolean;
  weights: Weights;
  /** The kinds this app build applies beyond the first three (§2). */
  accepts: ReadonlySet<LiveAccept>;
}

/**
 * The projection (§5): the fresh snapshot, with its pending commands (of live write grants only)
 * applied in order by the shared `projectLive`, never re-deriving the gym day's order. An undo of a
 * command the phone already applied finds that command's set through `ticked`.
 */
async function viewOf(strapi: Core.Strapi, userId: number, now: Date): Promise<View | null> {
  const row = await sessionOf(strapi, userId);
  if (!row || !isFresh(row, now)) return null;
  const parsed = LiveSnapshot.safeParse(row.snapshot);
  if (!parsed.success) return null;
  const snapshot = parsed.data;
  const live = new Set(await liveWriteGrantIds(strapi, userId));
  const rows = (await strapi.db.query(LIVE_COMMAND).findMany({
    where: { ownerId: userId, sessionClientId: row.sessionClientId, status: { $in: ['pending', 'applied'] } },
    orderBy: [{ id: 'asc' }],
    limit: 500,
  })) as CommandRow[];
  const pending = rows.filter((r) => r.status === 'pending' && live.has(Number(r.grantId)));
  // Applied after the stored snapshot was received: the phone's later PUT may have been refused as
  // stale (409), so the snapshot doesn't show them yet. Replayed like pending ones, so "current" never
  // goes back to a set the phone already ticked (QA 1 on #803). A snapshot received later supersedes them
  const since = ms(row.receivedAt);
  const replayed = rows.filter((r) => pending.includes(r) || (r.status === 'applied' && r.resultAt != null && ms(r.resultAt) > since));
  const ticked = new Map<string, LiveSetRef>();
  const earlier = new Map<string, ProjectedCommand>();
  for (const r of rows) {
    if (r.status !== 'applied') continue;
    if (r.kind === 'set_done' && r.exerciseId !== null && r.setIndex !== null) ticked.set(r.clientId, { exerciseId: r.exerciseId, setIndex: Number(r.setIndex) });
    if (r.kind === 'skip_lift' || r.kind === 'add_lift') earlier.set(r.clientId, commandOf(r));
  }
  const projected = projectLive(snapshot, replayed.map(commandOf), ticked, earlier);
  const weights = projected.weights;
  return {
    row,
    snapshot,
    pending,
    replayed,
    rows: rows.filter((r) => r.status === 'applied' || live.has(Number(r.grantId))),
    queue: projected.queue,
    current: projected.current ? detailOf(snapshot, projected.current, weights) : null,
    next: nextOf(snapshot, projected.queue, weights),
    closed: projected.closed,
    weights,
    accepts: new Set(snapshot.accepts ?? []),
  };
}

/**
 * Refusals the phone made since this grant's last call, reported once (§5): marked reported here,
 * by a conditional update, so two calls never both say it. One sentence, no values.
 */
async function refusalNews(strapi: Core.Strapi, userId: number, grantId: number, now: Date): Promise<string | null> {
  const rows = (await strapi.db.query(LIVE_COMMAND).findMany({
    where: { ownerId: userId, grantId, status: 'refused', reportedAt: null },
    select: ['id', 'kind', 'refusal'],
    limit: 100,
  })) as Array<{ id: number; kind: string; refusal: string | null }>;
  if (rows.length === 0) return null;
  const marked = (await strapi.db.query(LIVE_COMMAND).updateMany({ where: { id: { $in: rows.map((r) => r.id) }, reportedAt: null }, data: { reportedAt: now } })) as { count: number };
  if (marked.count === 0) return null;
  const sets = rows.filter((r) => r.kind === 'set_done');
  const done = sets.filter((r) => r.refusal === 'already_done').length;
  const lost = rows.filter((r) => r.refusal === 'not_this_session' || r.refusal === 'session_closed' || r.refusal === 'invalid').length;
  const changed = rows.filter((r) => r.refusal === 'changed').length;
  if (lost > 0) return `Your phone didn’t get the last ${lost === 1 ? 'command' : `${lost} commands`}. Log ${lost === 1 ? 'it' : 'them'} in the app.`;
  if (done > 0) return done === 1 ? 'Your phone already had that set, so I didn’t add another.' : `Your phone already had ${done} of those sets, so I didn’t add them again.`;
  if (changed > 0) {
    const kinds = new Set(rows.filter((r) => r.refusal === 'changed').map((r) => r.kind));
    if (kinds.size === 1 && kinds.has('add_lift')) return 'Your phone couldn’t add that lift. Add it in the app.';
    if (kinds.size === 1 && kinds.has('skip_lift')) return 'That lift changed on your phone, so I didn’t skip it.';
    if (kinds.size === 1 && kinds.has('set_weight')) return 'That lift changed on your phone, so its weight is as it was.';
    return 'That changed on your phone, so I left it as it is.';
  }
  return null;
}

/** mcp-live-gym.md §2a: the lift's own unit when the phone sends one (an older app sends none). */
const ownUnitOf = (snapshot: LiveSnapshot, ref: { exerciseId: string; setIndex?: number }): 'lb' | 'kg' | undefined =>
  snapshot.exercises.find((e) => e.exerciseId === ref.exerciseId && (ref.setIndex === undefined || e.sets.some((s) => s.setIndex === ref.setIndex)))?.unit ??
  (snapshot.current?.exerciseId === ref.exerciseId ? snapshot.current.unit : undefined);

/** "20 kilograms, that's about 44 pounds": the plain conversion as a whole number (§2a). */
const aboutIn = (weight: number, from: 'lb' | 'kg', to: 'lb' | 'kg') => {
  const n = Math.round(toUnit(weight, from, to));
  return `that’s about ${n} ${unitWord(to, n)}`;
};

/**
 * The plausibility question across units (§2a, PM): the spoken figure once with its conversion, and
 * the plan in the lift's unit, never converted into the spoken one.
 */
const crossUnitAsk = (weight: number, unit: 'lb' | 'kg', planned: number, liftUnit: 'lb' | 'kg', ask: string) => {
  const inLift = Math.round(toUnit(weight, unit, liftUnit));
  return `You said ${num(weight)} ${unitWord(unit, weight)}, about ${inLift} ${unitWord(liftUnit, inLift)}. That’s well ${inLift >= planned ? 'above' : 'below'} the planned ${num(planned)} ${unitWord(liftUnit, planned)}. ${ask}`;
};

/**
 * mcp-live-gym.md §2a: once the phone has applied a set spoken in another unit than its lift's, the
 * next answer says the stored figure once ("Logged as 45 pounds."), read from the applied set in the
 * phone's snapshot, never worked out here. Only for lifts that carry their own unit.
 */
async function readBackNews(strapi: Core.Strapi, grant: AccessGrant, now: Date): Promise<string | null> {
  const view = await viewOf(strapi, grant.userId, now);
  if (!view) return null;
  const rows = (await strapi.db.query(LIVE_COMMAND).findMany({
    where: { ownerId: grant.userId, grantId: grant.grantId, sessionClientId: view.row.sessionClientId, kind: 'set_done', status: 'applied', reportedAt: null },
    select: ['id', 'exerciseId', 'setIndex', 'unit'],
    orderBy: [{ id: 'asc' }],
    limit: 100,
  })) as Array<{ id: number; exerciseId: string | null; setIndex: number | null; unit: 'lb' | 'kg' | null }>;
  const ids: number[] = [];
  const figures: string[] = [];
  for (const r of rows) {
    const ex = view.snapshot.exercises.find((e) => e.exerciseId === r.exerciseId && e.sets.some((s) => s.setIndex === r.setIndex));
    const set = ex?.sets.find((s) => s.setIndex === r.setIndex);
    // Not yet shown as done in the phone's snapshot: wait for it
    if (!ex || !set?.done) continue;
    // Shown as done: marked whatever it says, so a session's same-unit sets never fill the window
    // and keep a later read-back from being reached (Security on #920)
    ids.push(r.id);
    if (ex.unit && r.unit !== ex.unit) figures.push(`${num(set.weight)} ${unitWord(ex.unit, set.weight)}`);
  }
  const rated = await ratingReadBack(strapi, grant, view, now);
  if (ids.length === 0) return rated;
  const marked = (await strapi.db.query(LIVE_COMMAND).updateMany({ where: { id: { $in: ids }, reportedAt: null }, data: { reportedAt: now } })) as { count: number };
  if (marked.count === 0 || figures.length === 0) return rated;
  // Every one, oldest first: "Logged as 45 pounds and 50 pounds." (QA 3 on #920)
  const list = figures.length === 1 ? figures[0] : `${figures.slice(0, -1).join(', ')} and ${figures.at(-1)}`;
  return join(`Logged as ${list}.`, rated);
}

/**
 * mcp-voice-control.md §13: a `rate_set` the phone applied is read back from its next snapshot, at
 * the rated set's `exercises[].sets` entry. Marked reported once that set shows done; it says
 * something only when the phone shows another rating than the one sent (as weights, §6).
 */
async function ratingReadBack(strapi: Core.Strapi, grant: AccessGrant, view: View, now: Date): Promise<string | null> {
  const rows = (await strapi.db.query(LIVE_COMMAND).findMany({
    where: { ownerId: grant.userId, grantId: grant.grantId, sessionClientId: view.row.sessionClientId, kind: 'rate_set', status: 'applied', reportedAt: null },
    select: ['id', 'exerciseId', 'setIndex', 'effort', 'effortCleared', 'tag', 'tagCleared'],
    orderBy: [{ id: 'asc' }],
    limit: 100,
  })) as Array<Pick<CommandRow, 'id' | 'exerciseId' | 'setIndex' | 'effort' | 'effortCleared' | 'tag' | 'tagCleared'>>;
  const ids: number[] = [];
  // Only the fields the command sent: an effort-only rating never reads back a tag (QA 3 on #1040)
  let differs: { effort?: Effort | null; tag?: Tag | null } | null = null;
  for (const r of rows) {
    const ex = view.snapshot.exercises.find((e) => e.exerciseId === r.exerciseId && e.sets.some((s) => s.setIndex === Number(r.setIndex)));
    const set = ex?.sets.find((s) => s.setIndex === Number(r.setIndex));
    if (!set?.done) continue;
    ids.push(r.id);
    const sentEffort = r.effort != null || r.effortCleared;
    const sentTag = r.tag != null || r.tagCleared;
    if ((sentEffort && (set.effort ?? null) !== (r.effort ?? null)) || (sentTag && (set.tag ?? null) !== (r.tag ?? null))) {
      differs = { ...(sentEffort ? { effort: set.effort ?? null } : {}), ...(sentTag ? { tag: set.tag ?? null } : {}) };
    }
  }
  if (ids.length === 0) return null;
  const marked = (await strapi.db.query(LIVE_COMMAND).updateMany({ where: { id: { $in: ids }, reportedAt: null }, data: { reportedAt: now } })) as { count: number };
  if (marked.count === 0 || !differs) return null;
  return `The app shows that set as ${ratingWords(differs.effort, differs.tag)}.`;
}

/** "Goblet squat to a bench, set 2 of 3: 8 at 60 pounds." */
const currentSentence = (c: LiveCurrent) => `${Subject(spoken(c))}, ${setLabel(c)}: ${setPhrase(c.reps, c.weight, c.unit, helpOf(c))}.`;

const join = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' ');

/** #1125: marks an assisted lift's view, so `weight` reads as help. */
const withHelp = <T extends { exerciseId: string; variant?: string }>(v: T | null | undefined): (T & { help?: true }) | null => (v ? (helpOf(v) ? { ...v, help: true as const } : v) : null);

function answer(view: View | null, status: LiveStatus, say: string, extra: Partial<LiveAnswer> = {}): LiveAnswer {
  return { say, status, current: withHelp(view?.current), next: withHelp(view?.next), pendingOnPhone: view?.pending.length ?? 0, ...extra };
}

/** `workout_status` (§6): what's now and what's next, from the projection. */
async function status(strapi: Core.Strapi, grant: AccessGrant, now: Date): Promise<LiveAnswer> {
  const news = join(await readBackNews(strapi, grant, now), await refusalNews(strapi, grant.userId, grant.grantId, now)) || null;
  const view = await viewOf(strapi, grant.userId, now);
  if (!view) return answer(null, 'no_session', join(news, SAY.noSession));
  if (view.closed) return answer(view, 'ended', join(news, SAY.ended));
  if (!view.current) return answer(view, 'all_done', join(news, allDoneSay(view)));
  const rest = view.pending.length === 0 && view.snapshot.restEndsAt ? Math.round((ms(view.snapshot.restEndsAt) - now.getTime()) / 1000) : 0;
  const tail = view.pending.length > 0 ? 'Your phone hasn’t caught up yet; it will when you open Nokaru.' : rest > 0 ? `Rest ${rest} seconds.` : null;
  // supersets.md §4 (App 1): name the partner, so "what's next" needs no guess
  const cur = view.current;
  const at = view.queue.findIndex((r) => r.exerciseId !== cur.exerciseId);
  const after = at >= 0 ? view.queue[at] : undefined;
  const back = at >= 0 && view.queue.slice(at).some((r) => r.exerciseId === cur.exerciseId);
  const paired = after && pairedWith(view.snapshot, cur.exerciseId, after.exerciseId) ? `Then ${object(spoken(detailOf(view.snapshot, after)))}${back ? `, then back to ${object(spoken(cur))}` : ''}.` : null;
  return answer(view, 'in_workout', join(news, currentSentence(view.current), paired, tail));
}

// ——— The writes ———

/**
 * Runs `body` under the owner's live lock, in one transaction: on this instance the in-process
 * queue, and across instances (Postgres) an advisory lock held until it commits. The snapshot's
 * PUT and every command take it, so a takeover and a command never interleave.
 */
export async function withLiveLock<T>(strapi: Core.Strapi, userId: number, body: (trx: Knex) => Promise<T>): Promise<T> {
  const key = `live-gym:${userId}`;
  const release = await acquireLocalLock(key);
  try {
    return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: Knex; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
      await sharedLockInTransaction(strapi, trx, key);
      onCommit(release);
      onRollback(release);
      return body(trx);
    });
  } catch (error) {
    release();
    throw error;
  }
}

const TAKEN = 'That clientId was already used. Send a new one; nothing was saved.';
const notAllowed = () => new ToolError('Not allowed: this connection can’t log sets. The user can allow it in the app, under Settings › Claude access.', 'not_allowed');

/**
 * The grant may use the live types at `need`, on its own connector: `gym` at that level. On the main
 * connector even reading what's open needs `write` (presence, mcp-one-connector.md §1); the gym
 * connector keeps `read` for it until the cutoff. No consent wording is checked (§3).
 */
function mustAllow(grant: Pick<AccessGrant, 'areas' | 'includeHealthConnect' | 'connector'>, need: Exclude<Level, 'none'>) {
  const connector = connectorOf(grant.connector);
  const areas = effectiveAreas(grant.areas, grant.includeHealthConnect, connector);
  const level = need === 'write' ? 'write' : levelNeededFor(LIVE_SESSION, connector);
  if (!allows(areas, 'gym', level)) throw notAllowed();
}

type NewCommand = {
  kind: LiveCommand['kind'];
  expectedSet?: LiveSetRef | null;
  reps?: number | null;
  weight?: number | null;
  unit?: 'lb' | 'kg' | null;
  undoes?: string | null;
  expectedExercise?: string;
  addExercise?: string;
  weightOf?: string;
  /** `skip_lift` only: the lift's undone working sets now, kept on the row (never sent to the phone). */
  skippedSets?: number[];
  /** `rate_set` only (§13): absent keeps, null clears. */
  effort?: Effort | null;
  tag?: Tag | null;
};

/** Which tool appended each kind of command: the change row's `tool` (§8a; mcp-voice-control.md §8). */
const TOOL_OF: Record<LiveCommand['kind'], string> = {
  set_done: 'log_set',
  do_later: 'do_later',
  undo: 'undo_last',
  finish: 'end_workout',
  skip_lift: 'skip_lift',
  set_weight: 'set_next_weight',
  add_lift: 'add_lift',
  rate_set: 'rate_set',
};

/**
 * Appends one command, validated with the shared schema first (§3). `at` is the server's time, never
 * a client value. In the same transaction (the caller's live lock), its row in "Recent changes by
 * Claude" (§8a): ids, the tool, the grant and the time, `liveStatus` pending. No snapshot and no
 * values: a live command never changes a stored record.
 */
async function append(strapi: Core.Strapi, grant: AccessGrant, view: View, clientId: string, cmd: NewCommand, now: Date): Promise<void> {
  const parsed = LiveCommand.safeParse({
    clientId,
    sessionClientId: view.row.sessionClientId,
    kind: cmd.kind,
    expectedSet: cmd.expectedSet ?? null,
    reps: cmd.reps ?? null,
    weight: cmd.weight ?? null,
    unit: cmd.unit ?? null,
    undoes: cmd.undoes ?? null,
    at: now.toISOString(),
    ...(cmd.expectedExercise !== undefined ? { expectedExercise: cmd.expectedExercise } : {}),
    ...(cmd.addExercise !== undefined ? { addExercise: cmd.addExercise } : {}),
    ...(cmd.weightOf !== undefined ? { weightOf: cmd.weightOf } : {}),
    ...(cmd.effort !== undefined ? { effort: cmd.effort } : {}),
    ...(cmd.tag !== undefined ? { tag: cmd.tag } : {}),
  });
  if (!parsed.success) throw new ToolError('That isn’t a set I can log. Nothing was saved.');
  const c = parsed.data;
  await strapi.db.query(LIVE_COMMAND).create({
    data: {
      owner: grant.userId,
      ownerId: grant.userId,
      clientId: c.clientId,
      grantId: grant.grantId,
      sessionClientId: c.sessionClientId,
      kind: c.kind,
      exerciseId: c.expectedSet?.exerciseId ?? null,
      setIndex: c.expectedSet?.setIndex ?? null,
      reps: c.reps,
      weight: c.weight,
      unit: c.unit,
      undoes: c.undoes,
      expectedExercise: c.expectedExercise ?? null,
      addExercise: c.addExercise ?? null,
      weightOf: c.weightOf ?? null,
      ...(c.kind === 'rate_set' ? { effort: c.effort ?? null, effortCleared: c.effort === null, tag: c.tag ?? null, tagCleared: c.tag === null } : {}),
      ...(cmd.skippedSets ? { skippedSets: cmd.skippedSets } : {}),
      at: now,
      status: 'pending',
      refusal: null,
    },
  });
  await strapi.db.query(CHANGE).create({
    data: {
      owner: grant.userId,
      grantId: grant.grantId,
      tool: TOOL_OF[c.kind],
      type: 'gym',
      entryDocumentId: c.clientId,
      entryClientId: c.clientId,
      byClient: grant.clientHost || null,
      snapshot: null,
      entryUpdatedAt: now,
      liveStatus: 'pending',
      liveSessionClientId: c.sessionClientId,
    },
  });
}

/**
 * A command's `clientId` seen before (§6): the owner's answers the first result (the projection now,
 * as saved), anyone else's is refused with one text that says nothing about it.
 */
async function repeated(strapi: Core.Strapi, grant: AccessGrant, clientId: string): Promise<CommandRow | null> {
  const row = (await strapi.db.query(LIVE_COMMAND).findOne({ where: { clientId } })) as CommandRow | null;
  if (!row) return null;
  if (Number(row.ownerId) !== grant.userId || Number(row.grantId) !== grant.grantId) throw new ToolError(TAKEN, 'conflict');
  return row;
}

const toUnit = (weight: number, from: 'lb' | 'kg', to: 'lb' | 'kg') => (from === to ? weight : from === 'kg' ? weight / 0.45359237 : weight * 0.45359237);

/**
 * supersets.md §4: the superset number of a lift in this session, from the snapshot (absent: none).
 * The snapshot's own `group`, never anything the client said in words.
 */
const supersetOf = (snapshot: LiveSnapshot, exerciseId: string): number | undefined => snapshot.exercises.find((ex) => ex.exerciseId === exerciseId)?.group;
const pairedWith = (snapshot: LiveSnapshot, a: string, b: string) => a !== b && supersetOf(snapshot, a) !== undefined && supersetOf(snapshot, a) === supersetOf(snapshot, b);

/** "Next: set 3 of 3: 8 at 60 pounds." or, when the lift is finished, its last set and the next lift. */
function afterSentence(view: View, before: LiveCurrent): string {
  const c = view.current;
  if (!c) return 'That was the last set. Finish the workout in the app.';
  if (sameGroup(view.snapshot, before, c)) return `Next: ${setLabel(c)}: ${setPhrase(c.reps, c.weight, c.unit, helpOf(c))}.`;
  // supersets.md §4: the partner's set comes next in the round; "the last set of" waits for the group's end
  if (pairedWith(view.snapshot, before.exerciseId, c.exerciseId)) return `Next: ${object(spoken(c))}, ${setLabel(c)}: ${setPhrase(c.reps, c.weight, c.unit, helpOf(c))}.`;
  // The lift that's now current, as "dumbbell row, 3 sets of 10 at 25 pounds"
  const next = nextOf(view.snapshot, [before, ...view.queue]) ?? toNext(view, c);
  return `That was the last set of ${object(spoken(before))}. Next: ${exercisePhrase(next)}.`;
}
/**
 * The lift `c` heads, as "next": its working sets' count, and the first working set's reps and weight
 * (with any set_next_weight), never its warm-up (QA 1 on #792). Only a lift with no working set left
 * falls back to `c`.
 */
const toNext = (view: View, c: LiveCurrent): LiveNext => {
  const working = view.queue
    .filter((r) => sameGroup(view.snapshot, r, c))
    .map((r) => detailOf(view.snapshot, r, view.weights))
    .filter((d) => !d.warmup);
  const head = working[0] ?? c;
  return { exerciseId: c.exerciseId, ...(c.variant ? { variant: c.variant } : {}), exercise: c.exercise, sets: Math.max(1, working.length), reps: head.reps, weight: head.weight, unit: c.unit };
};

export interface LogSetInput {
  clientId: string;
  reps: number;
  weight?: number;
  unit?: 'lb' | 'kg';
  confirm?: boolean;
  /** mcp-voice-control.md §13: a rating for this set, appended as `rate_set` when the gates allow. */
  effort?: Effort;
  tag?: Tag;
}

export interface RateSetInput {
  clientId: string;
  /** Absent keeps the set's value; null clears it. At least one is sent. */
  effort?: Effort | null;
  tag?: Tag | null;
}

/**
 * mcp-voice-control.md §13: rating goes to the phone only when its build applies `rate_set`
 * (`accepts`, fixed per build) and the user's synced `rateSets` preference is on.
 */
async function ratingGate(strapi: Core.Strapi, userId: number, view: View): Promise<{ ok: true } | { ok: false; status: LiveStatus; say: string }> {
  if (!view.accepts.has('rate_set')) return { ok: false, status: 'update_app', say: SAY.rateUpdate };
  const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { id: userId }, select: ['documentId'] })) as { documentId?: string } | null;
  const profile = user?.documentId
    ? ((await strapi.plugin('end-users').service('profile').findForUser(user.documentId, { fields: ['preferences'] })) as { preferences?: { rateSets?: unknown } | null } | null)
    : null;
  if (profile?.preferences?.rateSets !== true) return { ok: false, status: 'rating_off', say: SAY.rateOff };
  return { ok: true };
}

/** "hard", "hard, a drop set", "no effort", "not tagged". */
function ratingWords(effort: Effort | null | undefined, tag: Tag | null | undefined): string {
  const parts: string[] = [];
  if (effort !== undefined) parts.push(effort === null ? 'no effort' : effort === 'ok' ? 'OK' : effort);
  if (tag !== undefined) parts.push(tag === null ? 'not tagged' : tag === 'drop' ? 'a drop set' : 'to failure');
  return parts.join(', ');
}

/**
 * The common path of every command (§6, §8), inside the owner's live lock: a repeated `clientId`
 * answers the projection as saved; no open, fresh snapshot is "not in a workout"; 50 pending in the
 * session is the limit. Each still counts (the registry reserved it before the handler ran).
 */
async function command(
  strapi: Core.Strapi,
  grant: AccessGrant,
  clientId: string,
  now: () => Date,
  act: (view: View, at: Date) => Promise<LiveAnswer>
): Promise<LiveAnswer> {
  mustAllow(grant, 'write');
  const at = now();
  const news = join(await readBackNews(strapi, grant, at), await refusalNews(strapi, grant.userId, grant.grantId, at)) || null;
  const out = await withLiveLock(strapi, grant.userId, async () => {
    const seen = await repeated(strapi, grant, clientId);
    const view = await viewOf(strapi, grant.userId, at);
    if (seen) return answer(view, 'saved', view ? `Saved; ${SAY.phoneBehind}.` : SAY.noSession, seen.kind === 'undo' && seen.undoes ? { undid: seen.undoes } : {});
    if (!view) return answer(null, 'no_session', SAY.noSession);
    // mcp-voice-control.md §4: once a finish is pending, under this same lock, nothing more is added
    if (view.closed) return answer(view, 'ended', SAY.ended);
    if (view.pending.length >= LIVE_MAX_PENDING) return answer(view, 'limit', SAY.limit);
    return act(view, at);
  });
  return news ? { ...out, say: join(news, out.say) } : out;
}

/** `log_set` (§6): appends `set_done` for the projection's current set, or asks first. */
async function logSet(strapi: Core.Strapi, grant: AccessGrant, input: LogSetInput, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    const current = view.current;
    if (!current) return answer(view, 'all_done', allDoneSay(view));
    // mcp-live-gym.md §2a: the lift's unit (its own, or the snapshot's from an older app)
    const planUnit = current.unit;
    const own = ownUnitOf(view.snapshot, current) !== undefined;
    const unit = input.weight === undefined ? planUnit : (input.unit ?? planUnit);
    const weight = input.weight === undefined ? (current.weight ?? 0) : input.weight;
    const across = own && unit !== planUnit;
    const reps = input.reps;
    if (input.confirm !== true) {
      // A voice client may retry with a fresh id: the same numbers as this grant's last set, within
      // 60 seconds, ask first, so a retry never doubles a set and a real second one isn't swallowed
      const last = (await strapi.db.query(LIVE_COMMAND).findOne({
        where: { ownerId: grant.userId, grantId: grant.grantId, kind: 'set_done', at: { $gte: new Date(at.getTime() - LIVE_REPEAT_WINDOW_MS) } },
        orderBy: [{ id: 'desc' }],
      })) as CommandRow | null;
      if (last && Number(last.reps) === reps && Number(last.weight) === weight && last.unit === unit) {
        return answer(view, 'needs_confirmation', `You logged ${setPhrase(reps, weight, unit, helpOf(current))} a moment ago. Log another set?`);
      }
      // #1033: a set the user calls a drop set is lighter by design (a warm-up is never rated)
      const odd = implausibleSet({ reps, weight: toUnit(weight, unit, planUnit), plannedWeight: current.weight ?? 0, drop: !current.warmup && input.tag === 'drop', assisted: helpOf(current) });
      if (odd === 'reps_range') return answer(view, 'needs_confirmation', `${reps} ${reps === 1 ? 'rep' : 'reps'}? Tell me to log it, or say the right number.`);
      if (odd) {
        const planned = current.weight ?? 0;
        if (across) return answer(view, 'needs_confirmation', crossUnitAsk(weight, unit, planned, planUnit, 'Log it?'));
        return answer(view, 'needs_confirmation', `${notPlanned(weight, unit, toUnit(planned, planUnit, unit), helpOf(current))} Tell me to log it, or say ${rightWord(helpOf(current))}.`);
      }
    }
    // mcp-voice-control.md §6: a weight taken from a pending set_weight names it, so the phone refuses
    // this set too if it refused that weight
    const from = input.weight === undefined && !current.warmup ? view.weights.get(current.exerciseId)?.clientId : undefined;
    const expectedSet = { exerciseId: current.exerciseId, setIndex: current.setIndex };
    await append(strapi, grant, view, input.clientId, { kind: 'set_done', expectedSet, reps, weight, unit, ...(from ? { weightOf: from } : {}) }, at);
    // §13: the rating rides in the same call and lock, as rate_set right after set_done; a gate that
    // fails logs the set as before and says why the rating wasn't kept (nothing about it is stored)
    let rated: string | null = null;
    if (input.effort !== undefined || input.tag !== undefined) {
      const gate = current.warmup ? { ok: false as const, status: 'saved' as const, say: SAY.rateWarmup } : await ratingGate(strapi, grant.userId, view);
      if (gate.ok) {
        await append(strapi, grant, view, randomUUID(), { kind: 'rate_set', expectedSet, ...(input.effort !== undefined ? { effort: input.effort } : {}), ...(input.tag !== undefined ? { tag: input.tag } : {}) }, at);
        rated = `Rated ${ratingWords(input.effort, input.tag)}.`;
      } else rated = gate.say;
    }
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    const about = across ? `, ${aboutIn(weight, unit, planUnit)}` : '';
    return answer(after, 'saved', join(`Saved ${setPhrase(reps, weight, unit, helpOf(current))}${about}; ${SAY.phoneBehind}.`, rated, afterSentence(after, current)));
  });
}

/** `do_later` (§6): the current lift's remaining sets move to the end of the queue. */
async function doLater(strapi: Core.Strapi, grant: AccessGrant, input: { clientId: string }, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    const current = view.current;
    if (!current) return answer(view, 'all_done', allDoneSay(view));
    await append(strapi, grant, view, input.clientId, { kind: 'do_later' }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    const c = after.current;
    const next = !c ? null : sameGroup(after.snapshot, c, current) ? 'It’s the only lift left.' : `Next: ${exercisePhrase(toNext(after, c))}.`;
    return answer(after, 'saved', join(`Moved ${object(spoken(current))} to later.`, next));
  });
}

/** The clientIds of commands an undo (not refused) took back, among `rows`. */
const undoneIn = (rows: readonly CommandRow[]): Set<string> => new Set(rows.filter((r) => r.kind === 'undo' && r.status !== 'refused' && r.undoes).map((r) => r.undoes as string));

/**
 * `undo_last` (§8; mcp-voice-control.md §5, §7): an `undo` for this grant's newest `set_done`,
 * `skip_lift` or `add_lift` that's pending or applied, under 10 minutes old, in the open session,
 * and not already undone. A refused one is skipped, so it falls back to the newest the phone didn't
 * refuse; none left is `nothing_to_undo`, so it never queues an undo the phone can only refuse.
 * Never an undo of an undo, a `do_later`, a weight or a `finish` (a pending finish answers `ended`).
 */
async function undoLast(strapi: Core.Strapi, grant: AccessGrant, input: { clientId: string }, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    const mine = (await strapi.db.query(LIVE_COMMAND).findMany({
      where: { ownerId: grant.userId, grantId: grant.grantId, sessionClientId: view.row.sessionClientId, at: { $gte: new Date(at.getTime() - LIVE_UNDO_WINDOW_MS) } },
      orderBy: [{ id: 'desc' }],
      limit: 200,
    })) as CommandRow[];
    const undone = undoneIn(mine);
    const target = mine.find(
      (r) => (r.kind === 'set_done' || (r.kind === 'skip_lift' && view.accepts.has('skip_lift')) || (r.kind === 'add_lift' && view.accepts.has('add_lift'))) && (r.status === 'pending' || r.status === 'applied') && !undone.has(r.clientId)
    );
    if (!target) return answer(view, 'nothing_to_undo', SAY.nothingToUndo);
    if (target.kind === 'set_done' && (target.exerciseId === null || target.setIndex === null)) return answer(view, 'nothing_to_undo', SAY.nothingToUndo);
    await append(strapi, grant, view, input.clientId, { kind: 'undo', undoes: target.clientId }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    if (target.kind === 'skip_lift') return answer(after, 'saved', `${Subject(target.expectedExercise ?? 'user')} is back in today’s workout; ${SAY.phoneBehind}.`, { undid: target.clientId });
    if (target.kind === 'add_lift') return answer(after, 'saved', `Took ${object(target.addExercise ?? 'user')} out of today’s workout; ${SAY.phoneBehind}.`, { undid: target.clientId });
    const set = detailOf(after.snapshot, { exerciseId: target.exerciseId as string, setIndex: Number(target.setIndex) }, after.weights);
    return answer(after, 'saved', `Took back ${object(spoken(set))}, ${setLabel(set)}; it’s to do again, and ${SAY.phoneBehind}.`, { undid: target.clientId });
  });
}

/**
 * `rate_set` (mcp-voice-control.md §13): "that was hard". Rates this grant's newest logged set in the
 * open session (pending or applied, not undone, within the undo window: `undo_last`'s target among
 * sets), never a warm-up. Gated as `log_set`'s rating is.
 */
async function rateSet(strapi: Core.Strapi, grant: AccessGrant, input: RateSetInput, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    if (input.effort === undefined && input.tag === undefined) throw new ToolError('Say how the set felt, or tag it. Nothing was saved.');
    const gate = await ratingGate(strapi, grant.userId, view);
    if (!gate.ok) return answer(view, gate.status, gate.say);
    const mine = (await strapi.db.query(LIVE_COMMAND).findMany({
      where: { ownerId: grant.userId, grantId: grant.grantId, sessionClientId: view.row.sessionClientId, at: { $gte: new Date(at.getTime() - LIVE_UNDO_WINDOW_MS) } },
      orderBy: [{ id: 'desc' }],
      limit: 200,
    })) as CommandRow[];
    const undone = undoneIn(mine);
    const target = mine.find((r) => r.kind === 'set_done' && (r.status === 'pending' || r.status === 'applied') && !undone.has(r.clientId) && r.exerciseId !== null && r.setIndex !== null);
    if (!target) return answer(view, 'nothing_to_rate', SAY.noSetToRate);
    const ref = { exerciseId: target.exerciseId as string, setIndex: Number(target.setIndex) };
    const set = detailOf(view.snapshot, ref, view.weights);
    if (set.warmup) return answer(view, 'nothing_to_rate', SAY.rateWarmup);
    await append(strapi, grant, view, input.clientId, { kind: 'rate_set', expectedSet: ref, ...(input.effort !== undefined ? { effort: input.effort } : {}), ...(input.tag !== undefined ? { tag: input.tag } : {}) }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    return answer(after, 'saved', `Rated ${object(spoken(set))}, ${setLabel(set)}: ${ratingWords(input.effort, input.tag)}; ${SAY.phoneBehind}.`);
  });
}

// ——— mcp-voice-control.md: more voice control ———

/** The app applies this kind (§1); else the tool answers "Update Nokaru" and writes nothing. */
const takes = (view: View, kind: LiveAccept) => view.accepts.has(kind);

/**
 * The lifts a voice `skip_lift` took out in this session (§4): pending or applied, from any grant,
 * and not undone.
 */
function voiceSkipped(view: View): Set<string> {
  const undone = undoneIn(view.rows);
  return new Set(view.rows.filter((r) => r.kind === 'skip_lift' && r.expectedExercise && !undone.has(r.clientId)).map((r) => r.expectedExercise as string));
}

/** The plan slot a lift fills: a library exercise and each of its swaps share one (§4). */
const SLOT_OF: ReadonlyMap<string, string> = new Map(
  (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [[e.id, e.id] as const, ...(e.swaps ?? []).map((w) => [w.id, e.id] as const)])
);
const slotOf = (exerciseId: string): string => SLOT_OF.get(exerciseId) ?? exerciseId;

/** What `all_done` says: "every set is done" only when no working set is left (§4, QA 1 on #792). */
function allDoneSay(view: View): string {
  const left = workingSetsLeft(view);
  return left > 0 ? SAY.nothingQueued(left) : SAY.allDone;
}

/**
 * A skip row's kept set indexes (§4): each a valid live set key (the shared SetIndex, 0 to MAX_SETS - 1;
 * the phone's working-set keys start at 10 and move up when reassigned, Security and QA 3 on #799),
 * and at most one lift's worth of them.
 */
function keptSets(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < MAX_SETS).slice(0, LIVE_MAX_SETS_PER_EXERCISE);
}

/**
 * The working sets left (§4), warm-ups aside: the projected queue's, plus every undone working set
 * the snapshot's `exercises` lists. That covers a lift the phone holds out of `queue` (an added
 * barbell lift waiting on its tier note, App 1 on #790) and a lift a voice skip took out, pending
 * or applied (its sets kept on the skip's row), so "skip each lift, then end" still has sets left. Left out: a lift the phone skipped or can't set up
 * (`skipped`, `notSetUp`), a set a pending `set_done` ticks, and an added lift whose latest add has
 * an undo, while none of its sets is done.
 */
function workingSetsLeft(view: View): number {
  const key = (exerciseId: string, setIndex: number) => `${exerciseId}#${setIndex}`;
  const left = new Set(view.queue.filter((r) => !detailOf(view.snapshot, r).warmup).map((r) => key(r.exerciseId, r.setIndex)));
  const undone = undoneIn(view.rows);
  const ticked = new Set(view.replayed.filter((r) => r.kind === 'set_done' && r.exerciseId && r.setIndex !== null).map((r) => key(r.exerciseId as string, Number(r.setIndex))));
  // An added lift stops counting only when its latest add has an undo (a later add puts it back,
  // Security on #793) and nothing of it is ticked: the phone refuses that undo once any set, warm-ups
  // included, is done (App 1 on #793)
  const latestAdd = new Map<string, CommandRow>();
  for (const r of view.rows) if (r.kind === 'add_lift' && r.addExercise && r.status !== 'refused') latestAdd.set(r.addExercise, r);
  const unadded = new Set([...latestAdd].filter(([, r]) => undone.has(r.clientId)).map(([id]) => id));
  const voiceSkips = voiceSkipped(view);
  // A voice skip's sets as they were when it was appended: still left after the phone applies it and
  // drops the lift from `exercises` (§4, QA 3 on #793), until the skip is undone. Refused skips aren't
  // in `rows`. A kept set the snapshot now shows done, or a pending set_done ticks, stops counting (an
  // Undo on the phone's skip toast never reaches the server). Merged by lift and set index, so a lift
  // that's back is counted once
  const doneNow = new Set(view.snapshot.exercises.flatMap((e) => e.sets.filter((x) => x.done).map((x) => key(e.exerciseId, x.setIndex))));
  // Only while its slot is still skipped or absent: a slot listed again with any lift (a swap re-pick,
  // a gym change, a toast Undo) counts from the snapshot instead (the PM and App 1 on #799)
  const listedSlots = new Set(view.snapshot.exercises.filter((e) => !e.skipped).map((e) => slotOf(e.exerciseId)));
  for (const r of view.rows) {
    if (r.kind !== 'skip_lift' || !r.expectedExercise || undone.has(r.clientId) || listedSlots.has(slotOf(r.expectedExercise))) continue;
    for (const i of keptSets(r.skippedSets)) {
      const k = key(r.expectedExercise, i);
      if (!doneNow.has(k) && !ticked.has(k)) left.add(k);
    }
  }
  for (const ex of view.snapshot.exercises) {
    if (unadded.has(ex.exerciseId) && !ex.sets.some((x) => x.done)) continue;
    if ((ex.skipped || ex.notSetUp) && !voiceSkips.has(ex.exerciseId)) continue;
    for (const set of ex.sets) {
      const k = key(ex.exerciseId, set.setIndex);
      if (!set.warmup && !set.done && !ticked.has(k)) left.add(k);
    }
  }
  return left.size;
}

/** `end_workout` (§4): refused while working sets are left; with none left, asked first, then `finish`. */
async function endWorkout(strapi: Core.Strapi, grant: AccessGrant, input: { clientId: string; confirm?: boolean }, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    if (!takes(view, 'finish')) return answer(view, 'update_app', SAY.updateApp);
    const left = workingSetsLeft(view);
    if (left > 0) return answer(view, 'sets_left', `You have ${left} ${left === 1 ? 'set' : 'sets'} left. End the workout on your phone, or finish them first.`, { setsLeft: left });
    if (input.confirm !== true) return answer(view, 'needs_confirmation', 'You’ve done every set. End the workout?');
    await append(strapi, grant, view, input.clientId, { kind: 'finish' }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    return answer(after, 'saved', `Ended the workout; ${SAY.phoneBehind}.`);
  });
}

/** Whether the current lift has a done working set, on the phone or pending (§5). */
function workingSetLogged(view: View, exerciseId: string): boolean {
  const ex = view.snapshot.exercises.find((e) => e.exerciseId === exerciseId);
  if (ex?.sets.some((x) => x.done && !x.warmup)) return true;
  return view.replayed.some((r) => r.kind === 'set_done' && r.exerciseId === exerciseId && r.setIndex !== null && !detailOf(view.snapshot, { exerciseId, setIndex: Number(r.setIndex) }).warmup);
}

/** `skip_lift` (§5): the current lift, before any working set, always asked first. */
async function skipLift(strapi: Core.Strapi, grant: AccessGrant, input: { clientId: string; confirm?: boolean }, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    if (!takes(view, 'skip_lift')) return answer(view, 'update_app', SAY.updateApp);
    const current = view.current;
    if (!current) return answer(view, 'all_done', allDoneSay(view));
    // A lift outside the library has no closed id to name it by: skipped on the phone
    if (current.exerciseId === 'user') return answer(view, 'on_phone', 'Skip this exercise on your phone.');
    if (workingSetLogged(view, current.exerciseId)) {
      return answer(view, 'already_logged', `You’ve logged a set of ${object(spoken(current))}, so it stays in today’s workout. I can move it to later.`);
    }
    if (input.confirm !== true) return answer(view, 'needs_confirmation', `Skip ${object(spoken(current))} for today? It counts as skipped in your plan.`);
    // Its undone working sets now, so end_workout still counts them once the phone has applied the
    // skip and stopped listing the lift (QA 3 on #793)
    const lift = view.snapshot.exercises.find((e) => e.exerciseId === current.exerciseId);
    // From the validated snapshot: whole set indexes, at most one lift's worth
    const skippedSets = keptSets((lift?.sets ?? []).filter((x) => !x.warmup && !x.done).map((x) => x.setIndex));
    await append(strapi, grant, view, input.clientId, { kind: 'skip_lift', expectedExercise: current.exerciseId, skippedSets }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    const c = after.current;
    return answer(after, 'saved', join(`Skipped ${object(spoken(current))}.`, c ? `Next: ${exercisePhrase(toNext(after, c))}.` : 'That was the last lift.'));
  });
}

export interface SetWeightInput {
  clientId: string;
  weight: number;
  unit?: 'lb' | 'kg';
  confirm?: boolean;
}

/** `set_next_weight` (§6): the current lift's undone working sets, with log_set's plausibility check. */
async function setNextWeight(strapi: Core.Strapi, grant: AccessGrant, input: SetWeightInput, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    if (!takes(view, 'set_weight')) return answer(view, 'update_app', SAY.updateApp);
    const current = view.current;
    if (!current) return answer(view, 'all_done', allDoneSay(view));
    if (current.exerciseId === 'user') return answer(view, 'on_phone', 'Change this exercise’s weight on your phone.');
    // The working weight: the current set's when it's a working set, else the lift's first undone one
    const working = current.warmup ? view.queue.map((r) => detailOf(view.snapshot, r, view.weights)).find((d) => d.exerciseId === current.exerciseId && !d.warmup) : current;
    // mcp-live-gym.md §2a: the lift's unit (its own, or the snapshot's from an older app)
    const planUnit = (working ?? current).unit;
    const unit = input.unit ?? planUnit;
    const across = ownUnitOf(view.snapshot, { exerciseId: current.exerciseId }) !== undefined && unit !== planUnit;
    const planned = working?.weight ?? 0;
    const help = helpOf(current);
    if (input.confirm !== true && implausibleSet({ reps: 10, weight: toUnit(input.weight, unit, planUnit), plannedWeight: planned, assisted: help })) {
      if (across) return answer(view, 'needs_confirmation', crossUnitAsk(input.weight, unit, planned, planUnit, 'Change it?'));
      return answer(view, 'needs_confirmation', `${notPlanned(input.weight, unit, toUnit(planned, planUnit, unit), help)} Tell me to change it, or say ${rightWord(help)}.`);
    }
    await append(strapi, grant, view, input.clientId, { kind: 'set_weight', expectedExercise: current.exerciseId, weight: input.weight, unit }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    const about = across ? `, ${aboutIn(input.weight, unit, planUnit)}` : '';
    // #1125: on an assisted lift the number is help
    const now = help ? `now has ${num(input.weight)} ${unitWord(unit, input.weight)} of help` : `is now ${num(input.weight)} ${unitWord(unit, input.weight)}`;
    return answer(after, 'saved', `${Subject(spoken(current))} ${now}${about} for the sets left; ${SAY.phoneBehind}.`);
  });
}

/**
 * `add_lift` (§7): a catalogue lift, never one behind the rack-safeties or tier-note gates, not a plan
 * slot (in a custom-plan session: not a lift of the day, which the snapshot lists), not already in the
 * session or pending, and at most 8 added. Checked under the live lock in
 * the same step as the append, so two racing adds can't both pass.
 */
async function addLift(strapi: Core.Strapi, grant: AccessGrant, input: { clientId: string; exerciseId: string }, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    if (!takes(view, 'add_lift')) return answer(view, 'update_app', SAY.updateApp);
    const id = input.exerciseId;
    if (!isCatalogLift(id)) return answer(view, 'unknown_lift', SAY.unknownLift);
    if (voiceAddGated(id)) return answer(view, 'add_on_phone', SAY.addOnPhone);
    // The built-in slots are the plan's own lifts, except in a custom-plan session, whose plan lifts are
    // the day's, all in the snapshot (training-plans.md §8, mcp-voice-control.md §2)
    if (view.snapshot.customPlan !== true && (SLOTS as readonly string[]).includes(id)) return answer(view, 'already_added', SAY.alreadyAdded);
    const undone = undoneIn(view.rows);
    const adds = view.rows.filter((r) => r.kind === 'add_lift' && r.addExercise && !undone.has(r.clientId));
    const inSnapshot = new Set([...view.snapshot.exercises.map((e) => e.exerciseId), ...view.snapshot.queue.map((r) => r.exerciseId)]);
    // A lift a voice skip took out is still today's (mcp-voice-control.md §6), pending or applied, even
    // once the phone's snapshot no longer lists it; a skip the phone refused or one undone took nothing out
    const skipped = view.rows.some((r) => r.kind === 'skip_lift' && r.status !== 'refused' && r.expectedExercise === id && !undone.has(r.clientId));
    if (inSnapshot.has(id) || skipped || adds.some((r) => r.addExercise === id)) return answer(view, 'already_added', SAY.alreadyAdded);
    // Pending adds count toward the cap (QA 3 on #778), and applied ones the phone hasn't published yet
    const published = view.snapshot.added ?? view.snapshot.exercises.filter((e) => e.added).length;
    const unpublished = adds.filter((r) => !inSnapshot.has(r.addExercise as string)).length;
    if (published + unpublished >= LIVE_MAX_ADDED) return answer(view, 'too_many_added', SAY.tooManyAdded);
    await append(strapi, grant, view, input.clientId, { kind: 'add_lift', addExercise: id }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    return answer(after, 'saved', `Added ${object(id)}. It’s at the end of today’s workout once your phone catches up.`);
  });
}

/**
 * `start_workout` (§3): a start request the phone offers as a card the next time it's opened; never a
 * start. One per user, replaced by a newer one, under the owner's live lock (the snapshot PUT takes
 * it too, so a session opening in between leaves no request). A repeated `clientId` answers its
 * first result from the audit row and stores nothing, so a retry never brings back a replaced one.
 */
async function startWorkout(strapi: Core.Strapi, grant: AccessGrant, input: { clientId: string; repeat?: boolean }, now: () => Date): Promise<LiveAnswer> {
  mustAllow(grant, 'write');
  const at = now();
  return withLiveLock(strapi, grant.userId, async () => {
    const seen = (await strapi.db.query(AUDIT).findOne({ where: { grantId: grant.grantId, tool: 'start_workout', entryDocumentId: input.clientId, status: 'requested' }, select: ['id'] })) as { id: number } | null;
    if (seen) return answer(null, 'requested', SAY.requested);
    const taken = (await strapi.db.query(LIVE_START).findOne({ where: { clientId: input.clientId }, select: ['ownerId', 'grantId'] })) as { ownerId: number; grantId: number } | null;
    if (taken && (Number(taken.ownerId) !== grant.userId || Number(taken.grantId) !== grant.grantId)) throw new ToolError(TAKEN, 'conflict');
    if (taken) return answer(null, 'requested', SAY.requested);
    const view = await viewOf(strapi, grant.userId, at);
    if (view && !view.closed) return answer(view, 'already_in_workout', SAY.alreadyInWorkout);
    const data = { clientId: input.clientId, grantId: grant.grantId, kind: input.repeat === true ? 'repeat' : 'planned', at, expiresAt: new Date(at.getTime() + LIVE_START_TTL_MS) };
    const held = await strapi.db.query(LIVE_START).findOne({ where: { ownerId: grant.userId }, select: ['id'] });
    if (held) await strapi.db.query(LIVE_START).update({ where: { id: (held as { id: number }).id }, data });
    else await strapi.db.query(LIVE_START).create({ data: { ...data, owner: grant.userId, ownerId: grant.userId } });
    return answer(null, 'requested', SAY.requested);
  });
}

/**
 * The gym connector's reader and writers, bound to the verified grant (SEC-034): the tools get these
 * through the registry's context and never see `strapi`. Each checks the grant itself (the gym
 * connector, the level, the gym wording), on top of the registry hiding the tool.
 */
export interface LiveOps {
  status?(): Promise<LiveAnswer>;
  logSet?(input: LogSetInput): Promise<LiveAnswer>;
  doLater?(input: { clientId: string }): Promise<LiveAnswer>;
  undoLast?(input: { clientId: string }): Promise<LiveAnswer>;
  endWorkout?(input: { clientId: string; confirm?: boolean }): Promise<LiveAnswer>;
  skipLift?(input: { clientId: string; confirm?: boolean }): Promise<LiveAnswer>;
  setNextWeight?(input: SetWeightInput): Promise<LiveAnswer>;
  addLift?(input: { clientId: string; exerciseId: string }): Promise<LiveAnswer>;
  startWorkout?(input: { clientId: string; repeat?: boolean }): Promise<LiveAnswer>;
  rateSet?(input: RateSetInput): Promise<LiveAnswer>;
}

export const liveReader = (strapi: Core.Strapi, grant: AccessGrant, now: () => Date = () => new Date()) => async (): Promise<LiveAnswer> => {
  mustAllow(grant, 'read');
  return status(strapi, grant, now());
};

/** Which writer each live tool gets: only its own. */
export const LIVE_TOOL_WRITERS = {
  log_set: 'logSet',
  do_later: 'doLater',
  undo_last: 'undoLast',
  end_workout: 'endWorkout',
  skip_lift: 'skipLift',
  set_next_weight: 'setNextWeight',
  add_lift: 'addLift',
  start_workout: 'startWorkout',
  rate_set: 'rateSet',
} as const;

export const liveWriters =
  (strapi: Core.Strapi, now: () => Date = () => new Date()) =>
  (grant: AccessGrant, tool: string): LiveOps => {
    const all: Required<Omit<LiveOps, 'status'>> = {
      logSet: (input) => logSet(strapi, grant, input, now),
      doLater: (input) => doLater(strapi, grant, input, now),
      undoLast: (input) => undoLast(strapi, grant, input, now),
      endWorkout: (input) => endWorkout(strapi, grant, input, now),
      skipLift: (input) => skipLift(strapi, grant, input, now),
      setNextWeight: (input) => setNextWeight(strapi, grant, input, now),
      addLift: (input) => addLift(strapi, grant, input, now),
      startWorkout: (input) => startWorkout(strapi, grant, input, now),
      rateSet: (input) => rateSet(strapi, grant, input, now),
    };
    if (!Object.prototype.hasOwnProperty.call(LIVE_TOOL_WRITERS, tool)) return Object.freeze({});
    const method = LIVE_TOOL_WRITERS[tool as keyof typeof LIVE_TOOL_WRITERS];
    return Object.freeze({ [method]: all[method] });
  };

// ——— The app's side (§2, §3) ———

export type PutOutcome = { ok: true } | { ok: false; code: 'stale_snapshot'; heldVersion: number } | { ok: false; code: 'held_by_other_session' };

/**
 * `PUT /api/me/live-session` (§2), under the owner's live lock, in one transaction. The version and
 * takeover checks are **one conditional update**: it replaces the held snapshot only when it's the
 * same session with an equal or higher version, or another session opened later, or a stale one.
 * So of two racing PUTs one wins, and the loser's 409 says why. A takeover marks the old session's
 * pending commands `refused` with `not_this_session` in the same transaction. One row per owner (a
 * unique `ownerId`).
 */
export async function putSnapshot(strapi: Core.Strapi, userId: number, snapshot: LiveSnapshot, now: Date): Promise<PutOutcome> {
  return withLiveLock(strapi, userId, async () => {
    const openedAt = new Date(snapshot.openedAt);
    const data = { sessionClientId: snapshot.sessionClientId, openedAt, version: snapshot.version, snapshot, receivedAt: now };
    const held = await sessionOf(strapi, userId);
    if (!held) {
      await strapi.db.query(LIVE_SESSION).create({ data: { ...data, owner: userId, ownerId: userId } });
      await clearStartRequest(strapi, userId);
      return { ok: true };
    }
    const updated = (await strapi.db.query(LIVE_SESSION).updateMany({
      where: {
        $and: [
          { ownerId: userId },
          {
            $or: [
              { sessionClientId: snapshot.sessionClientId, version: { $lte: snapshot.version } },
              { sessionClientId: { $ne: snapshot.sessionClientId }, openedAt: { $lt: openedAt } },
              { sessionClientId: { $ne: snapshot.sessionClientId }, receivedAt: { $lt: new Date(now.getTime() - LIVE_STALE_MS) } },
            ],
          },
        ],
      },
      data,
    })) as { count: number };
    if (updated.count !== 1) {
      // The version it holds, so the phone can resume at heldVersion + 1 (App 1 on #803)
      return held.sessionClientId === snapshot.sessionClientId ? { ok: false, code: 'stale_snapshot', heldVersion: Number(held.version) } : { ok: false, code: 'held_by_other_session' };
    }
    if (held.sessionClientId !== snapshot.sessionClientId) {
      await refusePending(strapi, userId, { sessionClientId: held.sessionClientId }, 'not_this_session');
      await clearStartRequest(strapi, userId);
    }
    return { ok: true };
  });
}

/**
 * `DELETE /api/me/live-session` (§2): at Finish, discard and sign-out. With `session`, only that
 * session's snapshot goes (an old phone signing out never closes a newer one). Its still-pending
 * commands are marked `refused` with `session_closed`, as the phone would (first write wins).
 */
export async function deleteSnapshot(strapi: Core.Strapi, userId: number, session: string | null): Promise<void> {
  await withLiveLock(strapi, userId, async () => {
    const held = await sessionOf(strapi, userId);
    if (!held || (session !== null && held.sessionClientId !== session)) return;
    await strapi.db.query(LIVE_SESSION).deleteMany({ where: { id: held.id } });
    await refusePending(strapi, userId, { sessionClientId: held.sessionClientId }, 'session_closed');
  });
}

// ——— Start requests, the app's side (mcp-voice-control.md §3) ———

/** A snapshot PUT that opens a session clears the start request, in its transaction (QA 3 on #778). */
async function clearStartRequest(strapi: Core.Strapi, userId: number): Promise<void> {
  await strapi.db.query(LIVE_START).deleteMany({ where: { ownerId: userId } });
}

/**
 * `GET /api/me/live-start-request`: the live request, or null (404) when there's none, it has expired
 * (`now >= expiresAt`), or its grant may no longer write gym (revoked, lowered, sharing off).
 */
export async function startRequestOf(strapi: Core.Strapi, userId: number, now: Date): Promise<{ clientId: string; kind: 'planned' | 'repeat'; at: string; expiresAt: string } | null> {
  const row = (await strapi.db.query(LIVE_START).findOne({ where: { ownerId: userId } })) as { clientId: string; grantId: number; kind: 'planned' | 'repeat'; at: string | Date; expiresAt: string | Date } | null;
  if (!row || now.getTime() >= ms(row.expiresAt)) return null;
  if (!(await liveWriteGrantIds(strapi, userId)).includes(Number(row.grantId))) return null;
  return { clientId: row.clientId, kind: row.kind, at: iso(row.at), expiresAt: iso(row.expiresAt) };
}

/** `DELETE /api/me/live-start-request?clientId=`: only that request, so a newer one stays (QA 3 on #778). */
export async function deleteStartRequest(strapi: Core.Strapi, userId: number, clientId: string): Promise<void> {
  await withLiveLock(strapi, userId, async () => {
    await strapi.db.query(LIVE_START).deleteMany({ where: { ownerId: userId, clientId } });
  });
}

/** `GET /api/me/live-commands?session=` (§3): the session's pending commands of live grants, oldest first, at most 50. */
export async function pendingCommands(strapi: Core.Strapi, userId: number, session: string): Promise<LiveCommand[]> {
  await refuseDeadGrantCommands(strapi, userId);
  const rows = (await strapi.db.query(LIVE_COMMAND).findMany({
    where: { ownerId: userId, sessionClientId: session, status: 'pending' },
    orderBy: [{ id: 'asc' }],
    limit: LIVE_MAX_PENDING,
  })) as CommandRow[];
  return rows.map(commandOf);
}

/**
 * `POST /api/me/live-commands/:clientId/result` (§3): the first write wins, by a conditional
 * update (`WHERE status = 'pending'`); a command already marked keeps its first result. Null when
 * it isn't the caller's. Under the owner's live lock, in one transaction: a dead grant's commands
 * (revoked, below write, sharing off, not in good standing) are refused `invalid` first, so the
 * phone can't apply one; and the change row (§8a) follows only when this update changed the
 * command (QA 3 on #547: its affected-row count), so a losing result never lands there.
 */
export async function markCommand(
  strapi: Core.Strapi,
  userId: number,
  clientId: string,
  result: { status: 'applied' | 'refused'; refusal?: string | null }
): Promise<{ clientId: string; status: string; refusal: string | null } | null> {
  return withLiveLock(strapi, userId, async () => {
    await refuseDeadInLock(strapi, userId);
    const { count } = (await strapi.db.query(LIVE_COMMAND).updateMany({
      where: { clientId, ownerId: userId, status: 'pending' },
      // resultAt: when the phone applied it, so a stored snapshot from before still replays it (viewOf)
      data: { status: result.status, refusal: result.status === 'refused' ? (result.refusal ?? null) : null, resultAt: new Date() },
    })) as { count: number };
    if (count === 1) await followOnChanges(strapi, userId, [clientId], result.status);
    const row = (await strapi.db.query(LIVE_COMMAND).findOne({ where: { clientId, ownerId: userId }, select: ['clientId', 'status', 'refusal'] })) as { clientId: string; status: string; refusal: string | null } | null;
    return row ? { clientId: row.clientId, status: row.status, refusal: row.refusal ?? null } : null;
  });
}

/** Whether the user has a live grant that may log sets: the PUT's `voice` (§2). */
export const hasVoice = async (strapi: Core.Strapi, userId: number): Promise<boolean> => (await liveWriteGrantIds(strapi, userId)).length > 0;

/**
 * The daily purge (§3): commands older than 7 days, and snapshots not updated for as long (a
 * snapshot closes within hours; nothing keeps one). A command purged while still `pending`, so
 * never settled, has its change row's `liveStatus` set to null (unknown) in the same transaction;
 * a settled one's row keeps its status for the rest of its 30 days (§8a). A command's `clientId` is
 * unique, so it names one gym change row. Answers how many of each.
 */
export async function purgeLive(strapi: Core.Strapi, now = new Date()): Promise<{ commands: number; sessions: number }> {
  const cutoff = new Date(now.getTime() - LIVE_COMMAND_RETENTION_DAYS * DAY);
  const commands = (await strapi.db.transaction(async () => {
    const unsettled = (await strapi.db.query(LIVE_COMMAND).findMany({ where: { at: { $lt: cutoff }, status: 'pending' }, select: ['clientId'] })) as Array<{ clientId: string }>;
    for (let i = 0; i < unsettled.length; i += 500) {
      const ids = unsettled.slice(i, i + 500).map((r) => r.clientId);
      await strapi.db.query(CHANGE).updateMany({ where: { type: 'gym', entryDocumentId: { $in: ids } }, data: { liveStatus: null } });
    }
    return ((await strapi.db.query(LIVE_COMMAND).deleteMany({ where: { at: { $lt: cutoff } } })) as { count: number }).count;
  })) as number;
  const sessions = ((await strapi.db.query(LIVE_SESSION).deleteMany({ where: { receivedAt: { $lt: cutoff } } })) as { count: number }).count;
  // mcp-voice-control.md §3: expired start requests
  await strapi.db.query(LIVE_START).deleteMany({ where: { expiresAt: { $lte: now } } });
  return { commands, sessions };
}
