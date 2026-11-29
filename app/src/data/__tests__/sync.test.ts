import { and, eq } from 'drizzle-orm';
import * as fc from 'fast-check';

import { ApiError } from '../../api/client';
import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { enqueue, onEnqueued, registerValidator } from '../outbox';
import { mealEntries, outbox, syncState, weightEntries } from '../schema';
import { backoffMs, flush, pull, resetSyncRuntime } from '../sync';
import { createFakeServer, CrashError, type FakeServer } from './fakeServer';

const T0 = Date.parse('2026-11-28T12:00:00.000Z');
let clockMs = T0;
const advance = (ms: number) => (clockMs += ms);

const cid = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const weight = (weightKg: number) => ({
  measuredAt: '2026-11-28T07:00:00.000Z',
  localDate: '2026-11-28',
  weightKg,
  source: 'manual',
});

let db: Db;
let server: FakeServer;

beforeEach(() => {
  clockMs = T0;
  setClock(() => clockMs);
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});

afterEach(() => {
  setClock(null);
  expect(server.violations).toEqual([]);
});

const ops = () => db.select().from(outbox).all();
const localWeight = (clientId: string) =>
  db.select().from(weightEntries).where(eq(weightEntries.clientId, clientId)).get();
const byMethod = (method: string) => server.requests.filter((r) => r.method === method);

