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
import { and, eq, getTableColumns, isNull, ne } from 'drizzle-orm';

import { ApiError, type ApiErrorKind } from '../api/client';
import { useSession } from '../state/session';
import { now, nowIso } from './clock';
import type { Db } from './db';
import {
  emitEnqueued,
  enqueueInTx,
  ENTITY_TABLES,
  hasPendingOps,
  listOps,
  pickColumns,
  withoutImmutable,
  type PushEntity,
} from './outbox';
import { dayOffs, outbox, syncState, weightEntries, type EntityName } from './schema';

export type Api = <T = unknown>(path: string, init?: RequestInit) => Promise<T>;

/**
 * Synced entities → Content API paths. Recipes are deliberately absent: shared
 * read-only data is fetched and cached with TanStack Query (task E2, roadmap §3.6).
 */
export const ENTITY_PATHS: Record<EntityName, string> = {
  meal_entries: 'meal-entries',
  weight_entries: 'weight-entries',
  saved_meals: 'saved-meals',
  day_offs: 'day-offs',
};
export const PULL_ENTITIES: readonly EntityName[] = ['meal_entries', 'weight_entries', 'saved_meals', 'day_offs'];
/** Keyset page size: pagination[limit] (the server guarantees maxLimit ≥ 200). */
export const PULL_PAGE_SIZE = 200;

/**
 * Local columns the phase-1 server doesn't have yet (the meal `label` from a
 * nutrition-label scan arrives with camera capture, roadmap 1b). They are never
 * requested in `fields[]` nor sent in bodies: the server answers 400
 * "Invalid key" for unknown attributes. Remove an entry once the server has it.
 */
export const LOCAL_ONLY_FIELDS: Partial<Record<EntityName, readonly string[]>> = {
  meal_entries: ['label'],
};

/**
 * `fields[]` sent on every request (roadmap §3.6): exactly the attributes the
 * local table stores — derived from the drizzle columns so it cannot drift —
 * minus LOCAL_ONLY_FIELDS. Never `populate`.
 */
export const ENTITY_FIELDS: Record<EntityName, readonly string[]> = Object.fromEntries(
  (Object.keys(ENTITY_PATHS) as EntityName[]).map((e) => [
    e,
    Object.keys(getTableColumns(ENTITY_TABLES[e])).filter((c) => !LOCAL_ONLY_FIELDS[e]?.includes(c)),
  ]),
) as unknown as Record<EntityName, readonly string[]>;

/** A push body without the local-only keys. */
function serverData(entity: EntityName, data: Record<string, unknown>): Record<string, unknown> {
  const localOnly = LOCAL_ONLY_FIELDS[entity];
  if (!localOnly) return data;
  const out = { ...data };
  for (const k of localOnly) delete out[k];
  return out;
}

type Params = [string, string][];
const fieldParams = (entity: EntityName): Params => ENTITY_FIELDS[entity].map((f, i) => [`fields[${i}]`, f]);
const encode = (params: Params) =>
  params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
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
  /**
   * Why the run stopped early, if it did. 'not_member' / 'expired' = gated
   * (role isn't Member, or the session got a 401 and hasn't signed in again): nothing sent.
   */
  stoppedBy?: ApiErrorKind | 'not_member' | 'expired';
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

/** Why sync may not run right now, or null when it may. */
function gate(): 'not_member' | 'expired' | null {
  const { role, expired } = useSession.getState();
  if (role !== 'Member') return 'not_member';
  if (expired) return 'expired';
  return null;
}
const json = (v: unknown) => JSON.stringify(v);
const opKey = (o: { entity: string; clientId: string }) => `${o.entity}:${o.clientId}`;

// ---------------------------------------------------------------------------
// Applying server rows locally (shared by flush acks and pull)

/**
 * Live-unique natural keys (see the partial unique indexes in schema.ts). A
 * live server row can clash with a different live local row on these.
 */
const NATURAL_KEY: Partial<Record<EntityName, 'localDate' | 'externalId'>> = {
  day_offs: 'localDate',
  weight_entries: 'externalId',
};

type Clash =
  | { kind: 'none' }
  /** The local rival was never on the server: it's gone; maybe carry its note over. */
  | { kind: 'replaced'; note?: string }
  /** The local rival may be on the server and is older: it was tombstoned (+ delete op). */
  | { kind: 'serverWins' }
  /** The local rival is newer: the server row is stored tombstoned and deleted on the server. */
  | { kind: 'localWins' };

