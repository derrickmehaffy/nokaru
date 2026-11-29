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
 */
import { and, eq } from 'drizzle-orm';

import type { Db } from './db';
import { isUuidV4 } from './ids';
import { ENTITY_TABLES, type PushEntity } from './outbox';
import { outbox } from './schema';

/** entity → { payload field → the entity it names }. */
export const OUTBOX_REFS: Partial<Record<PushEntity, Record<string, PushEntity>>> = {
  workout_sessions: { gymId: 'gyms' },
};

export type Resolved = { kind: 'send'; payload: Record<string, unknown> } | { kind: 'wait' };

const WAIT = Symbol('wait');

function resolveOne(db: Db, target: PushEntity, ref: string): string | null | typeof WAIT {
  const table = ENTITY_TABLES[target];
  const row = db
    .select({ documentId: table.documentId })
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
  return create && create.status !== 'failed' ? WAIT : null;
}

/**
 * The payload as it should go on the wire, or wait. Returns the same object when
 * nothing changed.
 */
export function resolveRefs(db: Db, entity: PushEntity, payload: Record<string, unknown>): Resolved {
  const refs = OUTBOX_REFS[entity];
  if (!refs || !payload) return { kind: 'send', payload };
  let out = payload;
  for (const [field, target] of Object.entries(refs)) {
    const ref = payload[field];
    if (typeof ref !== 'string') continue;
    const value = resolveOne(db, target, ref);
    if (value === WAIT) return { kind: 'wait' };
    if (value !== ref) {
      if (out === payload) out = { ...payload };
      out[field] = value;
    }
  }
  return { kind: 'send', payload: out };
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
    for (const f of names) {
      const col = table[f] as Parameters<typeof eq>[0];
      tx.update(ENTITY_TABLES[refEntity])
        .set({ [f]: to } as never)
        .where(eq(col, from))
        .run();
    }
  }
}
