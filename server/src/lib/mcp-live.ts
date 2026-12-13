import type { Core } from '@strapi/strapi';

import { ToolError } from '../plugins/end-users-mcp/server/services/registry';
import { accessAllowed, type AccessGrant } from '../plugins/end-users-mcp/server/services/tokens';
import { EXERCISE_LIBRARY } from '../shared/gym/library';
import { LIVE_STALE_MS, LiveCommand, LiveSnapshot, implausibleSet, projectLive, type LiveSetRef } from '../shared/gym/live';
import { CONSENT_GATED_UIDS, LIVE_COMMAND, LIVE_SESSION, allows, connectorOf, effectiveAreas, type Level } from './mcp-areas';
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

type Knex = Core.Strapi['db']['connection'];

/** The voice answers' statuses (§6). */
export type LiveStatus = 'in_workout' | 'all_done' | 'no_session' | 'saved' | 'needs_confirmation' | 'nothing_to_undo' | 'limit';

export interface LiveCurrent {
  exerciseId: string;
  /** The library's name, or null for a user exercise ("this exercise"). */
  exercise: string | null;
  setIndex: number;
  warmup: boolean;
  /** Working sets count from 1 ("set 2 of 3"); a warm-up counts among the warm-ups. Null when the snapshot doesn't say. */
  setNo: number | null;
  setsInExercise: number | null;
  reps: number | null;
  weight: number | null;
  unit: 'lb' | 'kg';
}

