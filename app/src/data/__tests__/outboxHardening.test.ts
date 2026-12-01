/**
 * Task B4: outbox hardening.
 *  1. account-switch race (sync epoch + stop/await before sign-out, discard, wipe)
 *  2. visible failed state
 *  3. global clientId collision → re-key once
 *  4. zod input validators registered by default
 */
import { eq } from 'drizzle-orm';

import { ApiError } from '../../api/client';
import { createAccountGuard } from '../../auth/accountGuard';
import { clearLocalSession, discardOtherAccountData, setAccountGuard, useAuth } from '../../auth/state';
import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { isUuidV4, newClientId, setIdSource } from '../ids';
import { INPUT_SCHEMAS, MAX_ITEMS, validateInput } from '../inputValidators';
import {
  discardFailedOp,
  enqueue,
  failedCount,
  failedCountQuery,
  listFailedOps,
  onEnqueued,
  retryFailedOp,
} from '../outbox';
import { mealEntries, outbox, syncState, weightEntries } from '../schema';
import {
  type Api,
  flush,
  pull,
  resetSyncRuntime,
  setLoopLimitsForTests,
  stopSync,
  syncAll,
  SyncLoopGuardError,
  withSyncStopped,
} from '../sync';
import { createFakeServer, CrashError, type FakeServer } from './fakeServer';

jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000004242'),
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const T0 = Date.parse('2026-11-28T12:00:00.000Z');
let clockMs = T0;
const cid = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const weight = (weightKg: number) => ({
  measuredAt: '2026-11-28T07:00:00.000Z',
  localDate: '2026-11-28',
  weightKg,
  source: 'manual',
});
const meal = {
  eatenAt: '2026-11-28T12:30:00.000Z',
  localDate: '2026-11-28',
  slot: 'lunch',
  description: 'Chicken rice bowl',
  source: 'manual',
  calories: 480,
  proteinG: 32,
};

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
  setIdSource(null);
  setAccountGuard(null);
  setLoopLimitsForTests(null);
  expect(server.violations).toEqual([]);
});

const ops = () => db.select().from(outbox).all();
const localWeight = (clientId: string) =>
  db.select().from(weightEntries).where(eq(weightEntries.clientId, clientId)).get();
const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Holds the first request that matches until release(). The server handles it only
 * after release (the response "arrives" then). It ignores the abort signal unless
 * `honourAbort`, so the epoch checkpoints are what's under test.
 */
function holding(match: (method: string, path: string) => boolean, { honourAbort = false } = {}) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let reached!: () => void;
  const hit = new Promise<void>((r) => (reached = r));
  let held = false;
  const api: Api = async <T,>(path: string, init: RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    if (!held && match(method, path)) {
      held = true;
      reached();
      await new Promise<void>((resolve, reject) => {
        void gate.then(resolve);
        if (honourAbort) {
          init.signal?.addEventListener('abort', () => reject(new ApiError('offline')), { once: true });
        }
      });
    }
    return server.api<T>(path, init);
  };
  return { api, release, hit };
}

