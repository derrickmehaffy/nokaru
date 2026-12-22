/**
 * Outbox: every local write is a local row change plus an outbox op, committed
 * together in one transaction (so a crash can never leave one without the other).
 *
 * Coalescing, per (entity, clientId) — ops for different clientIds never merge:
 *  - create + update  → one create with the merged payload
 *  - update + update  → one update with the merged payload
 *  - create + delete  → both removed (nothing is ever sent) — UNLESS the create
 *                       may already be on the server (`sentAt` set: it was put on
 *                       the wire at least once and never acked). Then the delete is
 *                       appended, so flush resolves the create (POST or 409) and
 *                       tombstones it.
 *  - update + delete  → a single delete
 *
 * An op being sent while a new op coalesces into it is safe: flush compares the
 * op against what it sent before removing it (see sync.ts).
 *
 * Failed ops (status 'failed': a 400, or a clientId that collides twice) are skipped
 * by flush, and later ops on the same clientId wait behind them. A new local edit
 * still coalesces into a failed op, and that re-arms it (status back to 'pending'):
 *  - update into a failed create/update → merged, pending again (the edit may fix it);
 *  - delete onto a failed update        → becomes a pending delete;
 *  - delete onto a failed create        → both removed: a 400 or a foreign-clientId
 *                                         collision means the server never stored it.
 * listFailedOps / failedCount / retryFailedOp / discardFailedOp are the D1 banner's API.
 */
import { and, asc, count, desc, eq, getTableColumns } from 'drizzle-orm';

import { ApiError } from '../api/client';
import { nowIso } from './clock';
import type { Db } from './db';
import { workoutSessions } from '../features/gym/schema';
import { gyms } from '../features/gyms/schema';
import { checkIns } from '../features/checkin/schema';
import { dailySteps } from '../features/health/schema';
import { myFoods } from '../features/foods/schema';
import { waterEntries } from '../features/water/schema';
import { activitySessions } from '../features/activity/schema';
import { userRecipes } from '../features/recipes/mine/schema';
import { sleepNights } from '../features/health/sleep/schema';
import { bodyMeasurements } from '../features/progress/body/schema';
import { keptLifts } from '../features/gym/keptLiftsSchema';
import { trainingPlans } from '../features/gym/trainingPlansSchema';
import { dayTags } from '../features/daytags/schema';
import { warmupTemplates } from '../features/gym/warmupTemplatesSchema';
import { pauses } from '../features/pauses/schema';
import { validateInput } from './inputValidators';
import { bumpOutbox } from '../state/syncStatus';
import {
  dayOffs,
  mealEntries,
  outbox,
  savedMeals,
  syncState,
  weightEntries,
  type EntityName,
  type OutboxOpKind,
} from './schema';

/** Every synced entity is pushed and pulled (recipes are not synced: TanStack Query, task E2). */
export type PushEntity = EntityName;
export const PUSH_ENTITIES: readonly PushEntity[] = [
  'meal_entries',
  'weight_entries',
  'saved_meals',
  'day_offs',
  'gyms',
  'workout_sessions',
  'check_ins',
  'daily_steps',
  'water_entries',
  'my_foods',
  'activity_sessions',
  'user_recipes',
  'sleep_nights',
  'body_measurements',
  'kept_lifts',
  'training_plans',
  'day_tags',
  'warmup_templates',
  'pauses',
];

export const ENTITY_TABLES = {
  meal_entries: mealEntries,
  weight_entries: weightEntries,
  saved_meals: savedMeals,
  day_offs: dayOffs,
  gyms,
  workout_sessions: workoutSessions,
  check_ins: checkIns,
  daily_steps: dailySteps,
  water_entries: waterEntries,
  my_foods: myFoods,
  activity_sessions: activitySessions,
  user_recipes: userRecipes,
  sleep_nights: sleepNights,
  body_measurements: bodyMeasurements,
  kept_lifts: keptLifts,
  training_plans: trainingPlans,
  day_tags: dayTags,
  warmup_templates: warmupTemplates,
  pauses,
} as const;
export type EntityTable = (typeof ENTITY_TABLES)[EntityName];

/**
 * entity → { ref field → the local-only column that keeps the target's clientId when
 * the ref went out as null because the target's create had failed } (refs.ts, backfill).
 * Every column here is in LOCAL_ONLY_FIELDS (sync.ts): never requested, never sent,
 * never pulled over. Defined here (re-exported by refs.ts) because writeOp clears it.
 */
export const REF_KEEP_COLUMNS: Partial<Record<EntityName, Record<string, string>>> = {
  workout_sessions: { gymId: 'gymClientId' },
};