describe('outbox coalescing', () => {
  it('create then update offline coalesces to one POST', async () => {
    server.offline = true;
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    expect((await flush(db, server.api)).stoppedBy).toBe('offline');
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 99.5 } });
    expect(ops()).toHaveLength(1);
    expect(ops()[0].op).toBe('create');

    server.offline = false;
    server.clearRequests();
    advance(60_000);
    const res = await flush(db, server.api);

    expect(res).toEqual({ sent: 1, remaining: 0 });
    expect(server.requests.map((r) => r.method)).toEqual(['POST']);
    expect(server.requests[0].body?.data).toMatchObject({ clientId: cid(1), weightKg: 99.5 });
    expect(server.liveRows('weight-entries')).toHaveLength(1);
    expect(localWeight(cid(1))?.documentId).toBe(server.rows('weight-entries')[0].documentId);
  });

  it('create then delete offline sends nothing', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    expect(ops()).toHaveLength(0);
    // The local row is tombstoned, never hard-deleted.
    expect(localWeight(cid(1))?.deletedAt).toBe(new Date(T0).toISOString());

    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 0 });
    expect(server.requests).toHaveLength(0);
  });

  it('update then update merges, update then delete leaves a single delete', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 99 } });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { localDate: '2026-11-27' } });
    expect(ops()).toHaveLength(1);
    expect(ops()[0]).toMatchObject({ op: 'update', payload: { weightKg: 99, localDate: '2026-11-27' } });

    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    expect(ops()).toHaveLength(1);
    expect(ops()[0]).toMatchObject({ op: 'delete', payload: { deletedAt: new Date(T0).toISOString() } });
  });

  it('ops for different clientIds never coalesce', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'delete' });
    expect(ops().map((o) => [o.clientId, o.op])).toEqual([[cid(1), 'create']]);
  });

  it('a create that may have reached the server is not cancelled by a delete', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    expect(ops().map((o) => o.op)).toEqual(['create', 'delete']);

    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    expect(server.liveRows('weight-entries')).toHaveLength(0);
    expect(server.rows('weight-entries')).toHaveLength(1);
  });

  it('validators reject invalid ops before anything is written', async () => {
    const unregister = registerValidator('weight_entries', (_entity, payload) =>
      typeof payload.weightKg === 'number' && payload.weightKg > 0
        ? null
        : [{ path: ['weightKg'], message: 'Must be positive' }],
    );
    try {
      const err = await enqueue(db, {
        entity: 'weight_entries',
        clientId: cid(1),
        op: 'create',
        payload: weight(-1),
      }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).kind).toBe('invalid');
      expect((err as ApiError).issues).toEqual([{ path: ['weightKg'], message: 'Must be positive' }]);
      expect(ops()).toHaveLength(0);
      expect(localWeight(cid(1))).toBeUndefined();
    } finally {
      unregister();
    }
  });

  it('recipes are read-only', async () => {
    await expect(
      enqueue(db, { entity: 'recipes' as never, clientId: cid(1), op: 'create', payload: {} }),
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('emits onEnqueued after the write commits', async () => {
    const seen: number[] = [];
    const off = onEnqueued(() => seen.push(ops().length));
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    off();
    expect(seen).toEqual([1]);
  });
});

describe('flush', () => {
  it('kill after POST before ack → reflush yields 409 → treated as success, one row', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    expect(server.rows('weight-entries')).toHaveLength(1);
    expect(ops()).toHaveLength(1);

    // restart: same db, fresh in-memory state
    resetSyncRuntime();
    server.clearRequests();
    const res = await flush(db, server.api);

    expect(res).toEqual({ sent: 1, remaining: 0 });
    expect(server.requests.map((r) => r.method)).toEqual(['POST', 'GET']);
    expect(server.requests[1].query).toEqual({ 'filters[clientId][$eq]': cid(1) });
    expect(server.rows('weight-entries')).toHaveLength(1);
    expect(localWeight(cid(1))?.documentId).toBe(server.rows('weight-entries')[0].documentId);
  });

  it('409 with edits made after the lost ack sends them as an update', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 98 } });
    server.clearRequests();

    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    expect(server.requests.map((r) => r.method)).toEqual(['POST', 'GET', 'PUT']);
    expect(server.requests[2].body).toEqual({ data: { weightKg: 98 } });
    expect(server.liveRows('weight-entries')[0].weightKg).toBe(98);
  });

  it('an edit enqueued while its PUT is in flight is sent afterwards', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 99 } });
    const running = flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 98 } });

    expect(await running).toEqual({ sent: 2, remaining: 0 });
    expect(byMethod('PUT').map((p) => p.body)).toEqual([{ data: { weightKg: 99 } }, { data: { weightKg: 98 } }]);
    expect(server.liveRows('weight-entries')[0].weightKg).toBe(98);
  });

  it('a delete enqueued while its create is in flight tombstones the new row', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    const running = flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });

    expect(await running).toEqual({ sent: 2, remaining: 0 });
    expect(server.rows('weight-entries')).toHaveLength(1);
    expect(server.liveRows('weight-entries')).toHaveLength(0);
  });

  it('401 pauses flush and keeps ops', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });
    server.failNext('unauthorized', 401);

    const res = await flush(db, server.api);

    expect(res).toEqual({ sent: 0, remaining: 2, stoppedBy: 'unauthorized' });
    expect(server.requests).toHaveLength(1);
    expect(useSession.getState().expired).toBe(true);
    expect(ops().map((o) => o.attempts)).toEqual([0, 0]);
  });

  it('403 keeps ops and calls onForbidden', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.failNext('forbidden', 403);
    const onForbidden = jest.fn();

    const res = await flush(db, server.api, { onForbidden });

    expect(res).toEqual({ sent: 0, remaining: 1, stoppedBy: 'forbidden' });
    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(useSession.getState().expired).toBe(false);
    expect(ops()[0].attempts).toBe(0);
  });

  it('offline keeps ops and retries with backoff', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.offline = true;

    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1, stoppedBy: 'offline' });
    expect(ops()[0]).toMatchObject({ attempts: 1, nextAttemptAt: new Date(T0 + 2_000).toISOString() });

    // Not due yet: skipped without a request.
    server.clearRequests();
    advance(1_999);
    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1 });
    expect(server.requests).toHaveLength(0);

    advance(1);
    await flush(db, server.api);
    expect(ops()[0]).toMatchObject({ attempts: 2, nextAttemptAt: new Date(clockMs + 4_000).toISOString() });

    expect([1, 2, 3, 8, 9, 20].map(backoffMs)).toEqual([2_000, 4_000, 8_000, 256_000, 300_000, 300_000]);

    server.offline = false;
    advance(4_000);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.liveRows('weight-entries')).toHaveLength(1);
  });

  it('5xx stops the flush with backoff', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });
    server.failNext('server', 503);

    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 2, stoppedBy: 'server' });
    expect(server.requests).toHaveLength(1);
    expect(ops()[0]).toMatchObject({ attempts: 1, nextAttemptAt: new Date(T0 + 2_000).toISOString() });
  });

  it('400 records issues on the op and continues with the next op', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });
    const issues = [{ path: ['weightKg'], message: 'Too large' }];
    server.failNext('invalid', 400, issues);

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 1 });
    const [bad] = ops();
    expect(bad.clientId).toBe(cid(1));
    expect(bad.attempts).toBe(1);
    expect(JSON.parse(bad.lastError ?? '{}')).toMatchObject({ kind: 'invalid', status: 400, issues });
    expect(server.liveRows('weight-entries').map((r) => r.clientId)).toEqual([cid(2)]);
  });

  it('update without documentId waits', async () => {
    db.insert(weightEntries)
      .values({ clientId: cid(1), updatedAt: new Date(T0).toISOString(), ...weight(100), source: 'manual' })
      .run();
    db.insert(outbox)
      .values({
        entity: 'weight_entries',
        clientId: cid(1),
        op: 'update',
        payload: { weightKg: 99 },
        createdAt: new Date(T0).toISOString(),
      })
      .run();
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 1 });
    expect(byMethod('PUT')).toHaveLength(0);
    expect(ops()[0]).toMatchObject({ clientId: cid(1), op: 'update', attempts: 0 });
  });

  it('PUT never contains clientId/owner', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await flush(db, server.api);
    await enqueue(db, {
      entity: 'weight_entries',
      clientId: cid(1),
      op: 'update',
      payload: { weightKg: 97, clientId: cid(9), owner: 'someone-else' },
    });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    await flush(db, server.api);

    const puts = byMethod('PUT');
    expect(puts.map((p) => p.body)).toEqual([
      { data: { weightKg: 97 } },
      { data: { deletedAt: new Date(T0).toISOString() } },
    ]);
    const doc = server.rows('weight-entries')[0].documentId;
    expect(puts.map((p) => p.path)).toEqual([`/api/weight-entries/${doc}`, `/api/weight-entries/${doc}`]);
    expect(server.liveRows('weight-entries')).toHaveLength(0);
  });

  it('stores server estimate fields on the local meal after create', async () => {
    await enqueue(db, {
      entity: 'meal_entries',
      clientId: cid(1),
      op: 'create',
      payload: {
        eatenAt: '2026-11-28T12:30:00.000Z',
        localDate: '2026-11-28',
        slot: 'lunch',
        description: 'Chicken rice bowl',
        source: 'ai',
        calories: null,
      },
    });
    await flush(db, server.api);
    const local = db.select().from(mealEntries).where(eq(mealEntries.clientId, cid(1))).get();
    const remote = server.rows('meal-entries')[0];
    expect(local).toMatchObject({
      documentId: remote.documentId,
      updatedAt: remote.updatedAt,
      calories: 480,
      proteinG: 32,
      estimateStatus: 'done',
    });
    expect(local?.items).toHaveLength(1);
  });

  it('concurrent flush calls share one run', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    const [a, b] = await Promise.all([flush(db, server.api), flush(db, server.api)]);
    expect(a).toBe(b);
    expect(byMethod('POST')).toHaveLength(1);
  });

  it('Pending role → no network calls', async () => {
    useSession.setState({ role: 'Pending' });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });

    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1, stoppedBy: 'not_member' });
    await pull(db, server.api, 'weight_entries');
    expect(server.requests).toHaveLength(0);
  });
});

