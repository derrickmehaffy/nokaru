/**
 * The gym data API (task C3): create, edit, default, delete with promotion. Every write
 * is the local row plus its outbox op in one transaction; the default is kept at one
 * locally, and effectiveDefault() settles a sync race.
 */
import { eq, sql } from 'drizzle-orm';
import { MAX_GYMS, PRESETS } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { enqueue, listOps } from '@/data/outbox';
import { outbox, syncState } from '@/data/schema';
import { workoutSessions } from '@/features/gym/schema';
import {
  createGym,
  deleteGym,
  effectiveDefault,
  findGym,
  GymLimitError,
  gymRefLabel,
  lastUsedAt,
  listGyms,
  setDefaultGym,
  updateGym,
} from '../data';
import { gyms, type GymRow } from '../schema';

const UUID = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T0 = Date.parse('2026-11-29T12:00:00.000Z');

let db: Db;
let clockMs: number;
let ids: number;

beforeEach(() => {
  clockMs = T0;
  setClock(() => clockMs);
  ids = 0;
  setIdSource(() => UUID(++ids));
  db = createDb('memory');
  // Most tests run after the first gyms pull; the auto-default tests below clear it.
  markPulled();
});

afterEach(() => {
  setClock(null);
  setIdSource(null);
});

const tick = (ms = 1000) => (clockMs += ms);
function markPulled() {
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T12:00:00.000Z' }).run();
}
const row = (clientId: string) => db.select().from(gyms).where(eq(gyms.clientId, clientId)).get()!;
const opsFor = (clientId: string) => listOps(db).filter((o) => o.clientId === clientId);
const gym = (name: string, over: Partial<Parameters<typeof createGym>[1]> = {}) => {
  tick();
  return createGym(db, { name, preset: 'big-box', ...over });
};
/** Marks a gym as synced (as an acked create would): documentId set, outbox empty for it. */
const synced = (g: GymRow, documentId: string) => {
  db.update(gyms).set({ documentId }).where(eq(gyms.clientId, g.clientId)).run();
  db.delete(outbox).where(eq(outbox.clientId, g.clientId)).run();
};
let sessionN = 0;
const trainAt = (gymId: string, startedAt: string) =>
  db
    .insert(workoutSessions)
    .values({
      clientId: `f0000000-0000-4000-8000-${String(++sessionN).padStart(12, '0')}`,
      updatedAt: startedAt,
      localDate: startedAt.slice(0, 10),
      startedAt,
      sequenceNo: sessionN,
      planWeek: 1,
      sets: [],
      cardio: [],
      gymId,
    })
    .run();

