import { eq, getTableColumns } from 'drizzle-orm';
import { activitySessions } from '@/features/activity/schema';
import { userRecipes } from '@/features/recipes/mine/schema';
import { sleepNights } from '@/features/health/sleep/schema';
import { bodyMeasurements } from '@/features/progress/body/schema';
import { keptLifts } from '@/features/gym/keptLiftsSchema';
import { warmupTemplates } from '@/features/gym/warmupTemplatesSchema';
import { trainingPlans } from '@/features/gym/trainingPlansSchema';
import { dayTags } from '@/features/daytags/schema';
import { pauses } from '@/features/pauses/schema';
import * as fc from 'fast-check';

import { ApiError } from '../../api/client';
import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { setIdSource } from '../ids';
import { discardFailedOp, enqueue, failedCount, listFailedOps, onEnqueued, registerValidator } from '../outbox';
import { dayOffs, mealEntries, outbox, savedMeals, syncState, weightEntries } from '../schema';
import {
  type Api,
  backoffMs,
  ENTITY_FIELDS,
  ENTITY_PATHS,
  flush,
  getPullErrors,
  LOCAL_ONLY_FIELDS,
  pull,
  pulledFieldsKey,
  resetSyncRuntime,
  syncAll,
} from '../sync';
import { workoutSessions } from '../../features/gym/schema';
import { gyms } from '../../features/gyms/schema';
import { checkIns } from '../../features/checkin/schema';
import { dailySteps } from '../../features/health/schema';
import { myFoods } from '@/features/foods/schema';
import { waterEntries } from '@/features/water/schema';
import Storage from 'expo-sqlite/kv-store';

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
/** The decoded fields[] params every request must carry. */
const fieldsQuery = (entity: keyof typeof ENTITY_FIELDS) =>
  Object.fromEntries(ENTITY_FIELDS[entity].map((f, i) => [`fields[${i}]`, f]));

