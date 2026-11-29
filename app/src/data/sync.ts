/**
 * Sync engine: flush (push the outbox) and pull (cursor pagination), roadmap §3.4.
 *
 * Both only run while session.role === 'Member' (Pending users get 403 on
 * every collection). `api` is apiFetch in the app, a fake server in tests.
 *
 * Crash safety: before a create goes on the wire its op gets `sentAt` (its own
 * committed write). Each op's result is applied in one transaction after the
 * response; a kill in between leaves the op in place, and the re-sent create
 * gets 409 → GET by clientId → treated as success.
 */
import { eq } from 'drizzle-orm';

import { ApiError, type ApiErrorKind } from '../api/client';
import { useSession } from '../state/session';
import { now, nowIso } from './clock';
import type { Db } from './db';
import {
  ENTITY_TABLES,
  hasPendingOps,
  listOps,
  pickColumns,
  withoutImmutable,
  type PushEntity,
} from './outbox';
import { outbox, syncState, type EntityName } from './schema';

export type Api = <T = unknown>(path: string, init?: RequestInit) => Promise<T>;

export const ENTITY_PATHS: Record<EntityName, string> = {
  meal_entries: 'meal-entries',
  weight_entries: 'weight-entries',
  saved_meals: 'saved-meals',
  day_offs: 'day-offs',
  recipes: 'recipes',
};
export const PULL_ENTITIES: readonly EntityName[] = [
  'recipes',
  'meal_entries',
  'weight_entries',
  'saved_meals',
  'day_offs',
];
export const PULL_PAGE_SIZE = 200;
export const MAX_BACKOFF_MS = 300_000;

/** Server-owned meal fields: a null in our payload never "disagrees" with the server's value. */
const SERVER_COMPUTED: Partial<Record<EntityName, readonly string[]>> = {
  meal_entries: ['calories', 'proteinG', 'items'],
};
/** Never re-sent after a 409: the server alone sets these. */
const SERVER_OWNED: Partial<Record<EntityName, readonly string[]>> = {
  meal_entries: ['estimateStatus', 'estimateError'],
};

export interface FlushResult {
  /** Ops acknowledged by the server in this run (a 409 resolved by GET counts). */
  sent: number;
  /** Ops still in the outbox afterwards. */
  remaining: number;
  /** Why the run stopped early, if it did. 'not_member' = gated, nothing sent. */
  stoppedBy?: ApiErrorKind | 'not_member';
}

export interface SyncOptions {
  /** 403 with a token: the caller re-fetches /api/me (never signs out). */
  onForbidden?: () => void;
}

type ServerEntity = Record<string, unknown> & { documentId: string; updatedAt: string; clientId?: string };
interface One {
  data: ServerEntity;
}
interface Many {
  data: ServerEntity[];
}
type OpRow = ReturnType<typeof listOps>[number];

/** min(2^attempts s, 5 min). */
export function backoffMs(attempts: number): number {
  return Math.min(2 ** attempts * 1000, MAX_BACKOFF_MS);
}

const isMember = () => useSession.getState().role === 'Member';
const json = (v: unknown) => JSON.stringify(v);
const opKey = (o: { entity: string; clientId: string }) => `${o.entity}:${o.clientId}`;

// ---------------------------------------------------------------------------
// Applying server rows locally (shared by flush acks and pull)

/**
 * Upsert a server row into the local table: match by documentId, else by
 * clientId (recipes have none: clientId = documentId). If the local row has
 * pending ops its fields are left alone (unsynced local edits win until
 * flushed), but a missing documentId is still recorded.
 */
function applyServerRow(db: Db, entity: EntityName, srv: ServerEntity): void {
  const table = ENTITY_TABLES[entity];
  const clientId = srv.clientId ?? srv.documentId;
  const fields = pickColumns(table, srv);
  fields.deletedAt = srv.deletedAt ?? null;

  const local =
    db.select().from(table).where(eq(table.documentId, srv.documentId)).get() ??
    db.select().from(table).where(eq(table.clientId, clientId)).get();

  if (!local) {
    db.insert(table)
      .values({ ...fields, clientId } as never)
      .run();
    return;
  }
  if (hasPendingOps(db, entity, local.clientId)) {
    if (!local.documentId) {
      db.update(table)
        .set({ documentId: srv.documentId } as never)
        .where(eq(table.clientId, local.clientId))
        .run();
    }
    return;
  }
  db.update(table)
    .set(fields as never)
    .where(eq(table.clientId, local.clientId))
    .run();
}