describe('gym data API', () => {
  it('the first gym is the default; the second is not unless asked', () => {
    const a = gym('Northside Fitness');
    const b = gym('Hotel gym', { preset: 'hotel' });
    expect(a.isDefault).toBe(true);
    expect(b.isDefault).toBe(false);
    const c = gym('Garage', { preset: 'home-dumbbells', isDefault: true });
    expect(c.isDefault).toBe(true);
    expect(row(a.clientId).isDefault).toBe(false);
    expect(effectiveDefault(listGyms(db))?.clientId).toBe(c.clientId);
  });

  it('before the first gyms pull the first local gym is not made the default on its own', () => {
    // The server may already hold a default this device hasn't pulled yet: an automatic
    // isDefault: true would take it over. An explicit choice still counts.
    db.delete(syncState).run();
    const a = gym('Northside Fitness');
    expect(a.isDefault).toBe(false);
    expect(opsFor(a.clientId)[0].payload).toMatchObject({ isDefault: false });
    const b = gym('Garage', { isDefault: true });
    expect(b.isDefault).toBe(true);
    expect(opsFor(b.clientId)[0].payload).toMatchObject({ isDefault: true });
  });

  it('after the first gyms pull the first live gym is the default again', () => {
    db.delete(syncState).run();
    markPulled();
    expect(gym('Northside Fitness').isDefault).toBe(true);
  });

  it('createGym writes the row and one create op in one transaction', () => {
    const a = gym('Northside Fitness');
    expect(row(a.clientId)).toMatchObject({ name: 'Northside Fitness', preset: 'big-box', deletedAt: null });
    const ops = opsFor(a.clientId);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ entity: 'gyms', op: 'create' });
    expect(ops[0].payload).toMatchObject({ clientId: a.clientId, name: 'Northside Fitness', isDefault: true });

    // If the outbox write fails, the row is not left behind.
    db.run(sql`create trigger no_outbox before insert on outbox begin select raise(abort, 'outbox down'); end`);
    expect(() => gym('Second')).toThrow(/outbox down/);
    expect(db.select().from(gyms).all()).toHaveLength(1);
  });

  it("createGym always writes an equipment value: the given one, the preset's, or {}", () => {
    const given = gym('Given', { equipment: { dumbbells: { maxLb: 40 } } });
    expect(row(given.clientId).equipment).toEqual({ dumbbells: { maxLb: 40 } });
    const preset = gym('Preset', { preset: 'hotel' });
    expect(row(preset.clientId).equipment).toEqual(PRESETS.hotel);
    expect(opsFor(preset.clientId)[0].payload.equipment).toEqual(PRESETS.hotel);
    const none = gym('None', { preset: null });
    expect(row(none.clientId).equipment).toEqual({});
    expect(opsFor(none.clientId)[0].payload.equipment).toEqual({});
  });

  it("createGym refuses the 21st live gym; tombstoned gyms don't count", () => {
    const made = Array.from({ length: MAX_GYMS }, (_, i) => gym(`Gym ${i}`));
    const before = listOps(db).length;
    expect(() => gym('One too many')).toThrow(GymLimitError);
    expect(listGyms(db)).toHaveLength(MAX_GYMS);
    expect(listOps(db)).toHaveLength(before);

    deleteGym(db, made[3].clientId);
    expect(() => gym('Room again')).not.toThrow();
    expect(listGyms(db)).toHaveLength(MAX_GYMS);
  });

  it('setDefaultGym clears isDefault on the others locally and enqueues one update for the target only', () => {
    const a = gym('A');
    const b = gym('B');
    const c = gym('C');
    for (const g of [a, b, c]) synced(g, `doc-${g.name}`);
    setDefaultGym(db, b.clientId);
    expect(row(a.clientId).isDefault).toBe(false);
    expect(row(b.clientId).isDefault).toBe(true);
    expect(row(c.clientId).isDefault).toBe(false);
    const ops = listOps(db);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ clientId: b.clientId, op: 'update', payload: { isDefault: true } });
  });

  it("setDefaultGym amends another gym's queued isDefault: true in place, adding no op", () => {
    const a = gym('A'); // default, its create still queued
    const b = gym('B');
    setDefaultGym(db, b.clientId);
    const aOps = opsFor(a.clientId);
    expect(aOps).toHaveLength(1);
    expect(aOps[0].payload.isDefault).toBe(false);
    expect(listOps(db)).toHaveLength(2);
  });

  it('effectiveDefault picks the latest updatedAt when two rows claim default after a sync race', () => {
    const a = gym('A');
    const b = gym('B');
    db.update(gyms).set({ isDefault: true, updatedAt: '2026-11-29T13:00:00.000Z' }).where(eq(gyms.clientId, a.clientId)).run();
    db.update(gyms).set({ isDefault: true, updatedAt: '2026-11-29T14:00:00.000Z' }).where(eq(gyms.clientId, b.clientId)).run();
    expect(effectiveDefault(listGyms(db))?.clientId).toBe(b.clientId);
    expect(listGyms(db)[0].clientId).toBe(b.clientId);
    expect(effectiveDefault([])).toBeNull();
  });

  it('deleting the default promotes the most recently used remaining gym', () => {
    const a = gym('A');
    const b = gym('B');
    const c = gym('C');
    trainAt(b.clientId, '2026-11-20T18:00:00.000Z');
    synced(c, 'doc-c');
    trainAt('doc-c', '2026-11-25T18:00:00.000Z'); // c is the most recent, by documentId
    const { promoted } = deleteGym(db, a.clientId);
    expect(promoted?.clientId).toBe(c.clientId);
    expect(row(c.clientId).isDefault).toBe(true);
    expect(row(a.clientId)).toMatchObject({ isDefault: false });
    expect(row(a.clientId).deletedAt).not.toBeNull();
    expect(opsFor(c.clientId)).toEqual([expect.objectContaining({ op: 'update', payload: { isDefault: true } })]);
  });

  it('deleting the default with no used gyms promotes the first by name', () => {
    const a = gym('Zebra Gym');
    gym('northside');
    const m = gym('Midtown');
    const { promoted } = deleteGym(db, a.clientId);
    expect(promoted?.clientId).toBe(m.clientId);
    expect(effectiveDefault(listGyms(db))?.clientId).toBe(m.clientId);
  });

  it('deleting the last gym leaves no default', () => {
    const a = gym('A');
    expect(deleteGym(db, a.clientId)).toEqual({ promoted: null });
    expect(listGyms(db)).toEqual([]);
    expect(effectiveDefault(db.select().from(gyms).all())).toBeNull();
  });

  it('deleting a gym that is not the default promotes nothing', () => {
    gym('A');
    const b = gym('B');
    expect(deleteGym(db, b.clientId)).toEqual({ promoted: null });
  });

  it('deleteGym tombstones and enqueues a delete; a never-synced gym sends nothing', () => {
    const a = gym('A');
    const b = gym('B');
    synced(b, 'doc-b');
    deleteGym(db, b.clientId);
    expect(row(b.clientId).deletedAt).not.toBeNull();
    expect(opsFor(b.clientId)).toEqual([expect.objectContaining({ op: 'delete' })]);

    deleteGym(db, a.clientId); // created offline: the create and delete cancel out
    expect(row(a.clientId).deletedAt).not.toBeNull();
    expect(opsFor(a.clientId)).toEqual([]);
  });

  it('listGyms sorts default first, then most recently used, then name', () => {
    const def = gym('Zed');
    const b = gym('beta');
    const a = gym('Alpha');
    const used = gym('Used');
    const older = gym('Older');
    trainAt(used.clientId, '2026-11-25T18:00:00.000Z');
    trainAt(older.clientId, '2026-11-10T18:00:00.000Z');
    trainAt(older.clientId, '2026-11-12T18:00:00.000Z');
    expect(listGyms(db).map((g) => g.name)).toEqual([def.name, used.name, older.name, a.name, b.name]);
    expect(lastUsedAt(db)).toEqual({
      [used.clientId]: '2026-11-25T18:00:00.000Z',
      [older.clientId]: '2026-11-12T18:00:00.000Z',
    });
  });

  it('updateGym with a cost also sends the currency', () => {
    const a = gym('A');
    synced(a, 'doc-a');
    updateGym(db, a.clientId, { monthlyCost: 30, currency: 'USD' });
    db.delete(outbox).run();
    updateGym(db, a.clientId, { monthlyCost: 35 });
    expect(opsFor(a.clientId)[0].payload).toEqual({ monthlyCost: 35, currency: 'USD' });
    expect(row(a.clientId)).toMatchObject({ monthlyCost: 35, currency: 'USD' });
  });

  it('updateGym refuses a cost with no currency, and clearing the currency while a cost is set', async () => {
    const a = gym('A');
    synced(a, 'doc-a');
    expect(() => updateGym(db, a.clientId, { monthlyCost: 20 })).toThrow(ApiError);
    expect(listOps(db)).toEqual([]);

    updateGym(db, a.clientId, { monthlyCost: 30, currency: 'USD' });
    // Coalesced with the op above, this would reach the server as currency_required.
    expect(() => updateGym(db, a.clientId, { currency: null })).toThrow(ApiError);
    expect(opsFor(a.clientId)[0].payload).toEqual({ monthlyCost: 30, currency: 'USD' });
    expect(row(a.clientId)).toMatchObject({ monthlyCost: 30, currency: 'USD' });

    // Clearing both, or the cost alone, is fine.
    updateGym(db, a.clientId, { monthlyCost: null });
    expect(opsFor(a.clientId)[0].payload).toEqual({ monthlyCost: null, currency: 'USD' });
    updateGym(db, a.clientId, { currency: null });
    expect(row(a.clientId)).toMatchObject({ monthlyCost: null, currency: null });
    // The coalesced payload is still valid for the server's rule.
    expect(opsFor(a.clientId)[0].payload).toEqual({ monthlyCost: null, currency: null });
    await expect(
      enqueue(db, { entity: 'gyms', clientId: a.clientId, op: 'update', payload: { monthlyCost: 5 } }),
    ).rejects.toThrow(ApiError);
  });

  it('updateGym never sends clientId, and refuses a deleted gym', () => {
    const a = gym('A');
    const b = gym('B');
    synced(a, 'doc-a');
    updateGym(db, a.clientId, { name: 'A2', clientId: UUID(99) } as never);
    expect(opsFor(a.clientId)[0].payload).toEqual({ name: 'A2' });
    deleteGym(db, b.clientId);
    expect(() => updateGym(db, b.clientId, { name: 'gone' })).toThrow(ApiError);
  });

  it('findGym finds a live gym by clientId or documentId', () => {
    const a = gym('A');
    synced(a, 'doc-a');
    expect(findGym(db, a.clientId)?.name).toBe('A');
    expect(findGym(db, 'doc-a')?.name).toBe('A');
    expect(findGym(db, null)).toBeNull();
    expect(findGym(db, 'doc-zzz')).toBeNull();
  });

  it('gymRefLabel: null is none; a local clientId or documentId is the name; missing before the first gyms pull is none; missing after it is removed', () => {
    db.delete(syncState).run();
    const a = gym('Northside');
    synced(a, 'doc-a');
    expect(gymRefLabel(db, null)).toEqual({ kind: 'none' });
    expect(gymRefLabel(db, a.clientId)).toEqual({ kind: 'live', name: 'Northside' });
    expect(gymRefLabel(db, 'doc-a')).toEqual({ kind: 'live', name: 'Northside' });
    expect(gymRefLabel(db, 'doc-elsewhere')).toEqual({ kind: 'none' });
    markPulled();
    expect(gymRefLabel(db, 'doc-elsewhere')).toEqual({ kind: 'removed' });
  });

  it('an explicit isDefault: false is kept, even for the first gym after the pull (the Add switch turned off)', () => {
    const a = gym('Northside', { isDefault: false });
    expect(a.isDefault).toBe(false);
    expect(opsFor(a.clientId)[0].payload).toMatchObject({ isDefault: false });
  });

  it("gymRefLabel and lastUsedAt fall back to a session's gymClientId while its backfill is pending", () => {
    const a = gym('Northside');
    const b = gym('Garage');
    // Synced with gymId null because the gym's create had failed: only gymClientId names it.
    db.insert(workoutSessions)
      .values({
        clientId: UUID(500),
        updatedAt: '2026-11-27T18:00:00.000Z',
        localDate: '2026-11-27',
        startedAt: '2026-11-27T18:00:00.000Z',
        sequenceNo: 1,
        planWeek: 1,
        sets: [],
        cardio: [],
        gymId: null,
        gymClientId: a.clientId,
      })
      .run();
    trainAt(b.clientId, '2026-11-20T18:00:00.000Z');
    expect(gymRefLabel(db, null, a.clientId)).toEqual({ kind: 'live', name: 'Northside' });
    // A gymId always wins over the fallback.
    expect(gymRefLabel(db, b.clientId, a.clientId)).toEqual({ kind: 'live', name: 'Garage' });
    // The fallback only names a live local gym; anything else is still "none".
    expect(gymRefLabel(db, null, UUID(404))).toEqual({ kind: 'none' });
    expect(lastUsedAt(db)).toEqual({
      [a.clientId]: '2026-11-27T18:00:00.000Z',
      [b.clientId]: '2026-11-20T18:00:00.000Z',
    });
    expect(listGyms(db).map((g) => g.name)).toEqual(['Northside', 'Garage']);
    // A fallback that names a gym deleted since reads "A gym you removed", not "No gym set".
    deleteGym(db, b.clientId);
    expect(gymRefLabel(db, null, b.clientId)).toEqual({ kind: 'removed' });
  });

  it('gymRefLabel: a local tombstone is removed even before the first pull', () => {
    gym('A');
    const b = gym('B');
    synced(b, 'doc-b');
    deleteGym(db, b.clientId);
    expect(gymRefLabel(db, 'doc-b')).toEqual({ kind: 'removed' });
    expect(gymRefLabel(db, b.clientId)).toEqual({ kind: 'removed' });
  });
});