describe('B4.1 account-switch race', () => {
  it('sign-out mid-flush: no further requests and no ack writes', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });
    const h = holding((m) => m === 'POST');

    const running = flush(db, h.api);
    await h.hit;
    const signingOut = clearLocalSession();
    h.release(); // A's POST response arrives after sign-out started
    await signingOut;
    const res = await running;

    expect(res.stoppedBy).toBe('aborted');
    expect(server.requests).toHaveLength(1); // cid(2) was never sent
    expect(localWeight(cid(1))?.documentId).toBeNull(); // no ack written
    expect(ops().map((o) => o.clientId)).toEqual([cid(1), cid(2)]); // ops kept for A's next sign-in
    expect(useSession.getState().role).toBeNull();
  });

  it('after a sign-out abort, signing in as A again resolves the landed POST with one row', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    const h = holding((m) => m === 'POST');
    const running = flush(db, h.api);
    await h.hit;
    const stopping = stopSync();
    h.release();
    await stopping;
    expect((await running).stoppedBy).toBe('aborted');

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.rows('weight-entries')).toHaveLength(1);
    expect(localWeight(cid(1))?.documentId).toBe(server.rows('weight-entries')[0].documentId);
  });

  it('discard while a flush is awaiting a response: the response is not written and the tables stay empty', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    const h = holding((m) => m === 'POST');
    setAccountGuard(createAccountGuard(db));
    useAuth.setState({ status: 'accountSwitch', accountSwitch: { pending: 1, userId: 'user-b' } });

    const running = flush(db, h.api);
    await h.hit;
    const discarding = discardOtherAccountData();
    h.release();
    await discarding;
    await running;
    for (let i = 0; i < 5; i++) await tick();

    expect(db.select().from(weightEntries).all()).toEqual([]);
    expect(ops()).toEqual([]);
    expect(db.select().from(syncState).all()).toEqual([]);
  });

  it('a pull page that arrives after stopSync is not applied and the cursor does not move', async () => {
    server.seed('weight-entries', { clientId: cid(1), ...weight(100) });
    const h = holding((m, p) => m === 'GET' && p.startsWith('/api/weight-entries'));
    const pulling = pull(db, h.api, 'weight_entries');
    await h.hit;
    const stopping = stopSync();
    h.release();
    await stopping;
    await pulling;

    expect(db.select().from(weightEntries).all()).toEqual([]);
    expect(db.select().from(syncState).all()).toEqual([]);
  });

  it('a gate that closes mid-flush (role lost) stops before the next op', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });
    const h = holding((m) => m === 'POST');
    const running = flush(db, h.api);
    await h.hit;
    useSession.setState({ role: null });
    h.release();

    expect((await running).stoppedBy).toBe('not_member');
    expect(server.requests).toHaveLength(1);
    expect(localWeight(cid(1))?.documentId).toBeNull();
  });

  it('stopSync aborts the in-flight request through its signal and settles without a response', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    const h = holding((m) => m === 'POST', { honourAbort: true });
    const running = syncAll(db, h.api);
    await h.hit;
    await stopSync(); // resolves although the response never comes
    expect((await running).stoppedBy).toBe('aborted');
    expect(ops()[0]).toMatchObject({ attempts: 0, status: 'pending' });
    h.release();
  });

  it('passes started while withSyncStopped runs abort at once; afterwards sync runs normally', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await withSyncStopped(async () => {
      expect((await flush(db, server.api)).stoppedBy).toBe('aborted');
      await pull(db, server.api, 'weight_entries');
      expect((await syncAll(db, server.api)).stoppedBy).toBe('aborted');
    });
    expect(server.requests).toHaveLength(0);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
  });
});