/**
 * Merge by natural key, server wins (policy confirmed by the server):
 *  (a) a rival without documentId whose create was never put on the wire is
 *      dropped (row and ops); a day-off's differing non-null note is re-applied
 *      as an update on the server row;
 *  (b) otherwise the newer updatedAt wins (ties → server) and the loser is
 *      tombstoned locally with a delete op, so the server converges.
 */
function resolveNaturalKeyClash(db: Db, entity: EntityName, srv: ServerEntity, clientId: string): Clash {
  const key = NATURAL_KEY[entity];
  if (!key || srv.deletedAt) return { kind: 'none' };
  const value = srv[key];
  if (value == null) return { kind: 'none' };
  const table = ENTITY_TABLES[entity] as typeof dayOffs | typeof weightEntries;
  const column = key === 'localDate' ? dayOffs.localDate : weightEntries.externalId;
  const rival = db
    .select()
    .from(table)
    .where(and(eq(column, value as string), isNull(table.deletedAt), ne(table.clientId, clientId)))
    .get() as (Record<string, unknown> & { clientId: string; documentId: string | null; updatedAt: string }) | undefined;
  if (!rival) return { kind: 'none' };

  const rivalOps = db
    .select()
    .from(outbox)
    .where(and(eq(outbox.entity, entity), eq(outbox.clientId, rival.clientId)))
    .all();
  if (!rival.documentId && !rivalOps.some((o) => o.sentAt)) {
    db.delete(outbox)
      .where(and(eq(outbox.entity, entity), eq(outbox.clientId, rival.clientId)))
      .run();
    db.delete(table).where(eq(table.clientId, rival.clientId)).run();
    const note = rival.note;
    if (entity === 'day_offs' && typeof note === 'string' && note !== srv.note) return { kind: 'replaced', note };
    return { kind: 'replaced' };
  }
  // Last-writer-wins on updatedAt (device clock vs server clock; ties → server).
  // Clock skew can only pick the "wrong" winner; it never corrupts data: the
  // loser is tombstoned (never hard-deleted once it may be on the server) and
  // both devices converge on the same single live row.
  if (srv.updatedAt >= rival.updatedAt) {
    enqueueInTx(db, { entity: entity as PushEntity, clientId: rival.clientId, op: 'delete' });
    return { kind: 'serverWins' };
  }
  return { kind: 'localWins' };
}

/**
 * Upsert a server row into the local table: match by documentId, else by
 * clientId (falling back to documentId if a row has none). If the local row has
 * pending ops its fields are left alone (unsynced local edits win until
 * flushed), but a missing documentId is still recorded. Live natural-key
 * clashes are merged first (resolveNaturalKeyClash).
 * Returns true when it enqueued ops (the caller emits onEnqueued after commit).
 */
function applyServerRow(db: Db, entity: EntityName, srv: ServerEntity): boolean {
  const table = ENTITY_TABLES[entity];
  const fields = pickColumns(table, srv);
  fields.deletedAt = srv.deletedAt ?? null;

  const local =
    db.select().from(table).where(eq(table.documentId, srv.documentId)).get() ??
    db.select().from(table).where(eq(table.clientId, srv.clientId ?? srv.documentId)).get();
  const clientId = local?.clientId ?? srv.clientId ?? srv.documentId;

  if (local && hasPendingOps(db, entity, local.clientId)) {
    if (!local.documentId) {
      db.update(table)
        .set({ documentId: srv.documentId } as never)
        .where(eq(table.clientId, local.clientId))
        .run();
    }
    return false;
  }

  const clash = resolveNaturalKeyClash(db, entity, srv, clientId);
  const stamp = nowIso();
  if (clash.kind === 'localWins') fields.deletedAt = stamp;

  if (!local) {
    db.insert(table)
      .values({ ...fields, clientId } as never)
      .run();
  } else {
    db.update(table)
      .set(fields as never)
      .where(eq(table.clientId, clientId))
      .run();
  }

  if (clash.kind === 'localWins') {
    db.insert(outbox)
      .values({ entity, clientId, op: 'delete', payload: { deletedAt: stamp }, createdAt: stamp })
      .run();
  }
  if (clash.kind === 'replaced' && clash.note !== undefined) {
    enqueueInTx(db, { entity: entity as PushEntity, clientId, op: 'update', payload: { note: clash.note } });
  }
  return clash.kind !== 'none';
}