describe('outbox coalescing', () => {
  it('create then update offline coalesces to one POST', async () => {
    server.offline = true;
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    expect((await flush(db, server.api)).stoppedBy).toBe('offline');
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 65.5 } });
    expect(ops()).toHaveLength(1);
    expect(ops()[0].op).toBe('create');

    server.offline = false;
    server.clearRequests();
    advance(60_000);
    const res = await flush(db, server.api);

    expect(res).toEqual({ sent: 1, remaining: 0 });
    expect(server.requests.map((r) => r.method)).toEqual(['POST']);
    expect(server.requests[0].body?.data).toMatchObject({ clientId: cid(1), weightKg: 65.5 });
    expect(server.liveRows('weight-entries')).toHaveLength(1);
    expect(localWeight(cid(1))?.documentId).toBe(server.rows('weight-entries')[0].documentId);
  });

  it('create then delete offline sends nothing', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    expect(ops()).toHaveLength(0);
    // The local row is tombstoned, never hard-deleted.
    expect(localWeight(cid(1))?.deletedAt).toBe(new Date(T0).toISOString());

    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 0 });
    expect(server.requests).toHaveLength(0);
  });

  it('update then update merges, update then delete leaves a single delete', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 65 } });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { localDate: '2026-11-27' } });
    expect(ops()).toHaveLength(1);
    expect(ops()[0]).toMatchObject({ op: 'update', payload: { weightKg: 65, localDate: '2026-11-27' } });

    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    expect(ops()).toHaveLength(1);
    expect(ops()[0]).toMatchObject({ op: 'delete', payload: { deletedAt: new Date(T0).toISOString() } });
  });

  it('ops for different clientIds never coalesce', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(67) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'delete' });
    expect(ops().map((o) => [o.clientId, o.op])).toEqual([[cid(1), 'create']]);
  });

  it('a create that may have reached the server is not cancelled by a delete', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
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

  it('recipes are not a synced entity (TanStack Query, task E2)', async () => {
    expect(Object.keys(ENTITY_PATHS)).not.toContain('recipes');
    await expect(
      enqueue(db, { entity: 'recipes' as never, clientId: cid(1), op: 'create', payload: {} }),
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('emits onEnqueued after the write commits', async () => {
    const seen: number[] = [];
    const off = onEnqueued(() => seen.push(ops().length));
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    off();
    expect(seen).toEqual([1]);
  });
});

describe('flush', () => {
  it('kill after POST before ack → reflush yields 409 → treated as success, one row', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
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
    expect(server.requests[1].query).toEqual({
      'filters[clientId][$eq]': cid(1),
      'pagination[start]': '0',
      'pagination[limit]': '1',
      'pagination[withCount]': 'false',
      ...fieldsQuery('weight_entries'),
    });
    expect(server.rows('weight-entries')).toHaveLength(1);
    expect(localWeight(cid(1))?.documentId).toBe(server.rows('weight-entries')[0].documentId);
  });

  it('409 with edits made after the lost ack sends them as an update', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 64 } });
    server.clearRequests();

    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    expect(server.requests.map((r) => r.method)).toEqual(['POST', 'GET', 'PUT']);
    expect(server.requests[2].body).toEqual({ data: { weightKg: 64 } });
    expect(server.liveRows('weight-entries')[0].weightKg).toBe(64);
  });

  it('an edit enqueued while its PUT is in flight is sent afterwards', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 65 } });
    const running = flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 64 } });

    expect(await running).toEqual({ sent: 2, remaining: 0 });
    expect(byMethod('PUT').map((p) => p.body)).toEqual([{ data: { weightKg: 65 } }, { data: { weightKg: 64 } }]);
    expect(server.liveRows('weight-entries')[0].weightKg).toBe(64);
  });

  it('a delete enqueued while its create is in flight tombstones the new row', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    const running = flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });

    expect(await running).toEqual({ sent: 2, remaining: 0 });
    expect(server.rows('weight-entries')).toHaveLength(1);
    expect(server.liveRows('weight-entries')).toHaveLength(0);
  });

  it('401 pauses flush and keeps ops', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(67) });
    server.failNext('unauthorized', 401);

    const res = await flush(db, server.api);

    expect(res).toEqual({ sent: 0, remaining: 2, stoppedBy: 'unauthorized' });
    expect(server.requests).toHaveLength(1);
    expect(useSession.getState().expired).toBe(true);
    expect(ops().map((o) => o.attempts)).toEqual([0, 0]);
  });

  it('403 keeps ops and calls onForbidden', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    server.failNext('forbidden', 403);
    const onForbidden = jest.fn();

    const res = await flush(db, server.api, { onForbidden });

    expect(res).toEqual({ sent: 0, remaining: 1, stoppedBy: 'forbidden' });
    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(useSession.getState().expired).toBe(false);
    expect(ops()[0].attempts).toBe(0);
  });

  it('offline keeps ops and retries on the next trigger without backoff', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    server.offline = true;

    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1, stoppedBy: 'offline' });
    // Offline isn't the op's fault: no attempt bump, no nextAttemptAt (the reconnect trigger sends at once).
    expect(ops()[0]).toMatchObject({ attempts: 0, nextAttemptAt: null });
    expect(JSON.parse(ops()[0].lastError ?? '{}')).toMatchObject({ kind: 'offline' });

    server.offline = false;
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.liveRows('weight-entries')).toHaveLength(1);
  });

  it('5xx stops the flush with backoff', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(67) });
    server.failNext('server', 503);

    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 2, stoppedBy: 'server' });
    expect(server.requests).toHaveLength(1);
    expect(ops()[0]).toMatchObject({ attempts: 1, nextAttemptAt: new Date(T0 + 2_000).toISOString() });

    // Not due yet: op 1 is skipped without a request; op 2 (another clientId) still goes.
    server.clearRequests();
    advance(1_999);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 1 });
    expect(server.requests.map((r) => r.body?.data.clientId)).toEqual([cid(2)]);
    advance(1);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });

    expect([1, 2, 3, 8, 9, 20].map(backoffMs)).toEqual([2_000, 4_000, 8_000, 256_000, 300_000, 300_000]);
  });

  it('400 moves the op to failed with its issues, and continues with the next op', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(67) });
    const issues = [{ path: ['weightKg'], message: 'Too large' }];
    server.failNext('invalid', 400, issues);

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 1 });
    const [bad] = ops();
    expect(bad).toMatchObject({
      clientId: cid(1),
      status: 'failed',
      failedAt: new Date(T0).toISOString(),
      attempts: 1,
      issues,
      nextAttemptAt: null,
    });
    expect(JSON.parse(bad.lastError ?? '{}')).toMatchObject({ kind: 'invalid', status: 400, issues });
    expect(server.liveRows('weight-entries').map((r) => r.clientId)).toEqual([cid(2)]);

    // Not retried with backoff: later flushes never send it, however much time passes.
    server.clearRequests();
    advance(3_600_000);
    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1 });
    expect(server.requests).toHaveLength(0);
  });

  it('update without documentId waits', async () => {
    db.insert(weightEntries)
      .values({ clientId: cid(1), updatedAt: new Date(T0).toISOString(), ...weight(66), source: 'manual' })
      .run();
    db.insert(outbox)
      .values({
        entity: 'weight_entries',
        clientId: cid(1),
        op: 'update',
        payload: { weightKg: 65 },
        createdAt: new Date(T0).toISOString(),
      })
      .run();
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(67) });

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 1 });
    expect(byMethod('PUT')).toHaveLength(0);
    expect(ops()[0]).toMatchObject({ clientId: cid(1), op: 'update', attempts: 0 });
  });

  it('PUT never contains clientId/owner', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    await flush(db, server.api);
    await enqueue(db, {
      entity: 'weight_entries',
      clientId: cid(1),
      op: 'update',
      payload: { weightKg: 72, clientId: cid(9), owner: 'someone-else' },
    });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    await flush(db, server.api);

    const puts = byMethod('PUT');
    expect(puts.map((p) => p.body)).toEqual([
      { data: { weightKg: 72 } },
      { data: { deletedAt: new Date(T0).toISOString() } },
    ]);
    const doc = server.rows('weight-entries')[0].documentId;
    expect(puts.map((p) => p.path)).toEqual([`/api/weight-entries/${doc}`, `/api/weight-entries/${doc}`]);
    expect(server.liveRows('weight-entries')).toHaveLength(0);
  });

  it('a server null for a NOT NULL column with a default (a row older than the attribute) takes the default, and the pull goes on', async () => {
    server.seed('meal-entries', {
      clientId: cid(7),
      eatenAt: '2026-11-20T12:30:00.000Z',
      localDate: '2026-11-20',
      slot: 'lunch',
      description: 'Lentil soup',
      source: 'ai',
      calories: 420,
      proteinG: 24,
      estimateStatus: 'done',
      // Stored before these attributes existed: Strapi answers null.
      estimateExact: null,
      restaurantPortion: null,
      servings: null,
    });
    await pull(db, server.api, 'meal_entries');
    expect(db.select().from(mealEntries).where(eq(mealEntries.clientId, cid(7))).get()).toMatchObject({
      calories: 420,
      estimateExact: false,
      restaurantPortion: false,
      servings: 1,
    });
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

  it('sends and requests the meal label; requests estimateExact but never sends it (meal-finetune §A)', async () => {
    await enqueue(db, {
      entity: 'meal_entries',
      clientId: cid(1),
      op: 'create',
      payload: {
        eatenAt: '2026-11-28T12:30:00.000Z',
        localDate: '2026-11-28',
        slot: 'lunch',
        description: 'Chicken rice bowl',
        source: 'manual',
        label: { servingSize: '1 bowl', kcalPerServing: 480, proteinPerServing: 32, servingsEaten: 1 },
      },
    });
    await flush(db, server.api);
    await enqueue(db, { entity: 'meal_entries', clientId: cid(1), op: 'update', payload: { label: null, description: 'Chicken rice bowl, large' } });
    await flush(db, server.api);
    await pull(db, server.api, 'meal_entries');
    const meal = server.requests.filter((r) => r.path.startsWith('/api/meal-entries'));
    expect(meal.length).toBeGreaterThanOrEqual(3);
    const bodies = meal.flatMap((r) => (r.body ? [(r.body as { data: Record<string, unknown> }).data] : []));
    expect(bodies[0]).toHaveProperty('label', { servingSize: '1 bowl', kcalPerServing: 480, proteinPerServing: 32, servingsEaten: 1 });
    expect(bodies[1]).toHaveProperty('label', null);
    for (const b of bodies) expect(b).not.toHaveProperty('estimateExact');
    expect(ENTITY_FIELDS.meal_entries).toContain('label');
    expect(ENTITY_FIELDS.meal_entries).toContain('estimateExact');
  });

  it('concurrent flush calls share one run', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    const [a, b] = await Promise.all([flush(db, server.api), flush(db, server.api)]);
    expect(a).toBe(b);
    expect(byMethod('POST')).toHaveLength(1);
  });

  it('Pending role → no network calls', async () => {
    useSession.setState({ role: 'Pending' });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });

    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1, stoppedBy: 'not_member' });
    await pull(db, server.api, 'weight_entries');
    expect(server.requests).toHaveLength(0);
  });
});

