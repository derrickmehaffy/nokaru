/**
 * Outbox references: a payload field that names another synced row. Offline, a
 * session can only name its gym by the gym's clientId (the server hasn't given it a
 * documentId yet). The server stores a documentId there, so flush resolves the ref
 * just before it sends (PM ruling Q2, docs/contracts/gym.md):
 *  - the target is synced (has a documentId): send the documentId;
 *  - the target's create is still queued (pending or backing off): wait. The op is
 *    skipped for this pass, with no attempt counted, and keeps its place;
 *  - the target's create failed, or the target is gone (created and deleted offline,
 *    or discarded): send null. A session is never held hostage by its gym;
 *  - any other value is sent as is: a documentId, even a dangling one, is a plain id
 *    (like a meal's `recipe`). The exception is a uuid v4 that names no local row:
 *    that is a clientId whose row was dropped, never a server documentId, so it is
 *    sent as null. The server never receives a clientId as a ref.
 * A 409 re-key moves the target to a new clientId; rekeyRefs moves the refs with it.
 *
 * Backfill (PM ruling: a session's gym is never lost). When a ref goes out as null
 * because its target's create had failed, the target's clientId is kept on the local
 * row in a local-only column (REF_KEEP_COLUMNS: workout_sessions.gymClientId, never
 * sent or requested). When the target's create later succeeds (the first time its
 * local row gets a documentId), backfillRefs enqueues an update setting the ref to the
 * documentId on every live row that kept it and doesn't name anything else yet.
 */
import { and, eq, isNull, or } from 'drizzle-orm';

import type { Db } from './db';
import { isUuidV4 } from './ids';
import { enqueueInTx, ENTITY_TABLES, type PushEntity } from './outbox';
import { outbox } from './schema';

/** entity → { payload field → the entity it names }. */
export const OUTBOX_REFS: Partial<Record<PushEntity, Record<string, PushEntity>>> = {
  workout_sessions: { gymId: 'gyms' },
};

/**
 * entity → { ref field → the local-only column that keeps the target's clientId when
 * the ref went out as null because the target's create had failed }. Every column here
 * is in LOCAL_ONLY_FIELDS (sync.ts): never requested, never sent, never pulled over.
 */
export const REF_KEEP_COLUMNS: Partial<Record<PushEntity, Record<string, string>>> = {
  workout_sessions: { gymId: 'gymClientId' },
};

export type Resolved =
  | {
      kind: 'send';
      payload: Record<string, unknown>;
      /** keep column → target clientId: refs sent as null whose target's create failed. */
      kept?: Record<string, string>;
    }
  | { kind: 'wait' };

const WAIT = Symbol('wait');
/** Null on the wire, but the target is a live local row whose create failed: it may still land. */
const FAILED = Symbol('failed');

function resolveOne(db: Db, target: PushEntity, ref: string): string | null | typeof WAIT | typeof FAILED {
  const table = ENTITY_TABLES[target];
  const row = db
    .select({ documentId: table.documentId, deletedAt: table.deletedAt })
    .from(table)
    .where(eq(table.clientId, ref))
    .get();
  if (!row) return isUuidV4(ref) ? null : ref;
  if (row.documentId) return row.documentId;
  const create = db
    .select({ status: outbox.status })
    .from(outbox)
    .where(and(eq(outbox.entity, target), eq(outbox.clientId, ref), eq(outbox.op, 'create')))
    .get();
  if (create && create.status !== 'failed') return WAIT;
  return create && !row.deletedAt ? FAILED : null;
}

/**
 * The payload as it should go on the wire, or wait. Returns the same object when
 * nothing changed. `kept` lists the keep columns to set on the local row (keepRefs).
 */