describe('B4.2 failed state', () => {
  const issues = [{ path: ['weightKg'], message: 'Too large' }];

  it('ops queued behind a failed create on the same clientId are held, not sent', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.crashNextWrite(); // the POST lands, the ack is lost: sentAt set
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });
    server.failNext('invalid', 400, issues);
    server.clearRequests();

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 2 });
    expect(ops().map((o) => [o.clientId, o.op, o.status])).toEqual([
      [cid(1), 'create', 'failed'],
      [cid(1), 'delete', 'pending'],
    ]);
    expect(server.requests.filter((r) => r.method === 'PUT')).toHaveLength(0);

    // retry: the create resolves (409 → our row) and the held delete follows
    const [failed] = listFailedOps(db);
    const triggers: number[] = [];
    const off = onEnqueued(() => triggers.push(1));
    expect(retryFailedOp(db, failed.id)).toBe(true);
    off();
    expect(triggers).toHaveLength(1);
    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    expect(server.liveRows('weight-entries').map((r) => r.clientId)).toEqual([cid(2)]);
  });

  it('listFailedOps, failedCount and the live-query builder agree', async () => {
    expect(failedCount(db)).toBe(0);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(101) });
    server.failNextWrite('invalid', 400, issues);
    await flush(db, server.api);

    expect(failedCount(db)).toBe(1);
    expect(failedCountQuery(db).all()).toEqual([{ n: 1 }]);
    expect(listFailedOps(db).map((o) => [o.clientId, o.issues])).toEqual([[cid(1), issues]]);
    expect(retryFailedOp(db, 9_999)).toBe(false);
    expect(discardFailedOp(db, 9_999)).toBe(false);
  });

  it('discarding a failed create removes the local row and its ops', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.failNextWrite('invalid', 400, issues);
    await flush(db, server.api);
    expect(discardFailedOp(db, listFailedOps(db)[0].id)).toBe(true);

    expect(localWeight(cid(1))).toBeUndefined();
    expect(ops()).toEqual([]);
    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 0 });
    expect(server.rows('weight-entries')).toEqual([]);
  });

  it('discarding a failed create whose row the server has tombstones it and deletes it on the server', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.crashNextWrite();
    await expect(flush(db, server.api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();
    // The create landed, then the row was deleted on another device: a pull brings the
    // tombstone, which records the documentId but doesn't settle the create (a pulled
    // tombstone never does, sync.ts settleCreate).
    const doc = server.rows('weight-entries')[0].documentId;
    server.edit('weight-entries', doc, { deletedAt: '2026-11-29T11:00:00.000Z' });
    await pull(db, server.api, 'weight_entries');
    expect(localWeight(cid(1))?.documentId).toBe(doc);
    server.failNextWrite('invalid', 400, issues);
    await flush(db, server.api);
    expect(failedCount(db)).toBe(1);

    expect(discardFailedOp(db, listFailedOps(db)[0].id)).toBe(true);
    expect(localWeight(cid(1))?.deletedAt).toBe(new Date(T0).toISOString());
    expect(ops().map((o) => [o.op, o.status])).toEqual([['delete', 'pending']]);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.liveRows('weight-entries')).toEqual([]);
  });

  it("discarding a failed update drops it and the next pull restores the server's row", async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await syncAll(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 90 } });
    server.failNextWrite('invalid', 400, issues);
    await flush(db, server.api);
    expect(localWeight(cid(1))?.weightKg).toBe(90);

    expect(discardFailedOp(db, listFailedOps(db)[0].id)).toBe(true);
    expect(ops()).toEqual([]);
    await pull(db, server.api, 'weight_entries');
    expect(localWeight(cid(1))?.weightKg).toBe(100);
  });

  it('a new local edit coalescing into a failed op re-arms it', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 90 } });
    server.failNextWrite('invalid', 400, issues);
    await flush(db, server.api);
    expect(failedCount(db)).toBe(1);

    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { localDate: '2026-11-27' } });
    expect(ops()[0]).toMatchObject({ status: 'pending', failedAt: null, issues: null, payload: { weightKg: 90, localDate: '2026-11-27' } });
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.liveRows('weight-entries')[0]).toMatchObject({ weightKg: 90, localDate: '2026-11-27' });
  });

  it('a delete onto a failed create cancels both (the server never stored it)', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.failNextWrite('invalid', 400, issues);
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'delete' });
    expect(ops()).toEqual([]);
    expect(localWeight(cid(1))?.deletedAt).not.toBeNull();
  });

  it('a 404 on PUT (row gone or not ours) fails that op and the flush carries on', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(90) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'create', payload: weight(91) });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 92 } });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(2), op: 'update', payload: { weightKg: 93 } });
    server.failNextWrite('server', 404);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 1 });
    expect(listFailedOps(db)).toEqual([expect.objectContaining({ clientId: cid(1), op: 'update', status: 'failed' })]);
    expect(server.liveRows('weight-entries').find((r) => r.clientId === cid(2))?.weightKg).toBe(93);
  });

  it('an unexpected 409 on PUT fails the op instead of retrying it forever', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await flush(db, server.api);
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 90 } });
    server.failNextWrite('conflict', 409);
    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1 });
    expect(ops()[0]).toMatchObject({ status: 'failed' });
  });

  it('an invalid error without a status (no request made) stops the flush and keeps the op pending', async () => {
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    server.failNext('invalid');
    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1, stoppedBy: 'invalid' });
    expect(ops()[0]).toMatchObject({ status: 'pending', attempts: 0, nextAttemptAt: null });
  });
});

