/**
 * Scale weigh-ins from Health Connect (backlog P3, design 2026-12-02-hc-weigh-ins): one origin, a
 * typed weigh-in wins, tombstones are never revived, edits stand, and the token/changes loop. Health
 * Connect is faked through setHcForTests.
 */
import Storage from 'expo-sqlite/kv-store';

import { USER_ID_KEY } from '@/auth/accountGuard';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { weightEntries } from '@/data/schema';
import { logWeight } from '@/features/progress/logic';
import { useSession } from '@/state/session';
import { setHcForTests, type HcWeight, type WeightChanges } from '../hc';
import { clearHealthConnection, HC_STATE_KEY, readHealthState, resetHealthStateForTests, setHealthState } from '../healthState';
import { chooseOrigin, chooseWeightOrigin, confirmHeldWeighIn, isOdd, localDateOfWeight, planWeights, readWeights, rejectHeldWeighIn, trendNow, type WeightRowLite } from '../readWeights';

const NOW = new Date('2026-12-02T15:00:00.000Z');
const SCALE = 'com.withings.wiscale2';
const SH = 'com.samsung.android.app.health';
const w = (id: string, over: Partial<HcWeight> = {}): HcWeight => ({ id, origin: SCALE, time: '2026-12-02T13:00:00.000Z', offsetSeconds: -28800, kg: 65.5, automatic: true, ...over });
const row = (over: Partial<WeightRowLite>): WeightRowLite => ({ clientId: 'c1', externalId: null, source: 'manual', measuredAt: '2026-12-02T13:00:00.000Z', weightKg: 65.5, deletedAt: null, ...over });

describe('which app counts', () => {
  it('a scale (recorded automatically) first, else the most records; never Nokaru itself', () => {
    expect(chooseOrigin([w('a', { origin: SH, automatic: false }), w('b', { origin: SH, automatic: false }), w('c', { origin: SCALE, automatic: true, time: '2026-11-20T13:00:00Z' })])).toBe(SCALE);
    expect(chooseOrigin([w('a', { origin: SH, automatic: false }), w('b', { origin: SH, automatic: false }), w('c', { origin: 'com.x', automatic: false })])).toBe(SH);
    expect(chooseOrigin([w('a', { origin: 'app.nokaru' }), w('b', { origin: 'app.nokaru.qa' })])).toBeNull();
  });

  it('the civil date is the record’s own offset, else the phone’s zone', () => {
    expect(localDateOfWeight({ time: '2026-12-02T03:00:00Z', offsetSeconds: -28800 }, 'UTC')).toBe('2026-12-01');
    expect(localDateOfWeight({ time: '2026-12-02T03:00:00Z', offsetSeconds: null }, 'America/Los_Angeles')).toBe('2026-12-01');
  });
});

