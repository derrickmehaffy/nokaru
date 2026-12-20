/**
 * Weigh-ins and drinks written to Health Connect (#957), against a fake client: only what this phone
 * logged while the switch was on, never a Health Connect import (no echo), the version rule, edits,
 * deletes, a revoked permission, and the clears. Synthetic figures only.
 */
import { eq } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { weightEntries } from '@/data/schema';
import { logWeight } from '@/features/progress/logic';
import { logWater, removeWater } from '@/features/water/data';
import { waterEntries } from '@/features/water/schema';
import { importable } from '../readWeights';
import { setHcForTests, type HydrationRecordWrite, type WeightRecordWrite } from '../hc';
import { clearHealthConnection } from '../healthState';
import { waterWrite, weightWrite } from '../recordWrite/store';
import { deleteWrittenWeightAndWater, resetRecordWritersForTests, writeDrinks, writeWeighIns } from '../recordWrite/writer';

const NOW = Date.parse('2026-12-20T08:00:00.000Z');
let clock = NOW;
let db: Db;
let weights: WeightRecordWrite[];
let drinks: HydrationRecordWrite[];
let deletes: { type: string; ids: string[] }[];
let granted: boolean;

beforeEach(() => {
  clock = NOW;
  setClock(() => clock);
  db = createDb('memory');
  Storage.removeItemSync(weightWrite.key);
  Storage.removeItemSync(waterWrite.key);
  weightWrite.resetForTests();
  waterWrite.resetForTests();
  resetRecordWritersForTests();
  weights = [];
  drinks = [];
  deletes = [];
  granted = true;
  setHcForTests({
    hcStatus: async () => 'available',
    hasWeightWritePermission: async () => granted,
    hasHydrationWritePermission: async () => granted,
    writeWeightRecord: async (w) => void weights.push(w),
    writeHydrationRecord: async (w) => void drinks.push(w),
    deleteOwnRecords: async (type, ids) => void deletes.push({ type, ids: [...ids] }),
  });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  setHcForTests(null);
  setClock(null);
  jest.restoreAllMocks();
});

describe('weigh-ins', () => {
  it('off by default: nothing is marked or written', async () => {
    await logWeight(db, { weightKg: 64.2, tz: 'UTC', at: NOW });
    await writeWeighIns(db);
    expect(weightWrite.read()).toMatchObject({ on: false, mine: {} });
    expect(weights).toEqual([]);
  });

  it('on: a weigh-in typed here is written once, with its time and kg; an edit upserts with a higher version', async () => {
    weightWrite.setOn(true);
    clock = NOW + 60_000;
    const id = await logWeight(db, { weightKg: 64.2, tz: 'UTC', at: clock });
    await writeWeighIns(db);
    expect(weights).toEqual([{ clientId: id, time: new Date(clock).toISOString(), kg: 64.2, version: expect.any(Number) }]);
    await writeWeighIns(db);
    expect(weights).toHaveLength(1);
    const v1 = weights[0].version;
    db.update(weightEntries).set({ weightKg: 64.0, updatedAt: '2026-12-20T09:00:00.000Z' }).where(eq(weightEntries.clientId, id)).run();
    await writeWeighIns(db);
    expect(weights).toHaveLength(2);
    expect(weights[1]).toMatchObject({ kg: 64.0 });
    expect(weights[1].version).toBeGreaterThan(v1);
  });

  it('a deleted weigh-in deletes its record and is forgotten', async () => {
    weightWrite.setOn(true);
    const id = await logWeight(db, { weightKg: 64.2, tz: 'UTC', at: NOW + 1000 });
    await writeWeighIns(db);
    db.update(weightEntries).set({ deletedAt: '2026-12-20T10:00:00.000Z' }).where(eq(weightEntries.clientId, id)).run();
    await writeWeighIns(db);
    expect(deletes).toEqual([{ type: 'Weight', ids: [id] }]);
    expect(weightWrite.read().mine).toEqual({});
  });

  it('never echoes: a Health Connect import is never written, and Nokaru\'s own records are never imported', async () => {
    weightWrite.setOn(true);
    const id = await logWeight(db, { weightKg: 64.2, tz: 'UTC', at: NOW + 1000 });
    // Even if a row turns into an import (a twin replaced it), it's never written: deleted and dropped
    db.update(weightEntries).set({ source: 'health_connect' }).where(eq(weightEntries.clientId, id)).run();
    await writeWeighIns(db);
    expect(weights).toEqual([]);
    expect(weightWrite.read().mine).toEqual({});
    // The other direction: the scale import skips Nokaru's own package
    expect(importable({ origin: 'app.nokaru', devSample: false })).toBe(false);
    expect(importable({ origin: 'app.nokaru.qa', devSample: false })).toBe(false);
  });

  it('no permission held: nothing is written, and the marks wait', async () => {
    weightWrite.setOn(true);
    await logWeight(db, { weightKg: 64.2, tz: 'UTC', at: NOW + 1000 });
    granted = false;
    await writeWeighIns(db);
    expect(weights).toEqual([]);
    expect(Object.keys(weightWrite.read().mine)).toHaveLength(1);
  });
});

describe('drinks', () => {
  it('on: a drink logged here is written with its amount and time; a removed one deletes its record', async () => {
    waterWrite.setOn(true);
    clock = NOW + 60_000;
    const id = await logWater(db, { ml: 250, tz: 'UTC', at: clock });
    await writeDrinks(db);
    expect(drinks).toEqual([{ clientId: id, time: new Date(clock).toISOString(), ml: 250, version: expect.any(Number) }]);
    await removeWater(db, id);
    await writeDrinks(db);
    expect(deletes).toEqual([{ type: 'Hydration', ids: [id] }]);
  });

  it('a drink logged with the switch off is never written, even after turning it on', async () => {
    const before = await logWater(db, { ml: 250, tz: 'UTC', at: NOW });
    clock = NOW + 60_000;
    waterWrite.setOn(true);
    await writeDrinks(db);
    expect(drinks).toEqual([]);
    expect(waterWrite.read().mine[before]).toBeUndefined();
    expect(db.select().from(waterEntries).all()).toHaveLength(1);
  });
});

describe('the clears', () => {
  it('sign-out and account wipes clear both switches and their ids', async () => {
    weightWrite.setOn(true);
    waterWrite.setOn(true);
    clock = NOW + 1000;
    await logWeight(db, { weightKg: 64.2, tz: 'UTC', at: clock });
    await logWater(db, { ml: 250, tz: 'UTC', at: clock });
    clearHealthConnection();
    expect(weightWrite.read()).toEqual({ on: false, onSince: null, mine: {} });
    expect(waterWrite.read()).toEqual({ on: false, onSince: null, mine: {} });
  });

  it('account delete removes every record this device wrote', async () => {
    weightWrite.setOn(true);
    waterWrite.setOn(true);
    clock = NOW + 1000;
    const w = await logWeight(db, { weightKg: 64.2, tz: 'UTC', at: clock });
    const d = await logWater(db, { ml: 250, tz: 'UTC', at: clock });
    await writeWeighIns(db);
    await writeDrinks(db);
    await deleteWrittenWeightAndWater();
    expect(deletes).toEqual([
      { type: 'Weight', ids: [w] },
      { type: 'Hydration', ids: [d] },
    ]);
  });
});