/**
 * Keys the server refuses in one update (meal-finetune.md §C: a correction with numbers is 400
 * `correction_with_numbers`; with a label it would race the label's exactness). An update that
 * would bring the two sides together starts its own op instead of coalescing; flush sends ops for
 * one clientId in order, so the later one still wins.
 */
export const NEVER_TOGETHER: Partial<Record<PushEntity, readonly [readonly string[], readonly string[]]>> = {
  meal_entries: [['correction'], ['items', 'calories', 'proteinG', 'label']],
  // The heart-rate patch never rides with a full sets/cardio edit (activity.md §2: 400 together)
  workout_sessions: [['setHeartRates', 'cardioEnrichment'], ['sets', 'cardio']],
};
const clashes = (entity: PushEntity, a: Record<string, unknown>, b: Record<string, unknown>) => {
  const pair = NEVER_TOGETHER[entity];
  if (!pair) return false;
  const has = (p: Record<string, unknown>, keys: readonly string[]) => keys.some((k) => k in p);
  return (has(a, pair[0]) && has(b, pair[1])) || (has(a, pair[1]) && has(b, pair[0]));
};

/** Keys a create never carries: an update holding one stays its own op after a pending create. */
export const UPDATE_ONLY: Partial<Record<PushEntity, readonly string[]>> = {
  meal_entries: ['correction'],
  // ifSetsRev: Edit sets' precondition (gym.md workout-sessions `setsRev`), on a PUT only
  workout_sessions: ['setHeartRates', 'cardioEnrichment', 'ifSetsRev'],
  user_recipes: ['reestimate'],
};

/** Fields the server owns after create; never sent in PUT bodies (roadmap §3.4). */
export const IMMUTABLE_FIELDS = ['clientId', 'owner'] as const;

export interface OutboxOp {
  entity: PushEntity;
  clientId: string;
  op: OutboxOpKind;
  /** create: the full *Input; update: the changed fields; delete: optional { deletedAt }. */
  payload?: Record<string, unknown>;
}

/**
 * Returns zod-style issues when the payload is invalid, or null/undefined/[] when valid.
 * `op` is 'create' or 'update' (validate updates with the schema's `.partial()`).
 */
export type OutboxValidator = (
  entity: PushEntity,
  payload: Record<string, unknown>,
  op: Exclude<OutboxOpKind, 'delete'>,
) => unknown[] | null | undefined;

/** Overrides; every entity falls back to validateInput (the zod *Input schemas, inputValidators.ts). */
const validators = new Map<PushEntity, OutboxValidator>();

/** Override the validator for an entity (the default is validateInput). Returns unregister (restores it). */
export function registerValidator(entity: PushEntity, fn: OutboxValidator): () => void {
  validators.set(entity, fn);
  return () => {
    if (validators.get(entity) === fn) validators.delete(entity);
  };
}

type Listener = () => void;
const enqueuedListeners = new Set<Listener>();

/** Fires after every committed enqueue (useSyncTriggers debounces a flush on it). Returns unsubscribe. */
export function onEnqueued(listener: Listener): () => void {
  enqueuedListeners.add(listener);
  return () => void enqueuedListeners.delete(listener);
}

/** Keeps only keys that are columns of the table (clientId excluded). */
export function pickColumns(table: EntityTable, data: Record<string, unknown>): Record<string, unknown> {
  const cols = getTableColumns(table);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(data)) {
    if (key in cols && key !== 'clientId') out[key] = data[key];
  }
  return out;
}

export function withoutImmutable(payload: Record<string, unknown>): Record<string, unknown> {
  const out = { ...payload };
  for (const k of IMMUTABLE_FIELDS) delete out[k];
  return out;
}

/** Any (entity, clientId) op still waiting? */
export function hasPendingOps(db: Db, entity: EntityName, clientId: string): boolean {
  return !!db
    .select({ id: outbox.id })
    .from(outbox)
    .where(and(eq(outbox.entity, entity), eq(outbox.clientId, clientId)))
    .get();
}

/**
 * The (entity, clientId) op, if any is still waiting, and whether a send to the server has
 * been tried for it (an attempt counted, an error recorded, or failed). A ref still waiting
 * for its target counts as not tried.
 */
export function pendingOpState(db: Db, entity: EntityName, clientId: string): { pending: boolean; attempted: boolean } {
  const rows = db
    .select({ attempts: outbox.attempts, lastError: outbox.lastError, status: outbox.status })
    .from(outbox)
    .where(and(eq(outbox.entity, entity), eq(outbox.clientId, clientId)))
    .all();
  if (rows.length === 0) return { pending: false, attempted: false };
  return { pending: true, attempted: rows.some((r) => r.attempts > 0 || r.lastError != null || r.status === 'failed') };
}