describe('the plan', () => {
  const plan = (upserts: HcWeight[], rows: WeightRowLite[] = [], deletions: string[] = [], origin: string | null = SCALE) => planWeights({ upserts, deletions, rows, origin, now: Date.parse('2026-12-02T15:00:00.000Z') });

  it('imports the chosen app only; other apps, Nokaru and impossible weights are skipped', () => {
    expect(plan([w('a'), w('b', { origin: SH }), w('c', { origin: 'app.nokaru' }), w('d', { kg: 12 })]).map((a) => a.kind === 'create' && a.w.id)).toEqual(['a']);
    expect(plan([w('a')], [], [], null)).toEqual([]);
  });

  it('Nokaru’s own records are skipped; only a __DEV__ sample is the exception (Security on P3)', () => {
    const own = { origin: 'app.nokaru', automatic: true };
    expect(plan([w('a', own)], [], [], 'app.nokaru')).toEqual([]);
    expect(plan([w('a', { ...own, devSample: true })], [], [], 'app.nokaru').map((a) => a.kind)).toEqual(['create']);
    expect(chooseOrigin([w('a', own)])).toBeNull();
    expect(chooseOrigin([w('a', { ...own, devSample: true })])).toBe('app.nokaru');
  });

  it('a time more than 5 minutes ahead is a wrong clock, never imported', () => {
    expect(plan([w('a', { time: '2026-12-02T15:04:00.000Z' }), w('b', { time: '2026-12-02T15:06:00.000Z' })]).map((a) => a.kind === 'create' && a.w.id)).toEqual(['a']);
  });

  it('a typed weigh-in within 15 minutes and 0.136 kg wins; further apart, both count', () => {
    expect(plan([w('a')], [row({ measuredAt: '2026-12-02T13:10:00.000Z', weightKg: 65.6 })])).toEqual([]);
    expect(plan([w('a')], [row({ measuredAt: '2026-12-02T13:20:00.000Z' })]).map((a) => a.kind)).toEqual(['create']);
    expect(plan([w('a')], [row({ weightKg: 65.7 })]).map((a) => a.kind)).toEqual(['create']);
  });

  it('a tombstone is never brought back; an edit here stands; a changed record updates', () => {
    expect(plan([w('a')], [row({ externalId: 'a', source: 'health_connect', deletedAt: '2026-12-02T14:00:00.000Z' })])).toEqual([]);
    expect(plan([w('a', { kg: 66 })], [row({ externalId: 'a', source: 'manual' })])).toEqual([]);
    expect(plan([w('a', { kg: 66 })], [row({ externalId: 'a', source: 'health_connect' })])).toEqual([{ kind: 'update', clientId: 'c1', w: w('a', { kg: 66 }) }]);
    expect(plan([w('a')], [row({ externalId: 'a', source: 'health_connect' })])).toEqual([]);
  });

  it('deleted in the source app: our import is tombstoned, never a typed or edited row', () => {
    expect(plan([], [row({ externalId: 'a', source: 'health_connect' })], ['a'])).toEqual([{ kind: 'delete', clientId: 'c1' }]);
    expect(plan([], [row({ externalId: 'a', source: 'manual' })], ['a'])).toEqual([]);
    expect(plan([w('a')], [], ['a'])).toEqual([]); // upserted then deleted in one batch: nothing
  });
});

describe('Is this you? (PR 2: the PM, 3 kg or 5%, whichever is smaller)', () => {
  it('far from the trend: over 3 kg, or over 5% for a light trend', () => {
    expect(isOdd(68.4, 65)).toBe(true); // 3.4 kg > min(3, 3.25)
    expect(isOdd(67.9, 65)).toBe(false);
    expect(isOdd(52.6, 50)).toBe(true); // 2.6 kg > min(3, 2.5)
    expect(isOdd(70, null)).toBe(false); // no trend yet: nothing is held
  });

  it('the trend the odd check uses picks each day by the shared rule (A2, #1036): manual first, then the earliest', () => {
    const row = (id: string, at: string, kg: number, source = 'manual'): WeightRowLite => ({ clientId: id, externalId: null, source, measuredAt: at, weightKg: kg, deletedAt: null });
    // One day: an earlier import, a manual entry, a later manual. The manual 09:00 is the day's.
    const rows = [row('c', '2027-01-03T21:00:00.000Z', 61), row('a', '2027-01-03T06:00:00.000Z', 70, 'health_connect'), row('b', '2027-01-03T09:00:00.000Z', 64)];
    expect(trendNow(rows, 'UTC')).toBe(64);
  });

  it('held instead of saved; a held or rejected record is never imported; a deletion unholds it', () => {
    const now = Date.parse('2026-12-02T15:00:00.000Z');
    const base = { deletions: [] as string[], rows: [], origin: SCALE, now, trendKg: 55 };
    expect(planWeights({ ...base, upserts: [w('a', { kg: 65.5 }), w('b', { kg: 55.4, time: '2026-12-02T10:00:00.000Z' })] }).map((a) => a.kind)).toEqual(['hold', 'create']);
    // Held already: an update refreshes it while still far off; back near the trend, it's imported (QA 2 on #446)
    expect(planWeights({ ...base, upserts: [w('a', { kg: 65.5 })], held: new Set(['a']) }).map((x) => x.kind)).toEqual(['hold']);
    expect(planWeights({ ...base, upserts: [w('a', { kg: 55.2 })], held: new Set(['a']) }).map((x) => x.kind)).toEqual(['unhold', 'create']);
    expect(planWeights({ ...base, upserts: [w('a', { kg: 55 })], rejected: new Set(['a']) })).toEqual([]);
    expect(planWeights({ ...base, upserts: [], deletions: ['a'], held: new Set(['a']) })).toEqual([{ kind: 'unhold', id: 'a' }]);
  });

  it('after switching apps, the new app’s copy of a reading already in is never a second weigh-in', () => {
    const now = Date.parse('2026-12-02T15:00:00.000Z');
    const imported = row({ externalId: 'old', source: 'health_connect' });
    expect(planWeights({ upserts: [w('new', { origin: SH, kg: 65.55 })], deletions: [], rows: [imported], origin: SH, now })).toEqual([]);
  });
});

