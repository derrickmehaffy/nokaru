/**
 * "Fix this" in the data layer (docs/contracts/meal-finetune.md §C, server #222):
 *  - the update validator: `correction` on an update only, 1–200 characters or null;
 *  - the outbox never puts a correction in the same PUT as numbers or a label (the server's 400
 *    `correction_with_numbers`), nor folds it into a pending create (the server ignores it there);
 *  - privacy (security condition for the release): the correction text never reaches the console,
 *    through a send, a 400, a 5xx and its retry, going offline, a failed op and its retry.
 */
import { eq } from 'drizzle-orm';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { INPUT_SCHEMAS, validateInput } from '../inputValidators';
import { enqueue, listFailedOps, retryFailedOp } from '../outbox';
import { mealEntries, outbox } from '../schema';
import { flush, pull, resetSyncRuntime } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const cid = (n: number) => `c1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const meal = {
  eatenAt: '2026-11-28T12:30:00.000Z',
  localDate: '2026-11-28',
  slot: 'lunch',
  description: 'Coffee with creamer',
  source: 'ai',
  calories: null,
} as const;
/** A text that must never show up in a log: distinctive, so a substring match is meaningful. */
const SECRET = 'zebra-oatmilk 3 tbsp not 1';

let db: Db;
let server: FakeServer;
let clockMs = Date.parse('2026-11-28T13:00:00.000Z');

beforeEach(() => {
  clockMs = Date.parse('2026-11-28T13:00:00.000Z');
  setClock(() => clockMs);
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});
afterEach(() => setClock(null));

const ops = (id: string) => db.select().from(outbox).where(eq(outbox.clientId, id)).all();
const row = (id: string) => db.select().from(mealEntries).where(eq(mealEntries.clientId, id)).get()!;
const puts = () => server.requests.filter((r) => r.method === 'PUT').map((r) => r.body!.data);

/** Push, then pull meals (the parts of a sync these tests need; no session or network gate). */
async function sync() {
  await flush(db, server.api);
  await pull(db, server.api, 'meal_entries');
}

async function syncedMeal(n = 1) {
  await enqueue(db, { entity: 'meal_entries', clientId: cid(n), op: 'create', payload: { ...meal } });
  await sync();
  return cid(n);
}

describe('the correction validator', () => {
  const run = (payload: Record<string, unknown>, op: 'create' | 'update') => validateInput('meal_entries', payload, op);

  it('takes 1–200 characters or null on an update, never on a create', () => {
    expect(run({ correction: '2 tbsp, not 1' }, 'update')).toBeNull();
    expect(run({ correction: null }, 'update')).toBeNull();
    expect(run({ correction: '' }, 'update')).not.toBeNull();
    expect(run({ correction: 'x'.repeat(201) }, 'update')).not.toBeNull();
    expect(run({ clientId: cid(9), ...meal, correction: 'no' }, 'create')).not.toBeNull();
    expect(INPUT_SCHEMAS.meal_entries.update).toBeDefined();
  });

  it('takes the item amount and fixed fields (#222), both or neither', () => {
    const item = { name: 'Milk', portion: '8 fl oz', calories: 150, proteinG: 8 };
    expect(run({ items: [{ ...item, quantity: 8, unit: 'fl_oz', fixed: 'hand' }] }, 'update')).toBeNull();
    expect(run({ items: [{ ...item, quantity: 8 }] }, 'update')).not.toBeNull();
    expect(run({ items: [{ ...item, unit: 'parsec' as never, quantity: 1 }] }, 'update')).not.toBeNull();
  });
});

describe('a correction is never sent with numbers or a label', () => {
  it('after a pending hand edit: two ops, numbers first, both accepted', async () => {
    const id = await syncedMeal();
    const items = [{ name: 'Coffee', portion: '12 fl oz', calories: 5, proteinG: 0.3, fixed: 'hand' as const }];
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { items } });
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { correction: '2 tbsp creamer' } });
    expect(ops(id).map((o) => Object.keys(o.payload ?? {}))).toEqual([['items'], ['correction']]);
    server.clearRequests();
    await flush(db, server.api);
    expect(puts()).toEqual([{ items }, { correction: '2 tbsp creamer' }]);
    expect(ops(id)).toEqual([]);
    // The hand row was kept by the re-estimate, first.
    expect(server.rows('meal-entries')[0].items).toEqual([
      items[0],
      { name: 'Coffee with creamer', portion: '1 serving', calories: 420, proteinG: 28 },
    ]);
  });

  it('a hand edit after a pending correction is its own op too (it wins: sent last)', async () => {
    const id = await syncedMeal();
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { correction: 'half of it' } });
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { calories: 300, proteinG: 10 } });
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { slot: 'dinner' } });
    // The slot change coalesces with the numbers (no clash), not with the correction.
    expect(ops(id).map((o) => o.payload)).toEqual([{ correction: 'half of it' }, { calories: 300, proteinG: 10, slot: 'dinner' }]);
    await flush(db, server.api);
    expect(server.rows('meal-entries')[0]).toMatchObject({ calories: 300, proteinG: 10, correction: 'half of it' });
  });

  it('a label and a correction never share a PUT', async () => {
    const id = await syncedMeal();
    const label = { servingSize: 'serving', kcalPerServing: 200, proteinPerServing: 10, servingsEaten: 1 };
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { label } });
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { correction: 'more' } });
    expect(ops(id)).toHaveLength(2);
  });

  it('a correction after a pending create stays its own update; the POST never carries it', async () => {
    await enqueue(db, { entity: 'meal_entries', clientId: cid(2), op: 'create', payload: { ...meal } });
    await enqueue(db, { entity: 'meal_entries', clientId: cid(2), op: 'update', payload: { correction: 'large mug' } });
    expect(ops(cid(2)).map((o) => o.op)).toEqual(['create', 'update']);
    await flush(db, server.api);
    const post = server.requests.find((r) => r.method === 'POST')!;
    expect(post.body!.data).not.toHaveProperty('correction');
    expect(puts()).toEqual([{ correction: 'large mug' }]);
    expect(server.correctionsEstimated).toBe(1);
  });

  it('the stored correction comes back on pull; null clears it with no estimate', async () => {
    const id = await syncedMeal();
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { correction: 'with oat milk' } });
    await sync();
    expect(row(id)).toMatchObject({ correction: 'with oat milk', calories: 420 });
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { correction: null } });
    await sync();
    await pull(db, server.api, 'meal_entries');
    expect(row(id).correction).toBeNull();
    expect(server.correctionsEstimated).toBe(1);
  });
});

describe('privacy: the correction text never reaches the console', () => {
  const spies: jest.SpyInstance[] = [];
  beforeEach(() => {
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) spies.push(jest.spyOn(console, m).mockImplementation(() => undefined));
  });
  afterEach(() => {
    while (spies.length) spies.pop()!.mockRestore();
  });
  /** Every console argument, errors with their message, stack, issues and body. */
  const printed = () =>
    spies
      .flatMap((s) => s.mock.calls.flat())
      .map((a: unknown) =>
        a instanceof Error
          ? JSON.stringify({ m: a.message, s: a.stack, ...(a as unknown as Record<string, unknown>) })
          : typeof a === 'string'
            ? a
            : JSON.stringify(a),
      )
      .join('\n');

  it('send, 400 (failed op), retry, 5xx and its retry, offline: never printed', async () => {
    const id = await syncedMeal();

    // A 400 from the server: the op fails for good, then the user retries it.
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { correction: SECRET } });
    server.failNextWrite('invalid', 400, [{ path: ['correction'], message: 'Invalid' }]);
    await sync();
    const [failed] = listFailedOps(db);
    expect(failed).toBeDefined();
    expect(retryFailedOp(db, failed.id)).toBe(true);

    // A 5xx: retried with backoff.
    server.failNextWrite('server', 503);
    await sync();
    clockMs += 10 * 60_000;
    // Offline for one run.
    server.offline = true;
    await flush(db, server.api); // stops on offline; the op waits
    server.offline = false;
    await sync();

    expect(row(id).correction).toBe(SECRET);
    expect(server.rows('meal-entries')[0].correction).toBe(SECRET);
    expect(printed()).not.toContain(SECRET);
    expect(printed()).not.toContain('zebra');
  });

  it('a refused correction (label_exact) and a failed estimate: never printed', async () => {
    const id = await syncedMeal();
    const label = { servingSize: 'serving', kcalPerServing: 200, proteinPerServing: 10, servingsEaten: 1 };
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { label } });
    await sync();
    await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { correction: SECRET } });
    await sync();
    expect(listFailedOps(db)).toHaveLength(1); // 400 label_exact

    const other = await syncedMeal(3);
    server.failNextEstimate();
    await enqueue(db, { entity: 'meal_entries', clientId: other, op: 'update', payload: { correction: SECRET } });
    await sync();
    await pull(db, server.api, 'meal_entries');
    expect(row(other)).toMatchObject({ estimateStatus: 'failed', estimateError: 'model', calories: 480 });
    expect(printed()).not.toContain('zebra');
  });

  it('an invalid correction refused at enqueue does not echo it either', async () => {
    const id = await syncedMeal();
    const long = `${SECRET} ${'y'.repeat(200)}`;
    let caught: unknown;
    try {
      await enqueue(db, { entity: 'meal_entries', clientId: id, op: 'update', payload: { correction: long } });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(JSON.stringify({ m: (caught as Error).message, ...(caught as object) })).not.toContain('zebra');
    expect(printed()).not.toContain('zebra');
  });
});