function invalid(message: string, issues?: unknown[]): ApiError {
  return new ApiError('invalid', { message, issues });
}

/**
 * Applies the write to the local row and records (or coalesces) the outbox op,
 * atomically. Throws ApiError('invalid') — without writing anything — when the
 * validator rejects the payload or the op doesn't fit the local row's state.
 */
export async function enqueue(db: Db, input: OutboxOp, opts: { validate?: OutboxValidator } = {}): Promise<void> {
  const { entity, op } = input;
  if (!PUSH_ENTITIES.includes(entity)) throw invalid(`${entity} is not a synced entity`);
  const stamp = nowIso();
  const payload = normalizePayload(input, stamp);

  if (op !== 'delete') {
    const validate = opts.validate ?? validators.get(entity) ?? validateInput;
    const issues = validate?.(entity, payload, op);
    if (issues && issues.length > 0) throw invalid(`Invalid ${entity} ${op}`, issues);
  }

  db.transaction((tx) => writeOp(tx as unknown as Db, input, payload, stamp));
  emitEnqueued();
}

function normalizePayload(input: OutboxOp, stamp: string): Record<string, unknown> {
  if (input.op === 'create') return { ...input.payload, clientId: input.clientId };
  if (input.op === 'update') return withoutImmutable(input.payload ?? {});
  return { deletedAt: (input.payload?.deletedAt as string | undefined) ?? stamp };
}

/**
 * Same as enqueue, but runs inside the caller's transaction and skips the
 * validator (used by sync when it resolves natural-key clashes). The caller
 * calls emitEnqueued() after its transaction commits.
 */
export function enqueueInTx(tx: Db, input: OutboxOp): void {
  const stamp = nowIso();
  writeOp(tx, input, normalizePayload(input, stamp), stamp);
}

export function emitEnqueued(): void {
  bumpOutbox();
  for (const l of [...enqueuedListeners]) {
    try {
      l();
    } catch {
      // a faulty listener must not fail the write
    }
  }
}

function writeOp(tx: Db, input: OutboxOp, payload: Record<string, unknown>, stamp: string): void {
  const { entity, clientId, op } = input;
  const table = ENTITY_TABLES[entity];
  const row = tx.select().from(table).where(eq(table.clientId, clientId)).get();
  if (op === 'create' && row) throw invalid(`${entity} ${clientId} already exists`);
  if (op !== 'create' && (!row || row.deletedAt)) throw invalid(`${entity} ${clientId} is missing or deleted`);

  // 1. The local row (the UI reads this immediately; never awaits the network).
  //    A local write of a ref field is the user's choice: it clears the field's keep
  //    column, so a later backfill (refs.ts) can never undo it.
  const cleared: Record<string, null> = {};
  for (const [field, col] of Object.entries(REF_KEEP_COLUMNS[entity] ?? {})) {
    if (op !== 'delete' && field in payload) cleared[col] = null;
  }
  if (op === 'create') {
    tx.insert(table)
      .values({ ...pickColumns(table, payload), ...cleared, clientId, updatedAt: stamp, deletedAt: null } as never)
      .run();
  } else {
    tx.update(table)
      .set({ ...pickColumns(table, payload), ...cleared, updatedAt: stamp } as never)
      .where(eq(table.clientId, clientId))
      .run();
  }

  // 2. The outbox op, coalesced with the latest pending op for this clientId.
  //    Order is the autoincrement id alone: a wall-clock jump must never reorder ops.
  const last = tx
    .select()
    .from(outbox)
    .where(and(eq(outbox.entity, entity), eq(outbox.clientId, clientId)))
    .orderBy(desc(outbox.id))
    .get();
  const append = () => tx.insert(outbox).values({ entity, clientId, op, payload, createdAt: stamp }).run();

  if (!last || op === 'create') return void append();
  const failed = last.status === 'failed';
  // A new local edit re-arms a failed op it coalesces into.
  const rearm = failed ? { status: 'pending' as const, failedAt: null, issues: null, nextAttemptAt: null } : {};
  if (op === 'update') {
    if (last.op === 'delete') return void append(); // unreachable: the row is tombstoned
    if (last.op === 'update' && clashes(entity, last.payload ?? {}, payload)) return void append();
    // An update-only key never folds into a create (the server ignores it there).
    if (last.op === 'create' && UPDATE_ONLY[entity]?.some((k) => k in payload)) return void append();
    // A sets precondition stays the oldest queued one: a later edit was made on top of this one,
    // which the server hasn't seen yet, so the base the server checks is still the first edit's
    const keepBase = last.payload && 'ifSetsRev' in last.payload && 'ifSetsRev' in payload ? { ifSetsRev: last.payload.ifSetsRev } : {};
    tx.update(outbox)
      .set({ payload: { ...last.payload, ...payload, ...keepBase }, ...rearm })
      .where(eq(outbox.id, last.id))
      .run();
    return;
  }
  // op === 'delete'
  if (last.op === 'create') {
    // A failed create was refused (400) or collided with another account: never stored.
    if (last.sentAt && !failed) return void append();
    tx.delete(outbox)
      .where(and(eq(outbox.entity, entity), eq(outbox.clientId, clientId)))
      .run();
    return;
  }
  if (last.op === 'update') {
    tx.update(outbox).set({ op: 'delete', payload, ...rearm }).where(eq(outbox.id, last.id)).run();
  }
  // last.op === 'delete': already deleting; unreachable (row tombstoned)
}