describe('reading', () => {
  let db: Db;
  let changes: (token: string | null) => WeightChanges;
  let records: HcWeight[];
  let reads: [string, string][];
  const fake = (granted = true) =>
    setHcForTests({
      hcStatus: async () => 'available',
      hasWeightPermission: async () => granted,
      weightRecords: async (from, to) => {
        reads.push([from, to]);
        return records;
      },
      weightChanges: async (token) => changes(token),
    });
  const ops = () => listOps(db).map((o) => [o.op, (o.payload as { externalId?: string } | null)?.externalId ?? null]);

  beforeEach(() => {
    setClock(() => NOW.getTime());
    db = createDb('memory');
    records = [];
    reads = [];
    changes = (token) => ({ upserts: [], deletions: [], nextToken: token ? `${token}+` : 't0', expired: false, hasMore: false });
    Storage.removeItemSync(HC_STATE_KEY);
    resetHealthStateForTests();
    Storage.setItemSync(USER_ID_KEY, 'sam1');
    useSession.setState({ role: 'Member', expired: false });
    setHealthState({ connectedAt: '2026-11-28T10:00:00.000Z', userId: 'sam1', weightOn: true });
    fake();
  });
  afterEach(() => {
    setHcForTests(null);
    setClock(null);
    clearHealthConnection();
    Storage.removeItemSync(USER_ID_KEY);
  });

  it('off, not granted, or another account: nothing is read', async () => {
    setHealthState({ weightOn: false });
    expect(await readWeights(db, { now: NOW, tz: 'UTC' })).toEqual({ written: 0 });
    setHealthState({ weightOn: true });
    fake(false);
    expect(await readWeights(db, { now: NOW, tz: 'UTC' })).toEqual({ written: 0 });
    fake();
    Storage.setItemSync(USER_ID_KEY, 'someone-else');
    expect(await readWeights(db, { now: NOW, tz: 'UTC' })).toEqual({ written: 0 });
    expect(reads).toEqual([]);
  });

  it('the first read: 30 days back, the source picked and remembered, a token taken', async () => {
    records = [w('a'), w('b', { origin: SH, automatic: false })];
    expect(await readWeights(db, { now: NOW, tz: 'UTC' })).toEqual({ written: 1 });
    expect(reads).toEqual([['2026-11-02T15:00:00.000Z', '2026-12-02T15:00:00.000Z']]);
    expect(ops()).toEqual([['create', 'a']]);
    expect(listOps(db)[0].payload).toMatchObject({ source: 'health_connect', weightKg: 65.5, localDate: '2026-12-02', measuredAt: '2026-12-02T13:00:00.000Z' });
    expect(readHealthState()).toMatchObject({ weightToken: 't0', weightOrigin: SCALE, weightOrigins: [SH, SCALE].sort() });
  });

  it('later reads page through the changes: upserts, deletions and a new token', async () => {
    setHealthState({ weightToken: 't0', weightOrigin: SCALE });
    let page = 0;
    changes = (token) => {
      page += 1;
      return page === 1
        ? { upserts: [w('a')], deletions: [], nextToken: 't1', expired: false, hasMore: true }
        : { upserts: [w('b', { time: '2026-12-02T14:00:00.000Z', kg: 65.2 })], deletions: ['a'], nextToken: `${token}!`, expired: false, hasMore: false };
    };
    await readWeights(db, { now: NOW, tz: 'UTC' });
    expect(ops()).toEqual([['create', 'b']]); // a: upserted and deleted in the same read
    expect(readHealthState().weightToken).toBe('t1!');
    expect(reads).toEqual([]);
  });

  it('a first read that finds no weigh-ins: the app is picked from the first changes (QA 2 on #426)', async () => {
    records = [];
    await readWeights(db, { now: NOW, tz: 'UTC' });
    expect(readHealthState()).toMatchObject({ weightToken: 't0', weightOrigin: null });
    changes = (token) => ({ upserts: [w('a')], deletions: [], nextToken: `${token}+`, expired: false, hasMore: false });
    await readWeights(db, { now: NOW, tz: 'UTC' });
    expect(ops()).toEqual([['create', 'a']]);
    expect(readHealthState().weightOrigin).toBe(SCALE);
    // Only Nokaru's own in the changes: still none picked, nothing imported, and it keeps trying
    setHealthState({ weightOrigin: null });
    changes = (token) => ({ upserts: [w('own', { origin: 'app.nokaru' })], deletions: [], nextToken: `${token}+`, expired: false, hasMore: false });
    await readWeights(db, { now: NOW, tz: 'UTC' });
    expect(readHealthState().weightOrigin).toBeNull();
  });

  it('an expired token: a fresh one, and a re-read from the last read minus a day', async () => {
    setHealthState({ weightToken: 'old', weightOrigin: SCALE, lastWeightReadAt: '2026-11-30T15:00:00.000Z' });
    changes = (token) => (token === 'old' ? { upserts: [], deletions: [], nextToken: '', expired: true, hasMore: false } : { upserts: [], deletions: [], nextToken: 'fresh', expired: false, hasMore: false });
    records = [w('a')];
    await readWeights(db, { now: NOW, tz: 'UTC' });
    expect(reads).toEqual([['2026-11-29T15:00:00.000Z', '2026-12-02T15:00:00.000Z']]);
    expect(readHealthState().weightToken).toBe('fresh');
    // Read again later: the same record is never a second row
    changes = (token) => ({ upserts: [w('a')], deletions: [], nextToken: `${token}+`, expired: false, hasMore: false });
    await readWeights(db, { now: NOW, tz: 'UTC' });
    expect(db.select().from(weightEntries).all()).toHaveLength(1);
  });

  it('a read Health Connect refuses: nothing written, nothing thrown, the token kept', async () => {
    setHealthState({ weightToken: 't0', weightOrigin: SCALE });
    changes = () => {
      throw new Error('quota');
    };
    await expect(readWeights(db, { now: NOW, tz: 'UTC' })).resolves.toEqual({ written: 0 });
    expect(readHealthState().weightToken).toBe('t0');
  });

  it('typing a weigh-in next to an import: the import is tombstoned, and never read back', async () => {
    records = [w('a')];
    await readWeights(db, { now: NOW, tz: 'UTC' });
    await logWeight(db, { weightKg: 65.6, tz: 'UTC', at: Date.parse('2026-12-02T13:05:00.000Z') });
    const imported = db.select().from(weightEntries).all().find((r) => r.externalId === 'a')!;
    expect(imported.deletedAt).not.toBeNull();
    changes = (token) => ({ upserts: [w('a')], deletions: [], nextToken: `${token}+`, expired: false, hasMore: false });
    await readWeights(db, { now: NOW, tz: 'UTC' });
    expect(db.select().from(weightEntries).all().filter((r) => !r.deletedAt).map((r) => r.source)).toEqual(['manual']);
  });

  it('a read never asks for the permission (only the switch does), on launch or resume', async () => {
    const asked = jest.fn(async () => true);
    setHcForTests({ hcStatus: async () => 'available', hasWeightPermission: async () => false, requestWeightPermission: asked, weightRecords: async () => [], weightChanges: async (t) => changes(t) });
    await readWeights(db, { now: NOW, tz: 'UTC' });
    expect(asked).not.toHaveBeenCalled();
  });

  it('logs never carry a weigh-in: no weight, time, id or package (Security on P3)', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    setHealthState({ weightToken: 't0', weightOrigin: SCALE });
    changes = () => {
      throw Object.assign(new Error(`SecurityException ${SCALE} a 65.5`), { name: 'SecurityException' });
    };
    await readWeights(db, { now: NOW, tz: 'UTC' });
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('SecurityException');
    expect(logged).not.toMatch(/65\.5|wiscale|com\.|2026-/);
    warn.mockRestore();
  });

  it('a far-off reading is held on the phone, not saved: Yes saves it, No drops it for good; held at most 10', async () => {
    await logWeight(db, { weightKg: 55, tz: 'UTC', at: Date.parse('2026-11-30T07:00:00.000Z') });
    records = [w('far', { kg: 70 }), ...Array.from({ length: 11 }, (_, i) => w(`x${i}`, { kg: 60, time: `2026-11-2${i % 10}T07:0${i % 10}:00.000Z` }))];
    await readWeights(db, { now: NOW, tz: 'UTC' });
    const s1 = readHealthState();
    expect(s1.weightPending).toHaveLength(10);
    expect(s1.weightPending.at(-1)?.id).toBe('far'); // the newest are kept
    expect(listOps(db).filter((o) => o.entity === 'weight_entries').map((o) => o.op)).toEqual(['create']); // only the typed one
    await confirmHeldWeighIn(db, 'far', 'UTC');
    expect(db.select().from(weightEntries).all().find((r) => r.externalId === 'far')).toMatchObject({ source: 'health_connect', weightKg: 70 });
    rejectHeldWeighIn('x9');
    expect(readHealthState().weightRejected).toEqual(['x9']);
    expect(readHealthState().weightPending.map((p) => p.id)).not.toContain('x9');
    // Read again: neither comes back to be asked about
    setHealthState({ weightToken: null });
    await readWeights(db, { now: NOW, tz: 'UTC' });
    expect(readHealthState().weightPending.map((p) => p.id)).not.toContain('x9');
    expect(db.select().from(weightEntries).all().filter((r) => r.externalId === 'far')).toHaveLength(1);
  });

  it('Yes re-checks what it saves: a bad id or an impossible weight is dropped, never saved (Security on #446)', async () => {
    setHealthState({
      weightPending: [
        { id: 'bad id!', time: '2026-12-02T13:00:00.000Z', offsetSeconds: 0, kg: 65 },
        { id: 'ok-1', time: '2026-12-02T13:00:00.000Z', offsetSeconds: 0, kg: 12 },
      ],
    });
    await confirmHeldWeighIn(db, 'bad id!', 'UTC');
    await confirmHeldWeighIn(db, 'ok-1', 'UTC');
    expect(db.select().from(weightEntries).all()).toEqual([]);
    expect(readHealthState().weightPending).toEqual([]);
  });

  it('a held reading: an update refreshes it in place; Yes saves it on the day its read gave it (QA 2 on #446)', async () => {
    await logWeight(db, { weightKg: 55, tz: 'UTC', at: Date.parse('2026-11-30T07:00:00.000Z') });
    // 03:00 UTC on Dec 2 with no offset: Dec 1 for a phone in Los Angeles
    records = [w('far', { kg: 70, time: '2026-12-02T03:00:00.000Z', offsetSeconds: null })];
    await readWeights(db, { now: NOW, tz: 'America/Los_Angeles' });
    expect(readHealthState().weightPending).toEqual([{ id: 'far', time: '2026-12-02T03:00:00.000Z', offsetSeconds: null, kg: 70, localDate: '2026-12-01' }]);
    changes = (token) => ({ upserts: [w('far', { kg: 71, time: '2026-12-02T03:00:00.000Z', offsetSeconds: null })], deletions: [], nextToken: `${token}+`, expired: false, hasMore: false });
    await readWeights(db, { now: NOW, tz: 'America/Los_Angeles' });
    expect(readHealthState().weightPending.map((p) => [p.id, p.kg])).toEqual([['far', 71]]); // refreshed, not doubled
    await confirmHeldWeighIn(db, 'far', 'UTC'); // a different zone at Yes: the held day still wins
    expect(db.select().from(weightEntries).all().find((r) => r.externalId === 'far')).toMatchObject({ localDate: '2026-12-01', weightKg: 71 });
  });

  it('choosing another app: a fresh read of it, the held list cleared', () => {
    setHealthState({ weightOrigin: SCALE, weightToken: 't0', weightPending: [{ id: 'a', time: '2026-12-02T13:00:00.000Z', offsetSeconds: 0, kg: 61 }] });
    chooseWeightOrigin(SH);
    expect(readHealthState()).toMatchObject({ weightOrigin: SH, weightToken: null, weightPending: [] });
  });

  it('an account wipe forgets the token, the source and the switch', () => {
    setHealthState({ weightToken: 't0', weightOrigin: SCALE, weightOrigins: [SCALE] });
    clearHealthConnection();
    expect(readHealthState()).toMatchObject({ weightOn: false, weightToken: null, weightOrigin: null, weightOrigins: [], weightPending: [], weightRejected: [] });
  });
});