export interface LiveNext {
  exerciseId: string;
  exercise: string | null;
  sets: number;
  reps: number | null;
  weight: number | null;
  unit: 'lb' | 'kg';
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
const unitWord = (unit: 'lb' | 'kg', n: number) => (unit === 'lb' ? (n === 1 ? 'pound' : 'pounds') : n === 1 ? 'kilogram' : 'kilograms');
const num = (n: number) => String(Math.round(n * 100) / 100);
/** "8 at 60 pounds", or "8 reps" at body weight. */
const setPhrase = (reps: number | null, weight: number | null, unit: 'lb' | 'kg') => {
  if (reps === null) return weight ? `${num(weight)} ${unitWord(unit, weight)}` : 'as planned';
  return weight ? `${reps} at ${num(weight)} ${unitWord(unit, weight)}` : `${reps} ${reps === 1 ? 'rep' : 'reps'}`;
};
const setLabel = (c: LiveCurrent) => (c.setNo === null ? 'the next set' : c.warmup ? `warm-up ${c.setNo}` : c.setsInExercise ? `set ${c.setNo} of ${c.setsInExercise}` : `set ${c.setNo}`);
const exercisePhrase = (n: LiveNext) => `${object(n.exerciseId)}, ${n.sets} ${n.sets === 1 ? 'set' : 'sets'}${n.reps !== null ? ` of ${setPhrase(n.reps, n.weight, n.unit)}` : ''}`;

export const SAY = {
  noSession: 'You’re not in a workout. Start it in the app first.',
  limit: 'That’s the limit for now. Log the rest in the app.',
  allDone: 'Every set is done. Finish the workout in the app.',
  nothingToUndo: 'There’s no set I logged in the last 10 minutes to undo. You can untick it in the app.',
  phoneBehind: 'your phone will show it when you open Nokaru',
} as const;

// ——— The snapshot and the projection ———

type SessionRow = { id: number; ownerId: number; sessionClientId: string; openedAt: string | Date; version: number; snapshot: unknown; receivedAt: string | Date };
type CommandRow = {
  id: number;
  clientId: string;
  grantId: number;
  ownerId: number;
  sessionClientId: string;
  kind: 'set_done' | 'do_later' | 'undo';
  exerciseId: string | null;
  setIndex: number | null;
  reps: number | null;
  weight: number | string | null;
  unit: 'lb' | 'kg' | null;
  undoes: string | null;
  at: string | Date;
  status: 'pending' | 'applied' | 'refused';
  refusal: string | null;
  reportedAt: string | Date | null;
};

const iso = (v: string | Date) => (v instanceof Date ? v : new Date(v)).toISOString();
const ms = (v: string | Date) => (v instanceof Date ? v : new Date(v)).getTime();

/** A stored command as the phone reads it (§3, the shared `LiveCommand` shape). */
export const commandOf = (r: CommandRow): LiveCommand => {
  const set = r.kind === 'set_done';
  return {
    clientId: r.clientId,
    sessionClientId: r.sessionClientId,
    kind: r.kind,
    expectedSet: set && r.exerciseId !== null && r.setIndex !== null ? { exerciseId: r.exerciseId, setIndex: Number(r.setIndex) } : null,
    reps: set && r.reps !== null ? Number(r.reps) : null,
    weight: set && r.weight !== null ? Number(r.weight) : null,
    unit: set ? r.unit : null,
    undoes: r.kind === 'undo' ? r.undoes : null,
    at: iso(r.at),
  };
};

export const sessionOf = async (strapi: Core.Strapi, userId: number): Promise<SessionRow | null> =>
  (await strapi.db.query(LIVE_SESSION).findOne({ where: { ownerId: userId } })) as SessionRow | null;

/** Whether a snapshot is still open: updated within the last 3 hours (§2). */
export const isFresh = (row: Pick<SessionRow, 'receivedAt'>, now: Date): boolean => now.getTime() - ms(row.receivedAt) < LIVE_STALE_MS;

/**
 * The user's live grants that may append commands: on the gym connector, not revoked, with `gym`
 * at `write` in effect, on the gym wording, and the user's sharing on and in good standing (the
 * token check's own rule, `accessAllowed`; Security on #547). A command of any other grant is never
 * returned or applied (§3), so once sharing is off or the user is banned or demoted, none is.
 */
export async function liveWriteGrantIds(strapi: Core.Strapi, userId: number): Promise<number[]> {
  const grants = (await strapi.db.query(GRANT).findMany({
    where: { user: { id: userId }, revokedAt: null },
    select: ['id', 'areas', 'includeHealthConnect', 'connector', 'consentVersion'],
  })) as Array<{ id: number; areas: unknown; includeHealthConnect: boolean | null; connector: string | null; consentVersion: string | null }>;
  const wording = CONSENT_GATED_UIDS[LIVE_COMMAND] ?? [];
  const ids = grants
    .filter((g) => connectorOf(g.connector) === 'gym' && wording.includes(String(g.consentVersion)) && allows(effectiveAreas(g.areas, Boolean(g.includeHealthConnect), 'gym'), 'gym', 'write'))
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

/** The set's details from the snapshot (planned values, counted as the phone counts them). */
function detailOf(snapshot: LiveSnapshot, ref: LiveSetRef): LiveCurrent {
  for (const ex of snapshot.exercises) {
    if (ex.exerciseId !== ref.exerciseId) continue;
    const set = ex.sets.find((s) => s.setIndex === ref.setIndex);
    if (!set) continue;
    const sorted = [...ex.sets].sort((a, b) => a.setIndex - b.setIndex);
    const same = sorted.filter((s) => s.warmup === set.warmup);
    return {
      exerciseId: ref.exerciseId,
      exercise: libraryName(ref.exerciseId),
      setIndex: ref.setIndex,
      warmup: set.warmup,
      setNo: same.findIndex((s) => s.setIndex === set.setIndex) + 1,
      setsInExercise: same.length,
      reps: set.reps,
      weight: set.weight,
      unit: snapshot.units,
    };
  }
  const c = snapshot.current;
  if (c && c.exerciseId === ref.exerciseId && c.setIndex === ref.setIndex) {
    return { exerciseId: c.exerciseId, exercise: libraryName(c.exerciseId), setIndex: c.setIndex, warmup: c.warmup, setNo: c.setNo, setsInExercise: c.setsInExercise, reps: c.reps, weight: c.weight, unit: snapshot.units };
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
function nextOf(snapshot: LiveSnapshot, queue: LiveSetRef[]): LiveNext | null {
  if (queue.length === 0) return null;
  const first = queue.find((r) => !sameGroup(snapshot, r, queue[0]));
  if (!first) return null;
  const rest = queue.filter((r) => sameGroup(snapshot, r, first)).map((r) => detailOf(snapshot, r));
  const working = rest.filter((d) => !d.warmup);
  const head = working[0] ?? rest[0];
  return { exerciseId: first.exerciseId, exercise: libraryName(first.exerciseId), sets: Math.max(1, working.length), reps: head.reps, weight: head.weight, unit: snapshot.units };
}

interface View {
  row: SessionRow;
  snapshot: LiveSnapshot;
  /** The open session's pending commands of live grants, oldest first. */
  pending: CommandRow[];
  queue: LiveSetRef[];
  current: LiveCurrent | null;
  next: LiveNext | null;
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
  const ticked = new Map<string, LiveSetRef>();
  for (const r of rows) if (r.status === 'applied' && r.kind === 'set_done' && r.exerciseId !== null && r.setIndex !== null) ticked.set(r.clientId, { exerciseId: r.exerciseId, setIndex: Number(r.setIndex) });
  const projected = projectLive(snapshot, pending.map(commandOf), ticked);
  return { row, snapshot, pending, queue: projected.queue, current: projected.current ? detailOf(snapshot, projected.current) : null, next: nextOf(snapshot, projected.queue) };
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
  if (changed > 0) return 'That set changed on your phone, so I left it as it is.';
  return null;
}

/** "Goblet squat to a bench, set 2 of 3: 8 at 60 pounds." */
const currentSentence = (c: LiveCurrent) => `${Subject(c.exerciseId)}, ${setLabel(c)}: ${setPhrase(c.reps, c.weight, c.unit)}.`;

const join = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' ');

function answer(view: View | null, status: LiveStatus, say: string, extra: Partial<LiveAnswer> = {}): LiveAnswer {
  return { say, status, current: view?.current ?? null, next: view?.next ?? null, pendingOnPhone: view?.pending.length ?? 0, ...extra };
}

/** `workout_status` (§6): what's now and what's next, from the projection. */
async function status(strapi: Core.Strapi, grant: AccessGrant, now: Date): Promise<LiveAnswer> {
  const news = await refusalNews(strapi, grant.userId, grant.grantId, now);
  const view = await viewOf(strapi, grant.userId, now);
  if (!view) return answer(null, 'no_session', join(news, SAY.noSession));
  if (!view.current) return answer(view, 'all_done', join(news, SAY.allDone));
  const rest = view.pending.length === 0 && view.snapshot.restEndsAt ? Math.round((ms(view.snapshot.restEndsAt) - now.getTime()) / 1000) : 0;
  const tail = view.pending.length > 0 ? 'Your phone hasn’t caught up yet; it will when you open Nokaru.' : rest > 0 ? `Rest ${rest} seconds.` : null;
  return answer(view, 'in_workout', join(news, currentSentence(view.current), tail));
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

/** The grant may use the live types at `need`: the gym connector, `gym` at that level, and the gym wording (§7). */
function mustAllow(grant: Pick<AccessGrant, 'areas' | 'includeHealthConnect' | 'connector' | 'consentVersion'>, need: Exclude<Level, 'none'>) {
  const areas = effectiveAreas(grant.areas, grant.includeHealthConnect, connectorOf(grant.connector));
  if (!allows(areas, 'gym', need)) throw notAllowed();
  const wording = CONSENT_GATED_UIDS[need === 'write' ? LIVE_COMMAND : LIVE_SESSION] ?? [];
  if (!(typeof grant.consentVersion === 'string' && wording.includes(grant.consentVersion))) throw notAllowed();
}

type NewCommand = { kind: 'set_done' | 'do_later' | 'undo'; expectedSet?: LiveSetRef | null; reps?: number | null; weight?: number | null; unit?: 'lb' | 'kg' | null; undoes?: string | null };

/** Which tool appended each kind of command: the change row's `tool` (§8a). */
const TOOL_OF = { set_done: 'log_set', do_later: 'do_later', undo: 'undo_last' } as const;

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

/** "Next: set 3 of 3: 8 at 60 pounds." or, when the lift is finished, its last set and the next lift. */
function afterSentence(view: View, before: LiveCurrent): string {
  const c = view.current;
  if (!c) return 'That was the last set. Finish the workout in the app.';
  if (sameGroup(view.snapshot, before, c)) return `Next: ${setLabel(c)}: ${setPhrase(c.reps, c.weight, c.unit)}.`;
  // The lift that's now current, as "dumbbell row, 3 sets of 10 at 25 pounds"
  const next = nextOf(view.snapshot, [before, ...view.queue]) ?? toNext(view, c);
  return `That was the last set of ${object(before.exerciseId)}. Next: ${exercisePhrase(next)}.`;
}
const toNext = (view: View, c: LiveCurrent): LiveNext => {
  const sets = view.queue.filter((r) => sameGroup(view.snapshot, r, c)).map((r) => detailOf(view.snapshot, r)).filter((d) => !d.warmup).length;
  return { exerciseId: c.exerciseId, exercise: c.exercise, sets: Math.max(1, sets), reps: c.reps, weight: c.weight, unit: c.unit };
};

export interface LogSetInput {
  clientId: string;
  reps: number;
  weight?: number;
  unit?: 'lb' | 'kg';
  confirm?: boolean;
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
  const news = await refusalNews(strapi, grant.userId, grant.grantId, at);
  const out = await withLiveLock(strapi, grant.userId, async () => {
    const seen = await repeated(strapi, grant, clientId);
    const view = await viewOf(strapi, grant.userId, at);
    if (seen) return answer(view, 'saved', view ? `Saved; ${SAY.phoneBehind}.` : SAY.noSession, seen.kind === 'undo' && seen.undoes ? { undid: seen.undoes } : {});
    if (!view) return answer(null, 'no_session', SAY.noSession);
    if (view.pending.length >= LIVE_MAX_PENDING) return answer(view, 'limit', SAY.limit);
    return act(view, at);
  });
  return news ? { ...out, say: join(news, out.say) } : out;
}

/** `log_set` (§6): appends `set_done` for the projection's current set, or asks first. */
async function logSet(strapi: Core.Strapi, grant: AccessGrant, input: LogSetInput, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    const current = view.current;
    if (!current) return answer(view, 'all_done', SAY.allDone);
    const planUnit = view.snapshot.units;
    const unit = input.weight === undefined ? planUnit : (input.unit ?? planUnit);
    const weight = input.weight === undefined ? (current.weight ?? 0) : input.weight;
    const reps = input.reps;
    if (input.confirm !== true) {
      // A voice client may retry with a fresh id: the same numbers as this grant's last set, within
      // 60 seconds, ask first, so a retry never doubles a set and a real second one isn't swallowed
      const last = (await strapi.db.query(LIVE_COMMAND).findOne({
        where: { ownerId: grant.userId, grantId: grant.grantId, kind: 'set_done', at: { $gte: new Date(at.getTime() - LIVE_REPEAT_WINDOW_MS) } },
        orderBy: [{ id: 'desc' }],
      })) as CommandRow | null;
      if (last && Number(last.reps) === reps && Number(last.weight) === weight && last.unit === unit) {
        return answer(view, 'needs_confirmation', `You logged ${setPhrase(reps, weight, unit)} a moment ago. Log another set?`);
      }
      const odd = implausibleSet({ reps, weight: toUnit(weight, unit, planUnit), plannedWeight: current.weight ?? 0 });
      if (odd === 'reps_range') return answer(view, 'needs_confirmation', `${reps} ${reps === 1 ? 'rep' : 'reps'}? Tell me to log it, or say the right number.`);
      if (odd) {
        const planned = current.weight ?? 0;
        return answer(view, 'needs_confirmation', `${num(weight)} ${unitWord(unit, weight)}, not ${num(toUnit(planned, planUnit, unit))}? Tell me to log it, or say the right weight.`);
      }
    }
    await append(strapi, grant, view, input.clientId, { kind: 'set_done', expectedSet: { exerciseId: current.exerciseId, setIndex: current.setIndex }, reps, weight, unit }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    return answer(after, 'saved', join(`Saved ${setPhrase(reps, weight, unit)}; ${SAY.phoneBehind}.`, afterSentence(after, current)));
  });
}

/** `do_later` (§6): the current lift's remaining sets move to the end of the queue. */
async function doLater(strapi: Core.Strapi, grant: AccessGrant, input: { clientId: string }, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    const current = view.current;
    if (!current) return answer(view, 'all_done', SAY.allDone);
    await append(strapi, grant, view, input.clientId, { kind: 'do_later' }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    const c = after.current;
    const next = !c ? null : sameGroup(after.snapshot, c, current) ? 'It’s the only lift left.' : `Next: ${exercisePhrase(toNext(after, c))}.`;
    return answer(after, 'saved', join(`Moved ${object(current.exerciseId)} to later.`, next));
  });
}

/**
 * `undo_last` (§8): an `undo` for this grant's last `set_done` that's pending or applied, under 10
 * minutes old, in the open session, and not already undone. A refused one is skipped; none left is
 * `nothing_to_undo`, so it never queues an undo the phone can only refuse. Never an undo of an undo.
 */
async function undoLast(strapi: Core.Strapi, grant: AccessGrant, input: { clientId: string }, now: () => Date): Promise<LiveAnswer> {
  return command(strapi, grant, input.clientId, now, async (view, at) => {
    const mine = (await strapi.db.query(LIVE_COMMAND).findMany({
      where: { ownerId: grant.userId, grantId: grant.grantId, sessionClientId: view.row.sessionClientId, at: { $gte: new Date(at.getTime() - LIVE_UNDO_WINDOW_MS) } },
      orderBy: [{ id: 'desc' }],
      limit: 200,
    })) as CommandRow[];
    const undone = new Set(mine.filter((r) => r.kind === 'undo' && r.status !== 'refused' && r.undoes).map((r) => r.undoes as string));
    const target = mine.find((r) => r.kind === 'set_done' && (r.status === 'pending' || r.status === 'applied') && !undone.has(r.clientId));
    if (!target || target.exerciseId === null || target.setIndex === null) return answer(view, 'nothing_to_undo', SAY.nothingToUndo);
    await append(strapi, grant, view, input.clientId, { kind: 'undo', undoes: target.clientId }, at);
    const after = (await viewOf(strapi, grant.userId, at)) as View;
    const set = detailOf(after.snapshot, { exerciseId: target.exerciseId, setIndex: Number(target.setIndex) });
    return answer(after, 'saved', `Took back ${object(set.exerciseId)}, ${setLabel(set)}; it’s to do again, and ${SAY.phoneBehind}.`, { undid: target.clientId });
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
}

export const liveReader = (strapi: Core.Strapi, grant: AccessGrant, now: () => Date = () => new Date()) => async (): Promise<LiveAnswer> => {
  mustAllow(grant, 'read');
  return status(strapi, grant, now());
};

/** Which writer each live tool gets: only its own. */
export const LIVE_TOOL_WRITERS = { log_set: 'logSet', do_later: 'doLater', undo_last: 'undoLast' } as const;

export const liveWriters =
  (strapi: Core.Strapi, now: () => Date = () => new Date()) =>
  (grant: AccessGrant, tool: string): LiveOps => {
    const all: Required<Omit<LiveOps, 'status'>> = {
      logSet: (input) => logSet(strapi, grant, input, now),
      doLater: (input) => doLater(strapi, grant, input, now),
      undoLast: (input) => undoLast(strapi, grant, input, now),
    };
    if (!Object.prototype.hasOwnProperty.call(LIVE_TOOL_WRITERS, tool)) return Object.freeze({});
    const method = LIVE_TOOL_WRITERS[tool as keyof typeof LIVE_TOOL_WRITERS];
    return Object.freeze({ [method]: all[method] });
  };

// ——— The app's side (§2, §3) ———

export type PutOutcome = { ok: true } | { ok: false; code: 'stale_snapshot' | 'held_by_other_session' };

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
    if (updated.count !== 1) return { ok: false, code: held.sessionClientId === snapshot.sessionClientId ? 'stale_snapshot' : 'held_by_other_session' };
    if (held.sessionClientId !== snapshot.sessionClientId) await refusePending(strapi, userId, { sessionClientId: held.sessionClientId }, 'not_this_session');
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
      data: { status: result.status, refusal: result.status === 'refused' ? (result.refusal ?? null) : null },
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
  return { commands, sessions };
}