describe('B4.3 global clientId collision', () => {
  it('create → 409 → no row of ours: the row and all its ops are re-keyed and the create retried', async () => {
    setIdSource(() => cid(77));
    const foreign = server.seedForeign('weight-entries', { clientId: cid(1), ...weight(70) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    // a later op on the same row (as if appended behind a sent create)
    db.insert(outbox)
      .values({ entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 99 }, createdAt: new Date(T0).toISOString() })
      .run();

    expect(await flush(db, server.api)).toEqual({ sent: 2, remaining: 0 });
    expect(server.requests.map((r) => r.method)).toEqual(['POST', 'GET', 'POST', 'PUT']);
    expect(server.requests[2].body?.data.clientId).toBe(cid(77));
    expect(localWeight(cid(1))).toBeUndefined();
    expect(localWeight(cid(77))).toMatchObject({ weightKg: 99 });
    expect(localWeight(cid(77))?.documentId).toBe(server.rows('weight-entries')[0].documentId);
    expect(server.liveRows('weight-entries')).toEqual([expect.objectContaining({ clientId: cid(77), weightKg: 99 })]);
    expect(server.allRows('weight-entries').find((r) => r.documentId === foreign.documentId)).toMatchObject({
      clientId: cid(1),
      weightKg: 70,
      owner: 'user-2',
    });
  });

  it('a second collision after the re-key moves the op to failed', async () => {
    setIdSource(() => cid(77));
    server.seedForeign('weight-entries', { clientId: cid(1), ...weight(70) });
    server.seedForeign('weight-entries', { clientId: cid(77), ...weight(71) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });

    expect(await flush(db, server.api)).toEqual({ sent: 0, remaining: 1 });
    expect(server.requests.map((r) => r.method)).toEqual(['POST', 'GET', 'POST', 'GET']);
    expect(ops()[0]).toMatchObject({ clientId: cid(77), status: 'failed', rekeys: 1 });
    expect(JSON.parse(ops()[0].lastError ?? '{}')).toMatchObject({ kind: 'conflict', status: 409 });
    expect(localWeight(cid(77))?.weightKg).toBe(100);
    expect(server.rows('weight-entries')).toEqual([]);
  });

  it('a re-keyed create whose ack is lost resolves by 409 → GET on the new clientId', async () => {
    setIdSource(() => cid(77));
    server.seedForeign('weight-entries', { clientId: cid(1), ...weight(70) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    const api: Api = async <T,>(path: string, init: RequestInit = {}) => {
      // crash right after the re-keyed POST lands
      if (init.method === 'POST' && String(init.body).includes(cid(77))) server.crashNextWrite();
      return server.api<T>(path, init);
    };
    await expect(flush(db, api)).rejects.toBeInstanceOf(CrashError);
    resetSyncRuntime();

    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.rows('weight-entries').map((r) => r.clientId)).toEqual([cid(77)]);
  });

  it('retryFailedOp resets the re-key count, so a create that failed on a second collision can re-key again', async () => {
    let n = 77;
    setIdSource(() => cid(n++));
    server.seedForeign('weight-entries', { clientId: cid(1), ...weight(70) });
    server.seedForeign('weight-entries', { clientId: cid(77), ...weight(70) });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(100) });
    await flush(db, server.api);
    const [failed] = listFailedOps(db);
    expect(failed).toMatchObject({ clientId: cid(77), rekeys: 1 });

    expect(retryFailedOp(db, failed.id)).toBe(true);
    expect(ops()[0]).toMatchObject({ status: 'pending', rekeys: 0 });
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.rows('weight-entries').map((r) => r.clientId)).toEqual([cid(78)]);
    expect(localWeight(cid(78))?.documentId).toBe(server.rows('weight-entries')[0].documentId);
  });

  it('newClientId makes uuid v4s', () => {
    const a = newClientId();
    expect(isUuidV4(a)).toBe(true);
    expect(newClientId()).not.toBe(a);
  });

  it('newClientId falls back to expo-crypto when the runtime has no crypto.randomUUID', () => {
    const c = globalThis.crypto as { randomUUID?: unknown };
    const own = Object.getOwnPropertyDescriptor(c, 'randomUUID');
    // Shadow the (prototype) method with an own undefined property.
    Object.defineProperty(c, 'randomUUID', { value: undefined, configurable: true, writable: true });
    const expoCrypto = jest.requireMock<{ randomUUID: jest.Mock }>('expo-crypto');
    try {
      expect(newClientId()).toBe(cid(4242));
      expect(expoCrypto.randomUUID).toHaveBeenCalled();
    } finally {
      if (own) Object.defineProperty(c, 'randomUUID', own);
      else delete c.randomUUID;
    }
  });
});