describe('pull', () => {
  const cursorOf = (entity: 'weight_entries' | 'recipes') =>
    db.select().from(syncState).where(eq(syncState.entity, entity)).get();

  const cursorQuery = (t: string, id: string) => ({
    'filters[$or][0][updatedAt][$gt]': t,
    'filters[$or][1][$and][0][updatedAt][$eq]': t,
    'filters[$or][1][$and][1][documentId][$gt]': id,
    'sort[0]': 'updatedAt:asc',
    'sort[1]': 'documentId:asc',
    'pagination[pageSize]': '200',
  });

  it('pull applies tombstones and advances cursor', async () => {
    const a = server.seed('weight-entries', { clientId: cid(1), ...weight(100) });
    const b = server.seed('weight-entries', { clientId: cid(2), ...weight(101) });

    await pull(db, server.api, 'weight_entries');
    expect(server.requests[0].query).toEqual({
      'sort[0]': 'updatedAt:asc',
      'sort[1]': 'documentId:asc',
      'pagination[pageSize]': '200',
    });
    expect(localWeight(cid(1))).toMatchObject({ documentId: a.documentId, weightKg: 100, deletedAt: null });
    expect(localWeight(cid(2))).toMatchObject({ documentId: b.documentId, weightKg: 101 });
    expect(cursorOf('weight_entries')).toMatchObject({
      cursorUpdatedAt: b.updatedAt,
      cursorDocumentId: b.documentId,
    });

    const tomb = server.edit('weight-entries', a.documentId, { deletedAt: '2026-11-28T13:00:00.000Z' });
    server.clearRequests();
    await pull(db, server.api, 'weight_entries');

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0].query).toEqual(cursorQuery(b.updatedAt, b.documentId));
    expect(localWeight(cid(1))?.deletedAt).toBe('2026-11-28T13:00:00.000Z');
    expect(localWeight(cid(1))?.updatedAt).toBe(tomb.updatedAt);
    expect(cursorOf('weight_entries')).toMatchObject({
      cursorUpdatedAt: tomb.updatedAt,
      cursorDocumentId: tomb.documentId,
    });
  });

  it('the cursor pair does not skip same-millisecond rows across a page boundary', async () => {
    for (let i = 0; i < 150; i++) server.seed('weight-entries', { clientId: cid(i), ...weight(100) });
    server.freezeTime('2026-11-28T09:00:00.000Z');
    for (let i = 150; i < 251; i++) server.seed('weight-entries', { clientId: cid(i), ...weight(100) });

    await pull(db, server.api, 'weight_entries');

    expect(server.requests).toHaveLength(2);
    const sorted = server
      .rows('weight-entries')
      .sort((x, y) => x.updatedAt.localeCompare(y.updatedAt) || x.documentId.localeCompare(y.documentId));
    const boundary = sorted[199];
    expect(boundary.updatedAt).toBe('2026-11-28T09:00:00.000Z');
    // rows after the boundary share its millisecond: a plain updatedAt>t cursor would skip them
    expect(sorted.slice(200).every((r) => r.updatedAt === boundary.updatedAt)).toBe(true);
    expect(server.requests[1].query).toEqual(cursorQuery(boundary.updatedAt, boundary.documentId));
    expect(db.select().from(weightEntries).all()).toHaveLength(251);
    expect(cursorOf('weight_entries')?.cursorDocumentId).toBe(sorted[250].documentId);
  });

  it('pages of exactly 200 rows fetch one more (empty) page', async () => {
    for (let i = 0; i < 200; i++) server.seed('weight-entries', { clientId: cid(i), ...weight(100) });
    await pull(db, server.api, 'weight_entries');
    expect(server.requests).toHaveLength(2);
    expect(db.select().from(weightEntries).all()).toHaveLength(200);
  });

  it('pull does not overwrite rows with pending ops but records a missing documentId', async () => {
    // Row 1: synced, then edited locally (pending update) while another device edits it too.
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await flush(db, server.api);
    // Row 2: created, POST applied, ack lost (pending create, no local documentId).
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    expect(localWeight(cid(2))?.documentId).toBeNull();
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'update', payload: { weightKg: 90 } });

    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 95 } });
    server.edit('weight-entries', localWeight(cid(1))?.documentId as string, { weightKg: 120 });

    await pull(db, server.api, 'weight_entries');

    expect(localWeight(cid(1))?.weightKg).toBe(95);
    const remote2 = server.rows('weight-entries').find((r) => r.clientId === cid(2));
    expect(localWeight(cid(2))).toMatchObject({ weightKg: 90, documentId: remote2?.documentId });
    expect(ops()).toHaveLength(2);
  });

  it('recipes (no clientId) are stored with clientId = documentId', async () => {
    const r = server.seed('recipes', {
      title: 'Overnight oats',
      summary: 'Oats soaked in milk',
      ingredients: [{ qty: '50 g', name: 'oats' }],
      steps: ['Mix', 'Chill'],
      prepMinutes: 5,
      servings: 1,
      caloriesPerServing: 350,
      proteinPerServing: 20,
      tags: ['breakfast'],
      image: null,
    });
    await pull(db, server.api, 'recipes');
    await pull(db, server.api, 'recipes');
    const rows = db.query.recipes.findMany().sync();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ clientId: r.documentId, documentId: r.documentId, steps: ['Mix', 'Chill'] });
  });
});