describe('pull', () => {
  const cursorOf = (entity: 'weight_entries' | 'day_offs') =>
    db.select().from(syncState).where(eq(syncState.entity, entity)).get();

  const pageQuery = {
    'sort[0]': 'updatedAt:asc',
    'sort[1]': 'documentId:asc',
    'pagination[start]': '0',
    'pagination[limit]': '200',
    'pagination[withCount]': 'false',
    ...fieldsQuery('weight_entries'),
  };
  const cursorQuery = (t: string, id: string) => ({
    'filters[$or][0][updatedAt][$gt]': t,
    'filters[$or][1][$and][0][updatedAt][$eq]': t,
    'filters[$or][1][$and][1][documentId][$gt]': id,
    ...pageQuery,
  });

  it('rows pulled before a column existed are read again once the fields change (QA 2: a leftover shown as a usual)', async () => {
    const leftover = server.seed('saved-meals', {
      clientId: cid(1),
      name: 'Burrito bowl (½)',
      description: 'Burrito bowl',
      items: [],
      calories: 400,
      proteinG: 22,
      kind: 'leftover',
      expiresAt: '2026-11-30T12:00:00.000Z',
    });
    await pull(db, server.api, 'saved_meals');
    // As an older app (without `kind`) left it: the column empty, the cursor past the row
    db.update(savedMeals).set({ kind: null, expiresAt: null }).where(eq(savedMeals.clientId, cid(1))).run();
    Storage.setItemSync(pulledFieldsKey('saved_meals'), 'clientId,documentId,updatedAt,deletedAt,name');

    server.clearRequests();
    await pull(db, server.api, 'saved_meals');
    // The cursor was reset: no filters, every row read again
    expect(server.requests[0].query).not.toHaveProperty(['filters[$or][0][updatedAt][$gt]']);
    expect(db.select().from(savedMeals).where(eq(savedMeals.clientId, cid(1))).get()).toMatchObject({
      documentId: leftover.documentId,
      kind: 'leftover',
      expiresAt: '2026-11-30T12:00:00.000Z',
    });
    expect(Storage.getItemSync(pulledFieldsKey('saved_meals'))).toBe(ENTITY_FIELDS.saved_meals.join(','));

    // Same fields next time: the cursor is kept (no second full pull)
    server.clearRequests();
    await pull(db, server.api, 'saved_meals');
    expect(server.requests[0].query).toHaveProperty(['filters[$or][0][updatedAt][$gt]']);
  });

  it('pull applies tombstones and advances cursor', async () => {
    const a = server.seed('weight-entries', { clientId: cid(1), ...weight(66) });
    const b = server.seed('weight-entries', { clientId: cid(2), ...weight(67) });

    await pull(db, server.api, 'weight_entries');
    expect(server.requests[0].query).toEqual(pageQuery); // first pull: no filters
    expect(localWeight(cid(1))).toMatchObject({ documentId: a.documentId, weightKg: 66, deletedAt: null });
    expect(localWeight(cid(2))).toMatchObject({ documentId: b.documentId, weightKg: 67 });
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
    for (let i = 0; i < 150; i++) server.seed('weight-entries', { clientId: cid(i), ...weight(66) });
    server.freezeTime('2026-11-28T09:00:00.000Z');
    for (let i = 150; i < 251; i++) server.seed('weight-entries', { clientId: cid(i), ...weight(66) });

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
    for (let i = 0; i < 200; i++) server.seed('weight-entries', { clientId: cid(i), ...weight(66) });
    await pull(db, server.api, 'weight_entries');
    expect(server.requests).toHaveLength(2);
    expect(db.select().from(weightEntries).all()).toHaveLength(200);
  });

  it('pull does not overwrite rows with pending ops but records a missing documentId', async () => {
    // Row 1: synced, then edited locally (pending update) while another device edits it too.
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    await flush(db, server.api);
    // Row 2: created, POST applied, ack lost (pending create, no local documentId).
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(67) });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    expect(localWeight(cid(2))?.documentId).toBeNull();
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'update', payload: { weightKg: 65 } });

    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 70 } });
    server.edit('weight-entries', localWeight(cid(1))?.documentId as string, { weightKg: 72 });

    await pull(db, server.api, 'weight_entries');

    expect(localWeight(cid(1))?.weightKg).toBe(70);
    const remote2 = server.rows('weight-entries').find((r) => r.clientId === cid(2));
    expect(localWeight(cid(2))).toMatchObject({ weightKg: 65, documentId: remote2?.documentId });
    expect(ops()).toHaveLength(2);
  });

  it('keyset paging pulls 250 rows as 200 + 50 and ends the cursor on the last row', async () => {
    for (let i = 0; i < 250; i++) server.seed('weight-entries', { clientId: cid(i), ...weight(66) });

    await pull(db, server.api, 'weight_entries');

    expect(server.requests).toHaveLength(2);
    const sorted = server
      .rows('weight-entries')
      .sort((x, y) => x.updatedAt.localeCompare(y.updatedAt) || x.documentId.localeCompare(y.documentId));
    expect(server.requests[0].query).toEqual(pageQuery);
    expect(server.requests[1].query).toEqual(cursorQuery(sorted[199].updatedAt, sorted[199].documentId));
    expect(db.select().from(weightEntries).all()).toHaveLength(250);
    expect(cursorOf('weight_entries')).toMatchObject({
      cursorUpdatedAt: sorted[249].updatedAt,
      cursorDocumentId: sorted[249].documentId,
    });
  });

  it('fields[] lists are exactly the local table columns, for every synced entity', () => {
    const tables = {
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
      pauses,
      warmup_templates: warmupTemplates,
    };
    expect(Object.keys(ENTITY_FIELDS).sort()).toEqual(Object.keys(tables).sort());
    for (const [entity, table] of Object.entries(tables)) {
      const localOnly = LOCAL_ONLY_FIELDS[entity as keyof typeof tables] ?? [];
      const columns = Object.values(getTableColumns(table))
        .map((c) => c.name)
        .filter((c) => !localOnly.includes(c));
      expect([...ENTITY_FIELDS[entity as keyof typeof tables]].sort()).toEqual(columns.sort());
      expect(ENTITY_FIELDS[entity as keyof typeof tables]).toEqual(
        expect.arrayContaining(['clientId', 'documentId', 'updatedAt', 'deletedAt']),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Review round 1 fixes

describe('review round 1', () => {
  const dayOff = (localDate: string, note: string | null = null) => ({ localDate, note });
  const localDayOffs = () => db.select().from(dayOffs).all();

  it('I1: clearing a field to null while a PUT of another field is in flight is sent', async () => {
    await enqueue(db, {
      entity: 'weight_entries',
      clientId: cid(1),
      op: 'create',
      payload: { ...weight(66), externalId: 'ext-1' },
    });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 65 } });
    const running = flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { externalId: null } });
    await running;

    expect(ops()).toHaveLength(0);
    expect(byMethod('PUT').map((r) => r.body)).toEqual([{ data: { weightKg: 65 } }, { data: { externalId: null } }]);
    expect(server.liveRows('weight-entries')[0]).toMatchObject({ weightKg: 65, externalId: null });
    expect(localWeight(cid(1))).toMatchObject({ weightKg: 65, externalId: null });
  });

  it('I2: an enqueue during the pull phase is flushed before syncAll resolves', async () => {
    let injected = false;
    const api: Api = async <T,>(path: string, init?: RequestInit) => {
      const res = await server.api<T>(path, init);
      if (!injected && path.startsWith('/api/saved-meals?')) {
        injected = true;
        await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
        void syncAll(db, api); // what the debounced trigger does: joins the running syncAll
      }
      return res;
    };

    await syncAll(db, api);

    expect(injected).toBe(true);
    expect(ops()).toHaveLength(0);
    expect(server.liveRows('weight-entries')).toHaveLength(1);
  });

  it('an enqueue during the last allowed pass re-arms one more syncAll instead of stranding it', async () => {
    let injected = 0;
    const api: Api = async <T,>(path: string, init?: RequestInit) => {
      const res = await server.api<T>(path, init);
      // Every pass (all 3 allowed) gets a new enqueue + trigger during its pull phase.
      if (injected < 3 && path.startsWith('/api/saved-meals?')) {
        await enqueue(db, { entity: 'weight_entries', clientId: cid(++injected), op: 'create', payload: weight(66) });
        void syncAll(db, api);
      }
      return res;
    };

    await syncAll(db, api);
    expect(injected).toBe(3);
    expect(ops()).toHaveLength(1); // enqueued during pass 3: pending after the capped run

    // No further trigger from us: only the re-armed run may send it.
    for (let i = 0; i < 50 && ops().length > 0; i++) await new Promise((r) => setTimeout(r, 0));
    expect(ops()).toHaveLength(0);
    expect(server.liveRows('weight-entries')).toHaveLength(3);
  });

  it('I3a: a never-sent local day-off clashing with a server one is replaced, its note carried over', async () => {
    const srv = server.seed('day-offs', { clientId: cid(9), ...dayOff('2026-11-28') });
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28', 'Rest day') });

    await pull(db, server.api, 'day_offs');

    expect(localDayOffs()).toEqual([
      expect.objectContaining({ clientId: cid(9), documentId: srv.documentId, note: 'Rest day', deletedAt: null }),
    ]);
    expect(ops().map((o) => [o.clientId, o.op, o.payload])).toEqual([[cid(9), 'update', { note: 'Rest day' }]]);
    expect(db.select().from(syncState).where(eq(syncState.entity, 'day_offs')).get()?.cursorDocumentId).toBe(
      srv.documentId,
    );

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(byMethod('POST')).toHaveLength(0);
    expect(server.liveRows('day-offs')).toEqual([expect.objectContaining({ clientId: cid(9), note: 'Rest day' })]);
  });

  it('I3a: a never-sent local weight with the same externalId is dropped for the server row', async () => {
    const srv = server.seed('weight-entries', { clientId: cid(9), ...weight(55), externalId: 'hc-1' });
    await enqueue(db, {
      entity: 'weight_entries',
      clientId: cid(1),
      op: 'create',
      payload: { ...weight(56), externalId: 'hc-1' },
    });

    await pull(db, server.api, 'weight_entries');

    expect(localWeight(cid(1))).toBeUndefined();
    expect(localWeight(cid(9))).toMatchObject({ documentId: srv.documentId, weightKg: 55 });
    expect(ops()).toHaveLength(0);
  });

  it('I3b: a synced local day-off clashing with a server one is tombstoned and deleted on the server', async () => {
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28') });
    await flush(db, server.api); // local updatedAt := server stamp
    server.seed('day-offs', { clientId: cid(9), documentId: '000000000000000000000000', ...dayOff('2026-11-28', 'Other device') });

    await pull(db, server.api, 'day_offs');
    expect(localDayOffs().filter((d) => !d.deletedAt).map((d) => d.clientId)).toEqual([cid(9)]);
    expect(ops().map((o) => [o.clientId, o.op])).toEqual([[cid(1), 'delete']]);

    await flush(db, server.api);
    expect(server.liveRows('day-offs').map((d) => d.clientId)).toEqual([cid(9)]);
  });

  it('I3b: the server row is kept even when the local rival is newer; its note is carried over', async () => {
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28') });
    await flush(db, server.api);
    server.seed('day-offs', { clientId: cid(9), documentId: '000000000000000000000000', ...dayOff('2026-11-28') });
    // Local edit after the server row was written (local clock is ahead of the fake server's).
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'update', payload: { note: 'Mine' } });
    await pull(db, server.api, 'day_offs');

    const live = localDayOffs().filter((d) => !d.deletedAt);
    expect(live.map((d) => [d.clientId, d.note])).toEqual([[cid(9), 'Mine']]);
    // The rival's pending update became its delete; the note goes onto the server row.
    expect(ops().map((o) => [o.clientId, o.op, o.payload])).toEqual([
      [cid(1), 'delete', { deletedAt: expect.any(String) }],
      [cid(9), 'update', { note: 'Mine' }],
    ]);

    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    expect(server.liveRows('day-offs').map((d) => [d.clientId, d.note])).toEqual([[cid(9), 'Mine']]);
  });

  it('I3b: a synced rival with the same note as the server row carries nothing over', async () => {
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28', 'Rest') });
    await flush(db, server.api);
    server.seed('day-offs', { clientId: cid(9), documentId: '000000000000000000000000', ...dayOff('2026-11-28', 'Rest') });
    await pull(db, server.api, 'day_offs');
    expect(ops().map((o) => [o.clientId, o.op])).toEqual([[cid(1), 'delete']]);
    expect(localDayOffs().filter((d) => !d.deletedAt).map((d) => d.clientId)).toEqual([cid(9)]);
  });

  it('I3b: a rival whose create may be on the server gets its delete appended after the create', async () => {
    await enqueue(db, {
      entity: 'weight_entries',
      clientId: cid(1),
      op: 'create',
      payload: { ...weight(56), externalId: 'hc-1' },
    });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    server.freezeTime('2026-11-27T00:00:00.000Z'); // older than the local row: the server row is still kept
    server.seed('weight-entries', { clientId: cid(9), ...weight(55), externalId: 'hc-1' });

    await pull(db, server.api, 'weight_entries');
    // The pull also brought cid(1)'s own row (its POST had landed): that create is settled
    // (sync.ts settleCreate), so only the delete is left to send.
    expect(ops().map((o) => [o.clientId, o.op])).toEqual([[cid(1), 'delete']]);

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.liveRows('weight-entries').map((r) => r.clientId)).toEqual([cid(9)]);
    expect(localWeight(cid(1))?.deletedAt).not.toBeNull();
  });

  it('I3: one entity failing to pull does not block the others', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    server.seed('weight-entries', { clientId: cid(1), ...weight(66) });
    server.failNext('invalid', 400); // first request of syncAll: the meal_entries pull

    await syncAll(db, server.api);

    expect(server.requests[0].path).toBe('/api/meal-entries');
    expect(localWeight(cid(1))).toBeDefined();
    expect([...getPullErrors().keys()]).toEqual(['meal_entries']);
    expect(warn).toHaveBeenCalledTimes(1);

    await syncAll(db, server.api); // recovers: error cleared
    expect(getPullErrors().size).toBe(0);
    warn.mockRestore();
  });

  it('I4: an expired session blocks sync until sign-in, then the queue flushes', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    server.failNext('unauthorized', 401);
    expect((await flush(db, server.api)).stoppedBy).toBe('unauthorized');
    expect(useSession.getState().expired).toBe(true);

    server.clearRequests();
    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1, stoppedBy: 'expired' });
    await pull(db, server.api, 'weight_entries');
    await syncAll(db, server.api);
    expect(server.requests).toHaveLength(0);

    useSession.getState().setExpired(false);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
  });

  it('M1: ops run in id order even if the wall clock jumps backwards', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    advance(-3_600_000); // clock set back an hour
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    expect(ops()[1].createdAt < ops()[0].createdAt).toBe(true);

    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    expect(server.liveRows('weight-entries')).toHaveLength(0);
  });

  it('M2 (replaced in B4): a 409 whose GET by clientId finds nothing re-keys the row and retries', async () => {
    setIdSource(() => cid(50));
    try {
      await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
      await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(67) });
      server.failNext('conflict', 409);

      expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
      expect(localWeight(cid(1))).toBeUndefined();
      expect(localWeight(cid(50))?.documentId).toBeTruthy();
      expect(server.liveRows('weight-entries').map((r) => r.clientId).sort()).toEqual([cid(2), cid(50)].sort());
    } finally {
      setIdSource(null);
    }
  });
});