function diffKeys(current: Record<string, unknown>, base: Record<string, unknown>, ignoreNullFor: readonly string[] = []) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(current)) {
    if (v == null && ignoreNullFor.includes(k)) continue;
    if (json(v ?? null) !== json(base[k] ?? null)) out[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// flush

type Outcome = 'acked' | 'requeued' | 'wait' | 'skip' | { stop: ApiErrorKind };

const flights = new Map<Db, Promise<FlushResult>>();

/** Drops in-memory runtime state (single-flight bookkeeping). Tests use it to simulate a restart. */
export function resetSyncRuntime(): void {
  flights.clear();
  syncFlights.clear();
}

/**
 * Sends pending ops oldest first (createdAt, then id), each in its own
 * transaction. Concurrent calls share one run.
 *
 * Errors:
 *  - offline / server (5xx): stop; op kept with attempts+1 and backoff
 *  - unauthorized (401): stop; ops kept, attempts untouched, session.expired = true
 *  - forbidden (403): stop; ops kept, attempts untouched, opts.onForbidden()
 *  - invalid (400) / unexpected conflict: lastError (+issues) recorded, attempts+1
 *    and backoff, then continue with the next op (the queue is never blocked)
 * Later ops for a clientId whose earlier op was skipped wait too (order per row).
 * Non-ApiErrors (bugs, a simulated crash) propagate; the op stays in place.
 */
export function flush(db: Db, api: Api, opts: SyncOptions = {}): Promise<FlushResult> {
  const existing = flights.get(db);
  if (existing) return existing;
  const run = runFlush(db, api, opts).finally(() => {
    if (flights.get(db) === run) flights.delete(db);
  });
  flights.set(db, run);
  return run;
}

async function runFlush(db: Db, api: Api, opts: SyncOptions): Promise<FlushResult> {
  const remaining = () => db.select({ id: outbox.id }).from(outbox).all().length;
  if (!isMember()) return { sent: 0, remaining: remaining(), stoppedBy: 'not_member' };

  const processed = new Set<number>();
  let sent = 0;
  let stoppedBy: ApiErrorKind | undefined;

  for (;;) {
    const blocked = new Set<string>();
    const t = now();
    let next: OpRow | undefined;
    for (const o of listOps(db)) {
      const key = opKey(o);
      if (blocked.has(key)) continue;
      if (processed.has(o.id) || (o.nextAttemptAt && Date.parse(o.nextAttemptAt) > t)) {
        blocked.add(key);
        continue;
      }
      next = o;
      break;
    }
    if (!next) break;

    processed.add(next.id);
    const outcome = await sendOp(db, api, next, opts);
    if (outcome === 'acked' || outcome === 'requeued') sent++;
    // The op changed while in flight (or a 409 left edits to send): run it again.
    if (outcome === 'requeued') processed.delete(next.id);
    if (typeof outcome === 'object') {
      stoppedBy = outcome.stop;
      break;
    }
  }
  return stoppedBy ? { sent, remaining: remaining(), stoppedBy } : { sent, remaining: remaining() };
}

function localDocumentId(db: Db, entity: PushEntity, clientId: string): string | null {
  const table = ENTITY_TABLES[entity];
  return db.select({ d: table.documentId }).from(table).where(eq(table.clientId, clientId)).get()?.d ?? null;
}

async function sendOp(db: Db, api: Api, o: OpRow, opts: SyncOptions): Promise<Outcome> {
  const entity = o.entity as PushEntity;
  const base = `/api/${ENTITY_PATHS[entity]}`;
  const sentSnapshot = { op: o.op, payload: json(o.payload) };

  try {
    if (o.op === 'create') {
      // Committed before the request: from here on the server may have the row.
      if (!o.sentAt) db.update(outbox).set({ sentAt: nowIso() }).where(eq(outbox.id, o.id)).run();
      let res: One;
      try {
        res = await api<One>(base, { method: 'POST', body: json({ data: o.payload }) });
      } catch (e) {
        if (!(e instanceof ApiError) || e.kind !== 'conflict') throw e;
        return await resolveConflict(db, api, o, base);
      }
      return finishCreate(db, o.id, entity, res.data, sentSnapshot);
    }

    const documentId = localDocumentId(db, entity, o.clientId);
    if (!documentId) return 'wait'; // its create hasn't been acked yet
    const data = o.op === 'delete' ? { deletedAt: o.payload.deletedAt } : withoutImmutable(o.payload);
    const res = await api<One>(`${base}/${encodeURIComponent(documentId)}`, {
      method: 'PUT',
      body: json({ data }),
    });
    return finishPut(db, o.id, entity, res.data, sentSnapshot);
  } catch (e) {
    return failOp(db, o, e, opts);
  }
}

/** POST got 409: the row exists (an earlier send landed). Fetch it and treat as success. */
async function resolveConflict(db: Db, api: Api, o: OpRow, base: string): Promise<Outcome> {
  const entity = o.entity as PushEntity;
  const q = `${encodeURIComponent('filters[clientId][$eq]')}=${encodeURIComponent(o.clientId)}`;
  const res = await api<Many>(`${base}?${q}`);
  const srv = res.data[0];
  if (!srv) throw new ApiError('server', { status: 409, message: '409 but no row for clientId' });

  return db.transaction((tx) => {
    const cur = tx.select().from(outbox).where(eq(outbox.id, o.id)).get();
    let outcome: Outcome = 'acked';
    if (cur) {
      // Whatever the server has, it isn't necessarily our latest payload: send the difference.
      const rest = diffKeys(withoutImmutable(cur.payload), srv, SERVER_COMPUTED[entity]);
      for (const k of SERVER_OWNED[entity] ?? []) delete rest[k];
      if (cur.op !== 'create') outcome = 'requeued';
      else if (Object.keys(rest).length === 0) tx.delete(outbox).where(eq(outbox.id, o.id)).run();
      else {
        tx.update(outbox).set({ op: 'update', payload: rest }).where(eq(outbox.id, o.id)).run();
        outcome = 'requeued';
      }
    }
    applyServerRow(tx as unknown as Db, entity, srv);
    return outcome;
  });
}

function finishCreate(
  db: Db,
  opId: number,
  entity: PushEntity,
  srv: ServerEntity,
  sent: { op: string; payload: string },
): Outcome {
  return db.transaction((tx) => {
    const cur = tx.select().from(outbox).where(eq(outbox.id, opId)).get();
    let outcome: Outcome = 'acked';
    if (cur && cur.op === sent.op && json(cur.payload) === sent.payload) {
      tx.delete(outbox).where(eq(outbox.id, opId)).run();
    } else if (cur) {
      // Updated while in flight: what's left to send is the change since the POST.
      const rest = withoutImmutable(diffKeys(cur.payload, JSON.parse(sent.payload) as Record<string, unknown>));
      if (Object.keys(rest).length === 0) tx.delete(outbox).where(eq(outbox.id, opId)).run();
      else {
        tx.update(outbox).set({ op: 'update', payload: rest }).where(eq(outbox.id, opId)).run();
        outcome = 'requeued';
      }
    }
    applyServerRow(tx as unknown as Db, entity, srv);
    return outcome;
  });
}

function finishPut(
  db: Db,
  opId: number,
  entity: PushEntity,
  srv: ServerEntity,
  sent: { op: string; payload: string },
): Outcome {
  return db.transaction((tx) => {
    const cur = tx.select().from(outbox).where(eq(outbox.id, opId)).get();
    let outcome: Outcome = 'acked';
    if (cur && cur.op === sent.op && json(cur.payload) === sent.payload) {
      tx.delete(outbox).where(eq(outbox.id, opId)).run();
    } else if (cur && cur.op === 'update' && sent.op === 'update') {
      const rest = diffKeys(cur.payload, JSON.parse(sent.payload) as Record<string, unknown>);
      if (Object.keys(rest).length === 0) tx.delete(outbox).where(eq(outbox.id, opId)).run();
      else {
        tx.update(outbox).set({ payload: rest }).where(eq(outbox.id, opId)).run();
        outcome = 'requeued';
      }
    } else if (cur) {
      outcome = 'requeued'; // became a delete while in flight
    }
    applyServerRow(tx as unknown as Db, entity, srv);
    return outcome;
  });
}

function failOp(db: Db, o: OpRow, e: unknown, opts: SyncOptions): Outcome {
  if (!(e instanceof ApiError)) throw e;
  const bump = (lastError: string) => {
    const attempts = o.attempts + 1;
    db.update(outbox)
      .set({ attempts, lastError, nextAttemptAt: new Date(now() + backoffMs(attempts)).toISOString() })
      .where(eq(outbox.id, o.id))
      .run();
  };
  const describe = () => json({ kind: e.kind, status: e.status ?? null, message: e.message, issues: e.issues ?? null });

  switch (e.kind) {
    case 'offline':
    case 'server':
      bump(describe());
      return { stop: e.kind };
    case 'unauthorized':
      useSession.getState().setExpired(true);
      return { stop: 'unauthorized' };
    case 'forbidden':
      opts.onForbidden?.();
      return { stop: 'forbidden' };
    case 'invalid':
    case 'conflict':
      bump(describe());
      return 'skip';
  }
}

// ---------------------------------------------------------------------------
// pull

/** Query string for one pull page; no filters before the first row is received. */
export function pullQuery(cursor: { updatedAt: string; documentId: string } | null): string {
  const params: [string, string][] = [];
  if (cursor) {
    params.push(
      ['filters[$or][0][updatedAt][$gt]', cursor.updatedAt],
      ['filters[$or][1][$and][0][updatedAt][$eq]', cursor.updatedAt],
      ['filters[$or][1][$and][1][documentId][$gt]', cursor.documentId],
    );
  }
  params.push(['sort[0]', 'updatedAt:asc'], ['sort[1]', 'documentId:asc'], ['pagination[pageSize]', String(PULL_PAGE_SIZE)]);
  return params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

function readCursor(db: Db, entity: EntityName) {
  const s = db.select().from(syncState).where(eq(syncState.entity, entity)).get();
  return s?.cursorUpdatedAt && s.cursorDocumentId
    ? { updatedAt: s.cursorUpdatedAt, documentId: s.cursorDocumentId }
    : null;
}

function reportError(e: unknown, opts: SyncOptions): void {
  if (!(e instanceof ApiError)) return;
  if (e.kind === 'unauthorized') useSession.getState().setExpired(true);
  if (e.kind === 'forbidden') opts.onForbidden?.();
}

/**
 * Pages through rows changed since the stored (updatedAt, documentId) cursor,
 * upserting each page and advancing the cursor in one transaction. Keeps going
 * while a page is full (200 rows). Throws the ApiError on failure (after
 * setting session.expired on 401 / calling onForbidden on 403).
 */
export async function pull(db: Db, api: Api, entity: EntityName, opts: SyncOptions = {}): Promise<void> {
  if (!isMember()) return;
  const base = `/api/${ENTITY_PATHS[entity]}`;
  for (;;) {
    let page: Many;
    try {
      page = await api<Many>(`${base}?${pullQuery(readCursor(db, entity))}`);
    } catch (e) {
      reportError(e, opts);
      throw e;
    }
    const rows = page.data;
    db.transaction((tx) => {
      for (const row of rows) applyServerRow(tx as unknown as Db, entity, row);
      const last = rows.at(-1);
      if (last) {
        const cursor = { cursorUpdatedAt: last.updatedAt, cursorDocumentId: last.documentId };
        tx.insert(syncState)
          .values({ entity, ...cursor })
          .onConflictDoUpdate({ target: syncState.entity, set: cursor })
          .run();
      }
    });
    if (rows.length < PULL_PAGE_SIZE) return;
  }
}

// ---------------------------------------------------------------------------
// flush + pull everything

const syncFlights = new Map<Db, Promise<FlushResult>>();

/**
 * Flush, then pull every entity. Stops at the first ApiError (offline, 401, 403…);
 * resolves with the flush result. Concurrent calls share one run.
 */
export function syncAll(db: Db, api: Api, opts: SyncOptions = {}): Promise<FlushResult> {
  const existing = syncFlights.get(db);
  if (existing) return existing;
  const run = (async () => {
    const result = await flush(db, api, opts);
    if (result.stoppedBy) return result;
    for (const entity of PULL_ENTITIES) {
      try {
        await pull(db, api, entity, opts);
      } catch (e) {
        if (e instanceof ApiError) break;
        throw e;
      }
    }
    return result;
  })().finally(() => {
    if (syncFlights.get(db) === run) syncFlights.delete(db);
  });
  syncFlights.set(db, run);
  return run;
}