describe('B4.4 input validators', () => {
  const run = (entity: keyof typeof INPUT_SCHEMAS, payload: Record<string, unknown>, op: 'create' | 'update' = 'create') =>
    validateInput(entity, payload, op);

  it('accept fictional samples for every entity, create and update', () => {
    expect(run('meal_entries', { clientId: cid(1), ...meal })).toBeNull();
    expect(run('meal_entries', { clientId: cid(1), ...meal, calories: null, proteinG: null })).toBeNull();
    expect(run('meal_entries', { description: 'x', label: null }, 'update')).toBeNull();
    // notes is server-owned (contract: ignored on writes): refused locally so an edit is never lost.
    expect(run('meal_entries', { notes: 'x' }, 'update')).not.toBeNull();
    expect(run('weight_entries', { clientId: cid(1), ...weight(90.9), externalId: null })).toBeNull();
    expect(run('weight_entries', { weightKg: 91 }, 'update')).toBeNull();
    const items = [{ name: 'Rice', portion: '1 cup', calories: 200, proteinG: 4 }];
    expect(run('saved_meals', { clientId: cid(1), name: 'Bowl', description: '', items, calories: 200, proteinG: 4 })).toBeNull();
    expect(run('day_offs', { clientId: cid(1), localDate: '2026-11-28', note: null })).toBeNull();
    expect(run('day_offs', { note: 'Rest' }, 'update')).toBeNull();
  });

  it('reject what the server rejects', () => {
    expect(run('weight_entries', { clientId: cid(1), ...weight(0) })).not.toBeNull();
    expect(run('meal_entries', { clientId: cid(1), ...meal, description: '  ' })).not.toBeNull();
    expect(run('meal_entries', { clientId: 'not-a-uuid', ...meal })).not.toBeNull();
    expect(run('weight_entries', { ...weight(90), localDate: '2026-02-30' }, 'update')).not.toBeNull();
    expect(run('meal_entries', { clientId: cid(1), ...meal, source: 'telepathy' })).not.toBeNull(); // 'photo'/'label' became valid sources in server #12 (phase 1b)
    expect(run('day_offs', { note: 'x'.repeat(501) }, 'update')).not.toBeNull();
    expect(run('day_offs', { note: 'x'.repeat(500) }, 'update')).toBeNull();
  });

  it('reject unknown keys, server-owned fields and clientId in updates', () => {
    expect(run('weight_entries', { clientId: cid(1), ...weight(90), wieghtKg: 1 })).not.toBeNull();
    expect(run('meal_entries', { estimateStatus: 'done' }, 'update')).not.toBeNull();
    expect(run('weight_entries', { clientId: cid(2) }, 'update')).not.toBeNull();
  });

  it(`cap meal items at MAX_ITEMS (${MAX_ITEMS})`, () => {
    const item = { name: 'Rice', portion: '1 cup', calories: 200, proteinG: 4 };
    const items = (n: number) => Array.from({ length: n }, () => item);
    expect(run('meal_entries', { clientId: cid(1), ...meal, items: items(MAX_ITEMS) })).toBeNull();
    expect(run('meal_entries', { clientId: cid(1), ...meal, items: items(MAX_ITEMS + 1) })).not.toBeNull();
    expect(run('saved_meals', { items: items(MAX_ITEMS + 1) }, 'update')).not.toBeNull();
  });

  it('the meal label is shape-checked locally, stored and sent; estimateExact is refused (server-owned)', async () => {
    const label = { servingSize: '1 bar', kcalPerServing: 200, proteinPerServing: 20, servingsEaten: 1 };
    expect(run('meal_entries', { label: { calories: 1 } }, 'update')).not.toBeNull();
    expect(run('meal_entries', { estimateExact: true }, 'update')).not.toBeNull();
    await enqueue(db, { entity: 'meal_entries', clientId: cid(1), op: 'create', payload: { ...meal, label } });
    await flush(db, server.api);
    expect(db.select().from(mealEntries).where(eq(mealEntries.clientId, cid(1))).get()?.label).toEqual(label);
    expect(server.requests[0].body?.data).toHaveProperty('label', label);
  });

  it('are registered by default: enqueue throws on an invalid payload and writes nothing', async () => {
    const err = await enqueue(db, {
      entity: 'weight_entries',
      clientId: cid(1),
      op: 'create',
      payload: weight(0),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe('invalid');
    expect((err as ApiError).issues).toEqual([expect.objectContaining({ path: ['weightKg'] })]);
    expect(ops()).toEqual([]);
    expect(localWeight(cid(1))).toBeUndefined();

    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(90) });
    await expect(
      enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'update', payload: { weightKg: 500 } }),
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(localWeight(cid(1))?.weightKg).toBe(90);
    expect(ops()).toHaveLength(1);
  });
});