// ---------------------------------------------------------------------------
// Property: for any interleaving of enqueue/flush/crash, the server ends with
// exactly the intended rows.

type Action =
  | { t: 'create'; w: number }
  | { t: 'update'; pick: number; w: number }
  | { t: 'delete'; pick: number }
  | { t: 'flush' }
  | { t: 'crash' }
  | { t: 'offline' }
  | { t: 'restart' }
  | { t: 'tick'; ms: number }
  | { t: 'raceUpdate'; pick: number; w: number }
  | { t: 'raceDelete'; pick: number };

const weightArb = fc.integer({ min: 400, max: 1500 }).map((n) => n / 10);
const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 4, arbitrary: weightArb.map((w) => ({ t: 'create' as const, w })) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('update' as const), pick: fc.nat(), w: weightArb }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('delete' as const), pick: fc.nat() }) },
  { weight: 3, arbitrary: fc.constant({ t: 'flush' as const }) },
  { weight: 3, arbitrary: fc.constant({ t: 'crash' as const }) },
  { weight: 1, arbitrary: fc.constant({ t: 'offline' as const }) },
  { weight: 2, arbitrary: fc.constant({ t: 'restart' as const }) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 400_000 }).map((ms) => ({ t: 'tick' as const, ms })) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('raceUpdate' as const), pick: fc.nat(), w: weightArb }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('raceDelete' as const), pick: fc.nat() }) },
);