export function resolveRefs(db: Db, entity: PushEntity, payload: Record<string, unknown>): Resolved {
  const refs = OUTBOX_REFS[entity];
  if (!refs || !payload) return { kind: 'send', payload };
  let out = payload;
  let kept: Record<string, string> | undefined;
  for (const [field, target] of Object.entries(refs)) {
    const ref = payload[field];
    if (typeof ref !== 'string') continue;
    const value = resolveOne(db, target, ref);
    if (value === WAIT) return { kind: 'wait' };
    const wire = value === FAILED ? null : value;
    if (value === FAILED) {
      const col = REF_KEEP_COLUMNS[entity]?.[field];
      if (col) (kept ??= {})[col] = ref;
    }
    if (wire !== ref) {
      if (out === payload) out = { ...payload };
      out[field] = wire;
    }
  }
  return kept ? { kind: 'send', payload: out, kept } : { kind: 'send', payload: out };
}

/** Writes the keep columns resolveRefs reported onto the local row (same transaction as the resolved payload). */
export function keepRefs(tx: Db, entity: PushEntity, clientId: string, kept: Record<string, string>): void {
  const table = ENTITY_TABLES[entity];
  tx.update(table)
    .set(kept as never)
    .where(eq(table.clientId, clientId))
    .run();
}

/**
 * Inside the transaction that first gives `target`'s row (`clientId`) its documentId:
 * for every live row that kept `clientId` in a keep column and whose ref is still null
 * (sent without it) or still the clientId (not acked yet), enqueue an update setting
 * the ref to the documentId (coalescing with a queued op on that row). A row whose ref
 * names anything else (a documentId, another gym) is never touched. Returns how many
 * updates it enqueued; running it again finds every row already holding the documentId.
 */
export function backfillRefs(tx: Db, target: PushEntity, clientId: string, documentId: string): number {
  let n = 0;
  for (const [refEntity, fields] of Object.entries(OUTBOX_REFS) as [PushEntity, Record<string, PushEntity>][]) {
    const table = ENTITY_TABLES[refEntity] as unknown as Record<string, Parameters<typeof eq>[0]>;
    for (const [field, t] of Object.entries(fields)) {
      const keepCol = REF_KEEP_COLUMNS[refEntity]?.[field];
      if (t !== target || !keepCol) continue;
      const refCol = table[field];
      const rows = tx
        .select({ clientId: ENTITY_TABLES[refEntity].clientId })
        .from(ENTITY_TABLES[refEntity])
        .where(
          and(
            eq(table[keepCol], clientId),
            isNull(ENTITY_TABLES[refEntity].deletedAt),
            or(isNull(refCol), eq(refCol, clientId)),
          ),
        )
        .all();
      for (const r of rows) {
        enqueueInTx(tx, { entity: refEntity, clientId: r.clientId, op: 'update', payload: { [field]: documentId } });
        n++;
      }
    }
  }
  return n;
}

/**
 * Inside the re-key's transaction: every queued op and local row that names
 * `entity`'s old clientId names the new one instead.
 */
export function rekeyRefs(tx: Db, entity: PushEntity, from: string, to: string): void {
  for (const [refEntity, fields] of Object.entries(OUTBOX_REFS) as [PushEntity, Record<string, PushEntity>][]) {
    const names = Object.entries(fields)
      .filter(([, target]) => target === entity)
      .map(([field]) => field);
    if (names.length === 0) continue;
    const ops = tx.select().from(outbox).where(eq(outbox.entity, refEntity)).all();
    for (const o of ops) {
      const hit = names.filter((f) => o.payload?.[f] === from);
      if (hit.length === 0) continue;
      const payload = { ...o.payload };
      for (const f of hit) payload[f] = to;
      tx.update(outbox).set({ payload }).where(eq(outbox.id, o.id)).run();
    }
    const table = ENTITY_TABLES[refEntity] as unknown as Record<string, unknown>;
    const keep = REF_KEEP_COLUMNS[refEntity] ?? {};
    for (const f of names) {
      for (const c of [f, keep[f]].filter((x): x is string => !!x)) {
        const col = table[c] as Parameters<typeof eq>[0];
        tx.update(ENTITY_TABLES[refEntity])
          .set({ [c]: to } as never)
          .where(eq(col, from))
          .run();
      }
    }
  }
}