/**
 * Keys of `current` that differ from `base`.
 * strict: a key absent from `base` counts as changed (in-flight update snapshots,
 * where "absent" means "not sent", not "null"). Non-strict treats absent as null
 * (create snapshots and 409 server-row comparisons).
 */
function diffKeys(
  current: Record<string, unknown>,
  base: Record<string, unknown>,
  { ignoreNullFor = [], strict = false }: { ignoreNullFor?: readonly string[]; strict?: boolean } = {},
) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(current)) {
    if (v == null && ignoreNullFor.includes(k)) continue;
    if (strict && !(k in base)) out[k] = v;
    else if (json(v ?? null) !== json(base[k] ?? null)) out[k] = v;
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
  pullErrors.clear();
}

/**
 * Sends pending ops oldest first (autoincrement id), each in its own
 * transaction. Concurrent calls share one run.
 *
 * Errors:
 *  - offline: stop; op kept, attempts/backoff untouched (not the op's fault; the
 *    reconnect trigger retries at once)
 *  - server (5xx): stop; op kept with attempts+1 and backoff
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
  const gated = gate();
  if (gated) return { sent: 0, remaining: remaining(), stoppedBy: gated };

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
        res = await api<One>(`${base}?${encode(fieldParams(entity))}`, { method: 'POST', body: json({ data: serverData(entity, o.payload) }) });
      } catch (e) {
        if (!(e instanceof ApiError) || e.kind !== 'conflict') throw e;
        return await resolveConflict(db, api, o, base);
      }
      return finishCreate(db, o.id, entity, res.data, sentSnapshot);
    }

    const documentId = localDocumentId(db, entity, o.clientId);
    if (!documentId) return 'wait'; // its create hasn't been acked yet
    const data = o.op === 'delete' ? { deletedAt: o.payload.deletedAt } : withoutImmutable(o.payload);
    const res = await api<One>(`${base}/${encodeURIComponent(documentId)}?${encode(fieldParams(entity))}`, {
      method: 'PUT',
      body: json({ data: serverData(entity, data) }),
    });
    return finishPut(db, o.id, entity, res.data, sentSnapshot);
  } catch (e) {
    return failOp(db, o, e, opts);
  }
}

/** POST got 409: the row exists (an earlier send landed). Fetch it and treat as success. */
async function resolveConflict(db: Db, api: Api, o: OpRow, base: string): Promise<Outcome> {
  const entity = o.entity as PushEntity;
  // limit=1 + withCount=false: one row, and no COUNT query on the server (§3.6).
  const q = encode([
    ['filters[clientId][$eq]', o.clientId],
    ['pagination[start]', '0'],
    ['pagination[limit]', '1'],
    ['pagination[withCount]', 'false'],
    ...fieldParams(entity),
  ]);
  const res = await api<Many>(`${base}?${q}`);
  const srv = res.data[0];
  // Not retryable as-is: record and skip (failOp maps 'invalid' to skip + backoff).
  if (!srv) throw new ApiError('invalid', { status: 409, message: '409 but no row for clientId' });

  return db.transaction((tx) => {
    const cur = tx.select().from(outbox).where(eq(outbox.id, o.id)).get();
    let outcome: Outcome = 'acked';
    if (cur) {
      // Whatever the server has, it isn't necessarily our latest payload: send the difference.
      const rest = diffKeys(withoutImmutable(cur.payload), srv, { ignoreNullFor: SERVER_COMPUTED[entity] });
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
      const rest = diffKeys(cur.payload, JSON.parse(sent.payload) as Record<string, unknown>, { strict: true });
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
      db.update(outbox).set({ lastError: describe() }).where(eq(outbox.id, o.id)).run();
      return { stop: 'offline' };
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

/**
 * Query string for one keyset pull page (roadmap §3.4/§3.6): compound cursor
 * filter (none before the first row is received), stable sort, start=0 /
 * limit=200 / withCount=false (no page, pageSize or counts), explicit fields.
 */
export function pullQuery(entity: EntityName, cursor: { updatedAt: string; documentId: string } | null): string {
  const params: Params = [];
  if (cursor) {
    params.push(
      ['filters[$or][0][updatedAt][$gt]', cursor.updatedAt],
      ['filters[$or][1][$and][0][updatedAt][$eq]', cursor.updatedAt],
      ['filters[$or][1][$and][1][documentId][$gt]', cursor.documentId],
    );
  }
  params.push(
    ['sort[0]', 'updatedAt:asc'],
    ['sort[1]', 'documentId:asc'],
    ['pagination[start]', '0'],
    ['pagination[limit]', String(PULL_PAGE_SIZE)],
    ['pagination[withCount]', 'false'],
    ...fieldParams(entity),
  );
  return encode(params);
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
 * Keyset pagination: every request is start=0 of the cursor-filtered remainder.
 * Each page's upserts and the cursor advance (to its last row) commit in one
 * transaction. Stops on a page with fewer than 200 rows.
 * Throws on failure (after setting session.expired on 401 / calling onForbidden on 403).
 */
export async function pull(db: Db, api: Api, entity: EntityName, opts: SyncOptions = {}): Promise<void> {
  if (gate()) return;
  const base = `/api/${ENTITY_PATHS[entity]}`;
  for (;;) {
    let page: Many;
    try {
      page = await api<Many>(`${base}?${pullQuery(entity, readCursor(db, entity))}`);
    } catch (e) {
      reportError(e, opts);
      throw e;
    }
    const rows = page.data;
    const enqueued = db.transaction((tx) => {
      let any = false;
      for (const row of rows) any = applyServerRow(tx as unknown as Db, entity, row) || any;
      const last = rows.at(-1);
      if (last) {
        const cursor = { cursorUpdatedAt: last.updatedAt, cursorDocumentId: last.documentId };
        tx.insert(syncState)
          .values({ entity, ...cursor })
          .onConflictDoUpdate({ target: syncState.entity, set: cursor })
          .run();
      }
      return any;
    });
    if (enqueued) emitEnqueued();

    if (rows.length < PULL_PAGE_SIZE) return;
  }
}

// ---------------------------------------------------------------------------
// flush + pull everything

interface SyncFlight {
  promise: Promise<FlushResult>;
  /** Another trigger arrived while running: do one more pass before resolving. */
  dirty: boolean;
}
const syncFlights = new Map<Db, SyncFlight>();
const MAX_SYNC_PASSES = 3;

/** Kinds that affect every entity: no point pulling the rest. */
const GLOBAL_STOP = new Set<string>(['offline', 'unauthorized', 'forbidden']);
const pullErrors = new Map<EntityName, string>();

/** The last pull failure per entity (cleared on that entity's next successful pull). */
export function getPullErrors(): ReadonlyMap<EntityName, string> {
  return pullErrors;
}

async function syncPass(db: Db, api: Api, opts: SyncOptions): Promise<FlushResult> {
  const result = await flush(db, api, opts);
  if (result.stoppedBy) return result;
  for (const entity of PULL_ENTITIES) {
    try {
      await pull(db, api, entity, opts);
      pullErrors.delete(entity);
    } catch (e) {
      // One entity failing (e.g. a bug or a local constraint) must not block the others.
      pullErrors.set(entity, e instanceof Error ? `${e.name}: ${e.message}` : String(e));
      console.warn(`sync: pull ${entity} failed`, e);
      if (e instanceof ApiError && GLOBAL_STOP.has(e.kind)) break;
    }
  }
  return result;
}

/**
 * Flush, then pull every entity. Per-entity pull failures are recorded
 * (getPullErrors) and the remaining entities still pull; offline/401/403 stop
 * the pass. Concurrent calls share one run, but a call that arrives while it
 * runs marks it dirty, and it runs another full pass (up to 3) before resolving,
 * so an enqueue during the pull phase is flushed now, not at the next trigger.
 */
export function syncAll(db: Db, api: Api, opts: SyncOptions = {}): Promise<FlushResult> {
  const existing = syncFlights.get(db);
  if (existing) {
    existing.dirty = true;
    return existing.promise;
  }
  const flight: SyncFlight = { dirty: false, promise: Promise.resolve({ sent: 0, remaining: 0 }) };
  let rearm = false;
  flight.promise = (async () => {
    let result: FlushResult;
    let passes = 0;
    do {
      flight.dirty = false;
      result = await syncPass(db, api, opts);
      passes++;
    } while (flight.dirty && !result.stoppedBy && passes < MAX_SYNC_PASSES);
    // Pass cap hit while still dirty: don't strand that work until the 5-min interval.
    rearm = flight.dirty && !result.stoppedBy;
    return result;
  })().finally(() => {
    if (syncFlights.get(db) === flight) syncFlights.delete(db);
    if (rearm) {
      setTimeout(() => {
        syncAll(db, api, opts).catch((e: unknown) => console.warn('sync: re-armed run failed', e));
      }, 0);
    }
  });
  syncFlights.set(db, flight);
  return flight.promise;
}