describe('sync property', () => {
  it('for any interleaving of enqueue/flush/crash, server ends with exactly the intended rows', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(actionArb, { maxLength: 30 }), async (actions) => {
        clockMs = T0;
        resetSyncRuntime();
        const pdb = createDb('memory');
        const srv = createFakeServer();
        const intended = new Map<string, number | null>(); // clientId → weightKg, null = deleted
        let next = 0;
        const alive = () => [...intended].filter(([, w]) => w !== null).map(([id]) => id);
        const pickAlive = (pick: number) => {
          const ids = alive();
          return ids.length ? ids[pick % ids.length] : null;
        };
        const tryFlush = async () => {
          try {
            await flush(pdb, srv.api);
          } catch (e) {
            if (!(e instanceof CrashError)) throw e;
          }
        };
        const doUpdate = async (id: string, w: number) => {
          await enqueue(pdb, { entity: 'weight_entries', clientId: id, op: 'update', payload: { weightKg: w } });
          intended.set(id, w);
        };
        const doDelete = async (id: string) => {
          await enqueue(pdb, { entity: 'weight_entries', clientId: id, op: 'delete' });
          intended.set(id, null);
        };

        for (const a of actions) {
          advance(1);
          switch (a.t) {
            case 'create': {
              const id = cid(next++);
              await enqueue(pdb, { entity: 'weight_entries', clientId: id, op: 'create', payload: weight(a.w) });
              intended.set(id, a.w);
              break;
            }
            case 'update': {
              const id = pickAlive(a.pick);
              if (id) await doUpdate(id, a.w);
              break;
            }
            case 'delete': {
              const id = pickAlive(a.pick);
              if (id) await doDelete(id);
              break;
            }
            case 'flush':
              await tryFlush();
              break;
            case 'crash':
              srv.crashNextWrite();
              await tryFlush();
              break;
            case 'offline':
              srv.offline = true;
              await tryFlush();
              srv.offline = false;
              break;
            case 'restart':
              resetSyncRuntime();
              break;
            case 'tick':
              advance(a.ms);
              break;
            case 'raceUpdate':
            case 'raceDelete': {
              // Enqueue while a flush is mid-request.
              const running = tryFlush();
              const id = pickAlive(a.pick);
              if (id) {
                if (a.t === 'raceUpdate') await doUpdate(id, a.w);
                else await doDelete(id);
              }
              await running;
              break;
            }
          }
          srv.disarmCrash(); // a crash that found no write to hit must not leak into the next action
        }

        // Final clean flush: online, every backoff elapsed.
        resetSyncRuntime();
        let remaining = -1;
        for (let i = 0; i < 5 && remaining !== 0; i++) {
          advance(3_600_000);
          remaining = (await flush(pdb, srv.api)).remaining;
        }
        expect(remaining).toBe(0);
        expect(srv.violations).toEqual([]);

        const all = srv.rows('weight-entries');
        const ids = all.map((r) => r.clientId);
        expect(new Set(ids).size).toBe(ids.length); // no duplicates
        const live = new Map(srv.liveRows('weight-entries').map((r) => [r.clientId as string, r.weightKg]));
        const want = new Map(alive().map((id) => [id, intended.get(id)]));
        expect(live).toEqual(want);

        // and the local db agrees: every live intended row has its documentId
        for (const id of alive()) {
          const row = pdb
            .select()
            .from(weightEntries)
            .where(and(eq(weightEntries.clientId, id)))
            .get();
          expect(row?.documentId).toBe(all.find((r) => r.clientId === id)?.documentId);
        }
      }),
      {
        numRuns: 300,
        // Hand-picked interleavings that must always be covered, whatever the seed.
        examples: [
          [[{ t: 'create', w: 50 }, { t: 'raceUpdate', pick: 0, w: 51 }]],
          [[{ t: 'create', w: 50 }, { t: 'raceDelete', pick: 0 }]],
          [[{ t: 'create', w: 50 }, { t: 'crash' }, { t: 'update', pick: 0, w: 51 }]],
          [[{ t: 'create', w: 50 }, { t: 'crash' }, { t: 'delete', pick: 0 }]],
          [[{ t: 'create', w: 50 }, { t: 'flush' }, { t: 'update', pick: 0, w: 51 }, { t: 'raceUpdate', pick: 0, w: 52 }]],
          [[{ t: 'create', w: 50 }, { t: 'flush' }, { t: 'update', pick: 0, w: 51 }, { t: 'raceDelete', pick: 0 }]],
        ],
      },
    );
  });
});