// ---------------------------------------------------------------------------
// Property: for any interleaving of enqueue/flush/crash, the server ends with
// exactly the intended rows.

/** An update may change weightKg, set externalId, clear it to null, or any mix. */
type ExtChange = 'keep' | 'set' | 'clear';
type Action =
  /** foreign: another account already owns this clientId on the server (409 → re-key). */
  | { t: 'create'; w: number; ext: boolean; foreign: boolean }
  | { t: 'update'; pick: number; w?: number; ext: ExtChange }
  | { t: 'delete'; pick: number }
  | { t: 'flush' }
  | { t: 'crash' }
  | { t: 'offline' }
  | { t: 'restart' }
  | { t: 'tick'; ms: number }
  | { t: 'raceUpdate'; pick: number; w?: number; ext: ExtChange }
  | { t: 'raceDelete'; pick: number }
  /** The next POST/PUT gets a 400: that op moves to failed. */
  | { t: 'reject' };

const weightArb = fc.integer({ min: 400, max: 1500 }).map((n) => n / 10);
const extArb = fc.constantFrom<ExtChange>('keep', 'set', 'clear');
const updateFields = { pick: fc.nat(), w: fc.option(weightArb, { nil: undefined }), ext: extArb };
const actionArb: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constant('create' as const),
      w: weightArb,
      ext: fc.boolean(),
      foreign: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
    }),
  },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('update' as const), ...updateFields }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('delete' as const), pick: fc.nat() }) },
  { weight: 3, arbitrary: fc.constant({ t: 'flush' as const }) },
  { weight: 3, arbitrary: fc.constant({ t: 'crash' as const }) },
  { weight: 1, arbitrary: fc.constant({ t: 'offline' as const }) },
  { weight: 2, arbitrary: fc.constant({ t: 'restart' as const }) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 400_000 }).map((ms) => ({ t: 'tick' as const, ms })) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('raceUpdate' as const), ...updateFields }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('raceDelete' as const), pick: fc.nat() }) },
  { weight: 2, arbitrary: fc.constant({ t: 'reject' as const }) },
);

