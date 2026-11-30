/**
 * Day off writes (phase 3, PR 1): mark and unmark through the outbox, by date.
 */
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { dayOffs, outbox } from '@/data/schema';
import { dayOffOn, dayOffsBetween } from '@/data/queries';
import { flush, pull, resetSyncRuntime } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { useSession } from '@/state/session';
import { markDayOff, unmarkDayOff } from '../data';

const DATE = '2026-11-28';
let db: Db;
let server: FakeServer;
let clockMs: number;

const ops = () => db.select().from(outbox).all();
const rows = () => db.select().from(dayOffs).all();
const liveRows = () => rows().filter((r) => r.deletedAt == null);

beforeEach(() => {
  clockMs = Date.parse('2026-11-28T18:00:00Z');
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

describe('markDayOff', () => {
  it('writes one day_offs row and one create op with the date and a null note', async () => {
    const clientId = await markDayOff(db, DATE);
    expect(liveRows()).toEqual([expect.objectContaining({ clientId, localDate: DATE, note: null, deletedAt: null })]);
    expect(ops().map((o) => [o.entity, o.clientId, o.op, o.payload])).toEqual([
      ['day_offs', clientId, 'create', { localDate: DATE, note: null, clientId }],
    ]);
    expect(dayOffOn(db, DATE)).toEqual({ clientId, localDate: DATE });
  });

  it('is a no-op on a day that is already off (no second row, no second op)', async () => {
    const first = await markDayOff(db, DATE);
    expect(await markDayOff(db, DATE)).toBe(first);
    expect(rows()).toHaveLength(1);
    expect(ops()).toHaveLength(1);
  });

  it('sends a create the server stores', async () => {
    await markDayOff(db, DATE);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.liveRows('day-offs')).toEqual([expect.objectContaining({ localDate: DATE, note: null })]);
  });
});

describe('unmarkDayOff', () => {
  it('cancels a create that was never sent: the row is a tombstone and nothing is left to send', async () => {
    await markDayOff(db, DATE);
    expect(await unmarkDayOff(db, DATE)).toBe(true);
    expect(liveRows()).toEqual([]);
    expect(rows()).toEqual([expect.objectContaining({ localDate: DATE, deletedAt: expect.any(String) })]);
    expect(ops()).toEqual([]);
    expect(dayOffOn(db, DATE)).toBeUndefined();
  });

  it('tombstones a synced day off with a delete op the server applies', async () => {
    const clientId = await markDayOff(db, DATE);
    await flush(db, server.api);
    expect(await unmarkDayOff(db, DATE)).toBe(true);
    expect(ops().map((o) => [o.clientId, o.op, Object.keys(o.payload ?? {})])).toEqual([[clientId, 'delete', ['deletedAt']]]);
    expect(await flush(db, server.api)).toEqual({ sent: 1, remaining: 0 });
    expect(server.liveRows('day-offs')).toEqual([]);
  });

  it('is a no-op on a day that is not off', async () => {
    expect(await unmarkDayOff(db, DATE)).toBe(false);
    expect(rows()).toEqual([]);
    expect(ops()).toEqual([]);
  });

  it('unmarks by date, whatever row the date holds after a sync clash swapped it', async () => {
    // The server already has a day off on DATE; ours was never sent, so sync keeps the server's.
    const srv = server.seed('day-offs', { clientId: 'c0000000-0000-4000-8000-000000000009', localDate: DATE, note: null });
    const ours = await markDayOff(db, DATE);
    await pull(db, server.api, 'day_offs');
    expect(liveRows()).toEqual([expect.objectContaining({ clientId: srv.clientId, localDate: DATE })]);
    expect(liveRows()[0].clientId).not.toBe(ours);

    expect(await unmarkDayOff(db, DATE)).toBe(true);
    expect(liveRows()).toEqual([]);
    await flush(db, server.api);
    expect(server.liveRows('day-offs')).toEqual([]);
  });
});

describe('re-mark and undo', () => {
  it('re-marking after an unmark makes a new live row beside the tombstone', async () => {
    const first = await markDayOff(db, DATE);
    await flush(db, server.api);
    await unmarkDayOff(db, DATE);
    await flush(db, server.api);
    const second = await markDayOff(db, DATE);

    expect(second).not.toBe(first);
    expect(liveRows()).toEqual([expect.objectContaining({ clientId: second, localDate: DATE })]);
    expect(rows()).toHaveLength(2);
    await flush(db, server.api);
    expect(server.liveRows('day-offs')).toEqual([expect.objectContaining({ clientId: second, localDate: DATE })]);
  });

  it('mark → undo → undo again leaves one live day off, and the server agrees', async () => {
    await markDayOff(db, DATE);
    await unmarkDayOff(db, DATE); // Undo
    await markDayOff(db, DATE); // undo the undo
    expect(liveRows()).toHaveLength(1);
    await flush(db, server.api);
    expect(server.liveRows('day-offs')).toHaveLength(1);
  });

  it('a pulled clash after a re-mark still leaves exactly one live row for the date', async () => {
    await markDayOff(db, DATE);
    await unmarkDayOff(db, DATE);
    await markDayOff(db, DATE);
    server.seed('day-offs', { clientId: 'c0000000-0000-4000-8000-000000000008', localDate: DATE, note: null });
    await pull(db, server.api, 'day_offs');
    expect(liveRows()).toHaveLength(1);
    await flush(db, server.api);
    expect(server.liveRows('day-offs')).toHaveLength(1);
  });
});

describe('dayOffsBetween', () => {
  it('lists live days off in the range, oldest first, without tombstones or outside dates', async () => {
    for (const d of ['2026-11-20', '2026-11-24', '2026-11-22', '2026-11-30']) await markDayOff(db, d);
    await unmarkDayOff(db, '2026-11-24');
    expect(dayOffsBetween(db, '2026-11-21', '2026-11-29')).toEqual(['2026-11-22']);
    expect(dayOffsBetween(db, '2026-11-20', '2026-11-30')).toEqual(['2026-11-20', '2026-11-22', '2026-11-30']);
  });
});