describe('B4 iteration guards', () => {
  it("a flush that hits the op limit stops gracefully with stoppedBy 'limit'", async () => {
    setLoopLimitsForTests({ flush: 2 });
    for (let i = 1; i <= 3; i++) {
      await enqueue(db, { entity: 'weight_entries', clientId: cid(i), op: 'create', payload: weight(90) });
    }
    await expect(flush(db, server.api)).resolves.toEqual({ sent: 2, remaining: 1, stoppedBy: 'limit' });
    // What ran is committed; the rest is left for the next run.
    expect(server.liveRows('weight-entries')).toHaveLength(2);
    expect(ops()).toHaveLength(1);
    setLoopLimitsForTests(null);
    await expect(flush(db, server.api)).resolves.toEqual({ sent: 1, remaining: 0 });
  });

  it('syncAll at the op limit still pulls, and re-arms one more run that drains the rest', async () => {
    setLoopLimitsForTests({ flush: 2 });
    server.seed('meal-entries', { clientId: cid(50), ...meal });
    for (let i = 1; i <= 3; i++) {
      await enqueue(db, { entity: 'weight_entries', clientId: cid(i), op: 'create', payload: weight(90) });
    }
    await expect(syncAll(db, server.api)).resolves.toMatchObject({ sent: 2, remaining: 1, stoppedBy: 'limit' });
    // The pull phase ran.
    expect(db.select().from(mealEntries).where(eq(mealEntries.clientId, cid(50))).get()).toBeDefined();
    // The re-armed run (setTimeout 0) sends the last op.
    for (let i = 0; i < 50 && ops().length > 0; i++) await tick();
    for (let i = 0; i < 5; i++) await tick();
    expect(ops()).toEqual([]);
    expect(server.liveRows('weight-entries')).toHaveLength(3);
  });

  it('syncAll does not re-arm when a limited run made no progress', async () => {
    setLoopLimitsForTests({ flush: 0 });
    await enqueue(db, { entity: 'weight_entries', clientId: cid(1), op: 'create', payload: weight(90) });
    await expect(syncAll(db, server.api)).resolves.toMatchObject({ sent: 0, remaining: 1, stoppedBy: 'limit' });
    server.clearRequests();
    for (let i = 0; i < 10; i++) await tick();
    expect(server.requests).toEqual([]);
    expect(ops()).toHaveLength(1);
  });

  it('exactly the guard number of ops completes without tripping it', async () => {
    setLoopLimitsForTests({ flush: 2 });
    for (let i = 1; i <= 2; i++) {
      await enqueue(db, { entity: 'weight_entries', clientId: cid(i), op: 'create', payload: weight(90) });
    }
    await expect(flush(db, server.api)).resolves.toMatchObject({ sent: 2, remaining: 0 });
  });

  it('a pull whose pages never end throws after the page guard', async () => {
    setLoopLimitsForTests({ pull: 3 });
    let calls = 0;
    // Always a full page of the same row: a server bug that would page forever.
    const row = { ...weight(90), clientId: cid(1), documentId: 'doc-1', updatedAt: '2026-11-28T08:00:00.000Z', deletedAt: null };
    const endless: Api = async <T,>() => {
      calls++;
      return { data: Array.from({ length: 200 }, () => row) } as T;
    };
    await expect(pull(db, endless, 'weight_entries')).rejects.toBeInstanceOf(SyncLoopGuardError);
    expect(calls).toBe(3);
  });
});