const MEASURED_BASE = Date.parse('2026-11-28T07:00:00.000Z');
/** Each created row gets a unique measuredAt: its identity in the model, since a re-key changes the clientId. */
const tagIso = (tag: number) => new Date(MEASURED_BASE + tag).toISOString();

describe('sync property', () => {
  it('for any interleaving of enqueue/flush/crash/400/foreign clientId, the server ends with exactly the intended rows', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(actionArb, { maxLength: 30 }), async (actions) => {
        clockMs = T0;
        resetSyncRuntime();
        const pdb = createDb('memory');
        const srv = createFakeServer();
        // tag → intended live state, null = deleted
        const intended = new Map<number, { w: number; ext: string | null } | null>();
        // tags that ever had a failed op: their final state is only required to converge
        const tainted = new Set<number>();
        let next = 0;
        let extSeq = 0; // externalIds are unique per write (they're live-unique locally)
        const tagOfMeasured = (m: string) => Date.parse(m) - MEASURED_BASE;
        const cidOf = (tag: number) =>
          pdb.select().from(weightEntries).where(eq(weightEntries.measuredAt, tagIso(tag))).get()?.clientId;
        const alive = () => [...intended].filter(([, v]) => v !== null).map(([tag]) => tag);
        const pickAlive = (pick: number) => {
          const tags = alive();
          return tags.length ? tags[pick % tags.length] : null;
        };
        const tryFlush = async () => {
          try {
            await flush(pdb, srv.api);
          } catch (e) {
            if (!(e instanceof CrashError)) throw e;
          }
        };
        const doUpdate = async (tag: number, w: number | undefined, ext: ExtChange) => {
          const cur = intended.get(tag)!;
          const payload: Record<string, unknown> = {};
          if (w !== undefined) payload.weightKg = w;
          if (ext === 'set') payload.externalId = `ext-${extSeq++}`;
          if (ext === 'clear') payload.externalId = null;
          await enqueue(pdb, { entity: 'weight_entries', clientId: cidOf(tag)!, op: 'update', payload });
          intended.set(tag, {
            w: w ?? cur.w,
            ext: ext === 'keep' ? cur.ext : (payload.externalId as string | null),
          });
        };
        const doDelete = async (tag: number) => {
          await enqueue(pdb, { entity: 'weight_entries', clientId: cidOf(tag)!, op: 'delete' });
          intended.set(tag, null);
        };
        const noteFailures = () => {
          for (const o of listFailedOps(pdb)) {
            const row = pdb.select().from(weightEntries).where(eq(weightEntries.clientId, o.clientId)).get();
            if (row) tainted.add(tagOfMeasured(row.measuredAt));
          }
        };

        for (const a of actions) {
          advance(1);
          switch (a.t) {
            case 'create': {
              const tag = next++;
              const id = cid(tag);
              if (a.foreign) srv.seedForeign('weight-entries', { clientId: id, ...weight(70) });
              const ext = a.ext ? `ext-${extSeq++}` : null;
              await enqueue(pdb, {
                entity: 'weight_entries',
                clientId: id,
                op: 'create',
                payload: { ...weight(a.w), measuredAt: tagIso(tag), externalId: ext },
              });
              intended.set(tag, { w: a.w, ext });
              break;
            }
            case 'update': {
              const tag = pickAlive(a.pick);
              if (tag !== null) await doUpdate(tag, a.w, a.ext);
              break;
            }
            case 'delete': {
              const tag = pickAlive(a.pick);
              if (tag !== null) await doDelete(tag);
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
            case 'reject':
              srv.failNextWrite('invalid', 400, [{ path: ['weightKg'], message: 'Rejected' }]);
              await tryFlush();
              break;
            case 'raceUpdate':
            case 'raceDelete': {
              // Enqueue while a flush is mid-request.
              const running = tryFlush();
              const tag = pickAlive(a.pick);
              if (tag !== null) {
                if (a.t === 'raceUpdate') await doUpdate(tag, a.w, a.ext);
                else await doDelete(tag);
              }
              await running;
              break;
            }
          }
          srv.disarmCrash(); // a crash/400 that found no write to hit must not leak into the next action
          noteFailures();
        }

        // Final clean flush: online, every backoff elapsed, until only failed ops (and what waits behind them) remain.
        resetSyncRuntime();
        const flushUntilStable = async () => {
          let before = -1;
          for (let i = 0; i < 8; i++) {
            advance(3_600_000);
            const { remaining } = await flush(pdb, srv.api);
            if (remaining === before) break;
            before = remaining;
          }
        };
        await flushUntilStable();
        noteFailures();
        expect(srv.violations).toEqual([]);
        // Every op left is failed or held behind a failed op on the same row.
        const failedKeys = new Set(listFailedOps(pdb).map((o) => o.clientId));
        for (const o of ops2(pdb)) expect(failedKeys.has(o.clientId)).toBe(true);

        // 1. Nothing else is lost: rows never touched by a failure are exactly as intended.
        const byTag = (rows: Record<string, unknown>[]) =>
          new Map(rows.map((r) => [tagOfMeasured(r.measuredAt as string), { w: r.weightKg, ext: r.externalId ?? null }]));
        const serverLive = byTag(srv.liveRows('weight-entries'));
        for (const tag of intended.keys()) {
          if (tainted.has(tag)) continue;
          expect(serverLive.get(tag)).toEqual(intended.get(tag) ?? undefined);
        }
        const all = srv.rows('weight-entries');
        for (const tag of alive().filter((t) => !tainted.has(t))) {
          const row = pdb.select().from(weightEntries).where(eq(weightEntries.measuredAt, tagIso(tag))).get();
          expect(row?.documentId).toBe(all.find((r) => r.measuredAt === tagIso(tag))?.documentId);
        }

        // 2. Failed ops' effects are excluded: discard every one, sync, and local and server converge.
        for (const o of listFailedOps(pdb)) discardFailedOp(pdb, o.id);
        expect(failedCount(pdb)).toBe(0);
        await flushUntilStable();
        expect(ops2(pdb)).toEqual([]);
        await pull(pdb, srv.api, 'weight_entries');
        const ids = srv.rows('weight-entries').map((r) => r.clientId);
        expect(new Set(ids).size).toBe(ids.length); // no duplicates
        const localLive = byTag(
          pdb
            .select()
            .from(weightEntries)
            .all()
            .filter((r) => !r.deletedAt),
        );
        expect(localLive).toEqual(byTag(srv.liveRows('weight-entries')));
        expect(srv.violations).toEqual([]);
      }),
      {
        numRuns: 300,
        // Hand-picked interleavings that must always be covered, whatever the seed.
        examples: [
          [[{ t: 'create', w: 50, ext: false, foreign: false }, { t: 'raceUpdate', pick: 0, w: 51, ext: 'keep' }]],
          [[{ t: 'create', w: 50, ext: false, foreign: false }, { t: 'raceDelete', pick: 0 }]],
          [[{ t: 'create', w: 50, ext: false, foreign: false }, { t: 'crash' }, { t: 'update', pick: 0, w: 51, ext: 'keep' }]],
          [[{ t: 'create', w: 50, ext: false, foreign: false }, { t: 'crash' }, { t: 'delete', pick: 0 }]],
          [
            [
              { t: 'create', w: 50, ext: false, foreign: false },
              { t: 'flush' },
              { t: 'update', pick: 0, w: 51, ext: 'keep' },
              { t: 'raceUpdate', pick: 0, w: 52, ext: 'keep' },
            ],
          ],
          [
            [
              { t: 'create', w: 50, ext: false, foreign: false },
              { t: 'flush' },
              { t: 'update', pick: 0, w: 51, ext: 'keep' },
              { t: 'raceDelete', pick: 0 },
            ],
          ],
          // I1: clear a nullable field while a PUT of another field is in flight
          [
            [
              { t: 'create', w: 50, ext: true, foreign: false },
              { t: 'flush' },
              { t: 'update', pick: 0, w: 51, ext: 'keep' },
              { t: 'raceUpdate', pick: 0, ext: 'clear' },
            ],
          ],
          // B4: a foreign clientId re-keyed, then edited and deleted
          [
            [
              { t: 'create', w: 50, ext: false, foreign: true },
              { t: 'update', pick: 0, w: 51, ext: 'keep' },
              { t: 'flush' },
              { t: 'delete', pick: 0 },
              { t: 'flush' },
            ],
          ],
          // B4: a rejected create, then a rejected update on another row, an untouched third row
          [
            [
              { t: 'create', w: 50, ext: false, foreign: false },
              { t: 'reject' },
              { t: 'create', w: 60, ext: false, foreign: false },
              { t: 'flush' },
              { t: 'update', pick: 1, w: 61, ext: 'keep' },
              { t: 'reject' },
              { t: 'create', w: 70, ext: true, foreign: false },
            ],
          ],
          // B4: crash (the row landed), then the re-POST is rejected; a held delete waits behind it
          [
            [
              { t: 'create', w: 50, ext: false, foreign: false },
              { t: 'crash' },
              { t: 'restart' },
              { t: 'delete', pick: 0 },
              { t: 'reject' },
            ],
          ],
        ],
      },
    );
  });
});

