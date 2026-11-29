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
 */
import { and, asc, desc, eq, getTableColumns } from 'drizzle-orm';

import { ApiError } from '../api/client';
import { nowIso } from './clock';
import type { Db } from './db';
import {
  dayOffs,
  mealEntries,
  outbox,
  savedMeals,
  weightEntries,
  type EntityName,
  type OutboxOpKind,
} from './schema';

/** Every synced entity is pushed and pulled (recipes are not synced: TanStack Query, task E2). */
export type PushEntity = EntityName;
export const PUSH_ENTITIES: readonly PushEntity[] = ['meal_entries', 'weight_entries', 'saved_meals', 'day_offs'];

export const ENTITY_TABLES = {
  meal_entries: mealEntries,
  weight_entries: weightEntries,
  saved_meals: savedMeals,
  day_offs: dayOffs,
} as const;
export type EntityTable = (typeof ENTITY_TABLES)[EntityName];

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

const validators = new Map<PushEntity, OutboxValidator>();

/** Register the validator for an entity (the shared *Input schemas get wired here later). Returns unregister. */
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
    const validate = opts.validate ?? validators.get(entity);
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
  if (op === 'create') {
    tx.insert(table)
      .values({ ...pickColumns(table, payload), clientId, updatedAt: stamp, deletedAt: null } as never)
      .run();
  } else {
    tx.update(table)
      .set({ ...pickColumns(table, payload), updatedAt: stamp } as never)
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
  if (op === 'update') {
    if (last.op === 'delete') return void append(); // unreachable: the row is tombstoned
    tx.update(outbox)
      .set({ payload: { ...last.payload, ...payload } })
      .where(eq(outbox.id, last.id))
      .run();
    return;
  }
  // op === 'delete'
  if (last.op === 'create') {
    if (last.sentAt) return void append();
    tx.delete(outbox)
      .where(and(eq(outbox.entity, entity), eq(outbox.clientId, clientId)))
      .run();
    return;
  }
  if (last.op === 'update') {
    tx.update(outbox).set({ op: 'delete', payload }).where(eq(outbox.id, last.id)).run();
  }
  // last.op === 'delete': already deleting; unreachable (row tombstoned)
}

/** Pending ops, oldest first (the order flush sends them in): autoincrement id order, never wall clock. */
export function listOps(db: Db) {
  return db.select().from(outbox).orderBy(asc(outbox.id)).all();
}