/** Pending ops, oldest first (the order flush sends them in): autoincrement id order, never wall clock. */
export function listOps(db: Db) {
  return db.select().from(outbox).orderBy(asc(outbox.id)).all();
}

// ---------------------------------------------------------------------------
// Failed ops (the D1 banner reads these; no UI here)

/** Failed ops, oldest first. */
export function listFailedOps(db: Db) {
  return db.select().from(outbox).where(eq(outbox.status, 'failed')).orderBy(asc(outbox.id)).all();
}

/** The failed-op count as a query builder, for drizzle's useLiveQuery: `useLiveQuery(failedCountQuery(db))`. */
export function failedCountQuery(db: Db) {
  return db.select({ n: count() }).from(outbox).where(eq(outbox.status, 'failed'));
}

/** How many ops are failed right now. */
export function failedCount(db: Db): number {
  return failedCountQuery(db).get()?.n ?? 0;
}

/**
 * Puts a failed op back in the queue (pending, due now), then triggers a flush. False if
 * it isn't failed. The re-key count is reset too: a create that failed on a second
 * clientId collision may re-key once more.
 */
export function retryFailedOp(db: Db, id: number): boolean {
  const res = db
    .update(outbox)
    .set({ status: 'pending', failedAt: null, issues: null, nextAttemptAt: null, rekeys: 0 })
    .where(and(eq(outbox.id, id), eq(outbox.status, 'failed')))
    .run() as { changes?: number };
  const ok = (res.changes ?? 0) > 0;
  if (ok) emitEnqueued();
  return ok;
}

/**
 * Drops a failed op, in one transaction. False if it isn't failed.
 *  - create, no documentId: the local row and every op on that clientId are removed
 *    (the server never stored it).
 *  - create with a documentId (the server has the row): the row is tombstoned locally
 *    and its ops are replaced by one pending delete, so the server converges too.
 *  - update/delete: the op is removed and the entity's pull cursor is reset, so the next
 *    pull restores the server's version of the row (we don't keep the old values).
 */
export function discardFailedOp(db: Db, id: number): boolean {
  let enqueued = false;
  const ok = db.transaction((txRaw) => {
    const tx = txRaw as unknown as Db;
    const o = tx
      .select()
      .from(outbox)
      .where(and(eq(outbox.id, id), eq(outbox.status, 'failed')))
      .get();
    if (!o) return false;
    const table = ENTITY_TABLES[o.entity];
    const sameRow = and(eq(outbox.entity, o.entity), eq(outbox.clientId, o.clientId));
    if (o.op === 'create') {
      const row = tx.select({ documentId: table.documentId }).from(table).where(eq(table.clientId, o.clientId)).get();
      tx.delete(outbox).where(sameRow).run();
      if (row?.documentId) {
        const stamp = nowIso();
        tx.update(table)
          .set({ deletedAt: stamp, updatedAt: stamp } as never)
          .where(eq(table.clientId, o.clientId))
          .run();
        tx.insert(outbox)
          .values({ entity: o.entity, clientId: o.clientId, op: 'delete', payload: { deletedAt: stamp }, createdAt: stamp })
          .run();
        enqueued = true;
      } else {
        tx.delete(table).where(eq(table.clientId, o.clientId)).run();
      }
    } else {
      tx.delete(outbox).where(eq(outbox.id, id)).run();
      tx.delete(syncState).where(eq(syncState.entity, o.entity)).run();
    }
    return true;
  });
  if (enqueued) emitEnqueued();
  return ok;
}