function ops2(d: Db) {
  return d.select().from(outbox).all();
}

describe('settling a create the server already has (review fixes)', () => {
  const reversed = (o: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(o)
        .reverse()
        .map(([k, v]) => [k, v && typeof v === 'object' && !Array.isArray(v) ? reversed(v as Record<string, unknown>) : v]),
    );
  const hotel = {
    'dumbbells': { maxLb: 50 },
    'bench': { adjustable: false },
    'bike': {},
    'treadmill': { maxInclinePct: 12 },
  };

  it('a pull whose settle leaves an update emits onEnqueued (a weight entry: generic, not just gyms)', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    // Edited while the create is still queued: coalesced into its payload.
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 65 } });
    let seen = 0;
    const off = onEnqueued(() => seen++);
    await pull(db, server.api, 'weight_entries');
    off();
    expect(seen).toBe(1);
    expect(ops().map((o) => [o.op, o.status, o.payload])).toEqual([['update', 'pending', { weightKg: 65 }]]);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.rows('weight-entries')[0]).toMatchObject({ weightKg: 65 });
  });

  it('a failed create whose settle leaves an update is re-armed as a pending update', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(66) });
    server.failNextWrite('invalid', 400, [{ path: ['weightKg'], message: 'Rejected' }]);
    await flush(db, server.api);
    expect(failedCount(db)).toBe(1);
    // The server holds the row after all, with a different value.
    server.seed('weight-entries', { clientId: cid(1), ...weight(64) });
    await pull(db, server.api, 'weight_entries');
    expect(failedCount(db)).toBe(0);
    expect(ops().map((o) => [o.op, o.status, o.failedAt, o.payload])).toEqual([['update', 'pending', null, { weightKg: 66 }]]);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(ops()).toEqual([]);
    warn.mockRestore();
  });

  it('reordered equipment keys from the server are not a change: no {equipment} PUT after a pull settle', async () => {
    // The default, so the first-pull promotion (PM ruling) adds no PUT of its own.
    await enqueue(db, {
      entity: 'gyms',
      clientId: cid(1),
      op: 'create',
      payload: { name: 'Hotel', preset: 'hotel', equipment: hotel, isDefault: true },
    });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    const srv = server.rows('gyms')[0];
    server.edit('gyms', srv.documentId, { equipment: reversed(hotel) });
    await pull(db, server.api, 'gyms');
    expect(ops()).toEqual([]);
    server.clearRequests();
    await flush(db, server.api);
    expect(byMethod('PUT')).toEqual([]);
  });

  it('reordered equipment keys from the server are not a change: no {equipment} PUT after a 409', async () => {
    await enqueue(db, {
      entity: 'gyms',
      clientId: cid(1),
      op: 'create',
      payload: { name: 'Hotel', preset: 'hotel', equipment: hotel, isDefault: false },
    });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    const srv = server.rows('gyms')[0];
    server.edit('gyms', srv.documentId, { equipment: reversed(hotel) });
    server.clearRequests();
    await flush(db, server.api);
    expect(byMethod('PUT')).toEqual([]);
    expect(ops()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Crossed natural-key merges: the lower documentId is kept on every device

describe('natural-key clash: the lower documentId wins on every device', () => {
  const HIGH = 'zzzzzzzzzzzzzzzzzzzzzzzz';
  const dayOff = (localDate: string, note: string | null = null) => ({ localDate, note });
  const live = <T extends { deletedAt: string | null }>(rows: T[]) => rows.filter((r) => !r.deletedAt);

  it('a synced local rival with the lower documentId is kept; the pulled row is stored tombstoned and deleted', async () => {
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28') });
    await flush(db, server.api);
    server.seed('day-offs', { clientId: cid(9), documentId: HIGH, ...dayOff('2026-11-28', 'Other device') });
    await pull(db, server.api, 'day_offs');
    const rows = db.select().from(dayOffs).all();
    expect(live(rows).map((d) => [d.clientId, d.note])).toEqual([[cid(1), 'Other device']]);
    expect(rows.find((d) => d.clientId === cid(9))).toMatchObject({ documentId: HIGH, deletedAt: expect.any(String) });
    // The pulled row's delete, and its note filling the kept row's empty note.
    expect(ops().map((o) => [o.clientId, o.op, o.payload])).toEqual([
      [cid(9), 'delete', { deletedAt: expect.any(String) }],
      [cid(1), 'update', { note: 'Other device' }],
    ]);
    await flush(db, server.api);
    expect(server.liveRows('day-offs').map((d) => [d.clientId, d.note])).toEqual([[cid(1), 'Other device']]);
    // Pulling again changes nothing.
    await pull(db, server.api, 'day_offs');
    expect(ops()).toHaveLength(0);
    expect(live(db.select().from(dayOffs).all()).map((d) => d.clientId)).toEqual([cid(1)]);
  });

  /** Two devices on one account, each with a synced row for the same key, pulling in crossed order. */
  async function crossed<T extends { clientId: string; deletedAt: string | null }>(
    a: { entity: 'day_offs' | 'weight_entries'; type: string; payloadA: Record<string, unknown>; payloadB: Record<string, unknown>; rows: (d: Db) => T[] },
  ) {
    const dbB = createDb('memory');
    await enqueue(db, { entity: a.entity, clientId: cid(1), op: 'create', payload: a.payloadA });
    await flush(db, server.api);
    await enqueue(dbB, { entity: a.entity, clientId: cid(2), op: 'create', payload: a.payloadB });
    await flush(dbB, server.api);
    const [x, y] = [cid(1), cid(2)].map((c) => server.rows(a.type).find((r) => r.clientId === c)!);
    const winner = x.documentId < y.documentId ? cid(1) : cid(2);
    // Crossed: each device pulls the other's row before either flushes its merge.
    await pull(db, server.api, a.entity);
    await pull(dbB, server.api, a.entity);
    for (let i = 0; i < 2; i++) {
      await syncAll(db, server.api);
      await syncAll(dbB, server.api);
    }
    expect(server.liveRows(a.type).map((r) => r.clientId)).toEqual([winner]);
    for (const d of [db, dbB]) {
      expect(live(a.rows(d)).map((r) => r.clientId)).toEqual([winner]);
      expect(d.select().from(outbox).all()).toHaveLength(0);
    }
    return { winner, dbB };
  }

  it('day-offs: crossed pulls end with one live row on both devices and the server, notes merged', async () => {
    const { winner, dbB } = await crossed({
      entity: 'day_offs',
      type: 'day-offs',
      payloadA: dayOff('2026-11-28', 'Rest day'),
      payloadB: dayOff('2026-11-28'),
      rows: (d) => d.select().from(dayOffs).all(),
    });
    // Whichever row won, the one note survives on both devices and the server.
    expect(server.liveRows('day-offs')).toEqual([expect.objectContaining({ clientId: winner, note: 'Rest day' })]);
    for (const d of [db, dbB]) expect(live(d.select().from(dayOffs).all())[0].note).toBe('Rest day');
  });

  it('weight entries (same externalId): crossed pulls end with one live row everywhere', async () => {
    await crossed({
      entity: 'weight_entries',
      type: 'weight-entries',
      payloadA: { ...weight(55), externalId: 'hc-1' },
      payloadB: { ...weight(55), externalId: 'hc-1' },
      rows: (d) => d.select().from(weightEntries).all(),
    });
  });

  it('a never-sent local rival still always loses (nobody else can see it)', async () => {
    server.seed('day-offs', { clientId: cid(9), documentId: HIGH, ...dayOff('2026-11-28') });
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28', 'Mine') });
    await pull(db, server.api, 'day_offs');
    expect(live(db.select().from(dayOffs).all()).map((d) => [d.clientId, d.note])).toEqual([[cid(9), 'Mine']]);
  });
});

// ---------------------------------------------------------------------------
// Server #84: a create for a taken natural key is 409 already_exists → adopt the server row

describe('409 already_exists: the server row is adopted, never a failed op', () => {
  const dayOff = (localDate: string, note: string | null = null) => ({ localDate, note });
  const live = <T extends { deletedAt: string | null }>(rows: T[]) => rows.filter((r) => !r.deletedAt);
  beforeEach(() => {
    server.enforceNaturalKeys = true;
  });

  it('day-offs: our create is refused; the server row is kept locally with our note merged, nothing failed', async () => {
    const srv = server.seed('day-offs', { clientId: cid(9), ...dayOff('2026-11-28') });
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28', 'Mine') });
    await flush(db, server.api);
    expect(failedCount(db)).toBe(0);
    expect(live(db.select().from(dayOffs).all()).map((d) => [d.clientId, d.documentId, d.note])).toEqual([[cid(9), srv.documentId, 'Mine']]);
    // The note went up as one update on the server's row; our row never reached the server.
    expect(ops()).toHaveLength(0);
    expect(server.liveRows('day-offs').map((d) => [d.clientId, d.note])).toEqual([[cid(9), 'Mine']]);
    expect(server.rows('day-offs').some((d) => d.clientId === cid(1))).toBe(false);
  });

  it('weight entries (same externalId): the server reading is kept; one live row, nothing failed', async () => {
    const srv = server.seed('weight-entries', { clientId: cid(9), ...weight(55), externalId: 'hc-1' });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: { ...weight(56), externalId: 'hc-1' } });
    await flush(db, server.api);
    expect(failedCount(db)).toBe(0);
    expect(live(db.select().from(weightEntries).all()).map((w) => [w.clientId, w.documentId, w.weightKg])).toEqual([[cid(9), srv.documentId, 55]]);
    expect(ops()).toHaveLength(0);
    expect(server.liveRows('weight-entries')).toHaveLength(1);
  });

  it('a later edit queued on our row before the 409 is merged too (fill-only note)', async () => {
    server.seed('day-offs', { clientId: cid(9), ...dayOff('2026-11-28') });
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28') });
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'update', payload: { note: 'Added later' } });
    await flush(db, server.api);
    expect(failedCount(db)).toBe(0);
    expect(server.liveRows('day-offs').map((d) => [d.clientId, d.note])).toEqual([[cid(9), 'Added later']]);
  });

  it('if the taken row is gone by the time we look, the op backs off (not failed) and the next POST lands', async () => {
    const srv = server.seed('day-offs', { clientId: cid(9), ...dayOff('2026-11-28') });
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28', 'Mine') });
    const api: Api = async <T,>(path: string, init?: RequestInit) => {
      if (path.includes('filters[documentId]') || path.includes('filters%5BdocumentId%5D')) server.edit('day-offs', srv.documentId, { deletedAt: '2026-11-28T10:00:00.000Z' });
      return server.api<T>(path, init);
    };
    await flush(db, api);
    expect(failedCount(db)).toBe(0);
    expect(ops()).toHaveLength(1);
    advance(10 * 60_000);
    await flush(db, server.api);
    expect(server.liveRows('day-offs').map((d) => d.clientId)).toEqual([cid(1)]);
  });

  it('any other 409 code keeps the clientId path (GET by clientId, then re-key)', async () => {
    server.enforceNaturalKeys = false;
    server.failNextWriteWith(
      new ApiError('conflict', { status: 409, body: { error: { status: 409, details: { code: 'something_else', documentId: 'x' } } } }),
    );
    await enqueue(db, { entity: 'day_offs', clientId: cid(1), op: 'create', payload: dayOff('2026-11-28') });
    await flush(db, server.api);
    // Nothing on the server under that clientId → re-keyed once and sent again.
    expect(failedCount(db)).toBe(0);
    expect(server.liveRows('day-offs')).toHaveLength(1);
    expect(server.liveRows('day-offs')[0].clientId).not.toBe(cid(1));
  });
});
