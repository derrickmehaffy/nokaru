/**
 * The import plan (docs/contracts/activity.md §3): create, merge or leave each Health Connect
 * exercise session, rule by rule.
 */
import type { HcExercise } from '@/features/health/hc';
import { activityTypeOf, importMovingSeconds, importPauses, mergesInto, planImport, type PlanInput } from '../importPlan';

const H = 3_600_000;
const M = 60_000;
const T0 = Date.parse('2026-11-30T15:00:00.000Z');
const NOW = Date.parse('2026-12-01T18:00:00.000Z');
const ZEPP = 'com.huami.watch.hmwatchmanager';
const iso = (ms: number) => new Date(ms).toISOString();

const rec = (id: string, start: number, end: number, extra: Partial<HcExercise> = {}): HcExercise => ({
  id,
  origin: ZEPP,
  exerciseType: 79,
  startTime: iso(start),
  endTime: iso(end),
  paused: [],
  ...extra,
});
type RowIn = PlanInput['rows'][number];
const row = (clientId: string, start: number, end: number, extra: Partial<RowIn> = {}): RowIn => ({
  clientId,
  source: 'nokaru',
  hcRecordId: null,
  startedAt: iso(start),
  endedAt: iso(end),
  deletedAt: null,
  localDate: iso(start).slice(0, 10),
  ...extra,
});
const plan = (records: HcExercise[], rows: RowIn[] = [], gym: PlanInput['gym'] = []) =>
  planImport({ records, rows, gym, now: NOW, localDateOf: (ms) => iso(ms).slice(0, 10) });

describe('the merge rule: more than half of the shorter one', () => {
  it('half exactly is not enough; a short walk inside a long one merges', () => {
    expect(mergesInto({ start: 0, end: 60 }, { start: 30, end: 90 })).toBe(false); // 30 of 60
    expect(mergesInto({ start: 0, end: 60 }, { start: 29, end: 90 })).toBe(true);
    expect(mergesInto({ start: 0, end: 600 }, { start: 100, end: 120 })).toBe(true);
    expect(mergesInto({ start: 0, end: 10 }, { start: 10, end: 20 })).toBe(false);
  });
});

describe('planImport', () => {
  it('a new record from another app becomes an import row on its start day', () => {
    expect(plan([rec('r1', T0, T0 + 30 * M)])).toEqual([{ kind: 'create', record: expect.objectContaining({ id: 'r1' }), localDate: '2026-11-30' }]);
  });

  it("Nokaru's own records are never imported", () => {
    expect(plan([rec('own', T0, T0 + H, { origin: 'app.nokaru' }), rec('own2', T0, T0 + H, { origin: 'app.nokaru.qa' })])).toEqual([]);
  });

  it('an overlapping Nokaru workout takes the record instead (no row of its own)', () => {
    const out = plan([rec('r1', T0, T0 + 40 * M)], [row('mine', T0 + 5 * M, T0 + 42 * M)]);
    expect(out).toEqual([{ kind: 'merge', record: expect.objectContaining({ id: 'r1' }), targetClientId: 'mine', tombstone: null }]);
  });

  it('a workout takes only the record overlapping it most; another app’s copy of it gets no row', () => {
    const out = plan(
      [rec('zepp', T0 + 5 * M, T0 + 60 * M), rec('samsung', T0 + 6 * M, T0 + 55 * M, { origin: 'com.sec.android.app.shealth' })],
      [row('mine', T0 + 5 * M, T0 + 60 * M)],
    );
    expect(out).toEqual([{ kind: 'merge', record: expect.objectContaining({ id: 'zepp' }), targetClientId: 'mine', tombstone: null }]);
  });

  it('a record only partly over a workout is still its own', () => {
    // 20 min, 5 of them over the workout: not more than half of the shorter
    const out = plan([rec('small', T0, T0 + 20 * M)], [row('mine', T0 + 15 * M, T0 + 60 * M)]);
    expect(out).toEqual([{ kind: 'create', record: expect.objectContaining({ id: 'small' }), localDate: '2026-11-30' }]);
  });

  it('a workout that already holds a record takes no other, and the other gets no row', () => {
    expect(plan([rec('r2', T0, T0 + H)], [row('mine', T0, T0 + H, { hcRecordId: 'r1' })])).toEqual([]);
  });

  it('which copy is kept never depends on the order Health Connect returns them', () => {
    const a = rec('b-id', T0, T0 + H, { origin: 'com.strava' });
    const b = rec('a-id', T0, T0 + H, { origin: ZEPP });
    const c = rec('c-id', T0 + M, T0 + H, { origin: 'com.example.early' });
    for (const order of [[a, b, c], [c, b, a], [b, c, a]]) {
      // Same start: the app name decides (com.huami… before com.strava); the later start loses
      expect(plan(order).map((x) => x.record.id)).toEqual(['a-id']);
      expect(plan(order, [row('mine', T0, T0 + H)])).toEqual([{ kind: 'merge', record: expect.objectContaining({ id: 'a-id' }), targetClientId: 'mine', tombstone: null }]);
    }
  });

  it('the same activity from two apps, with no workout of yours: one row', () => {
    const two = [rec('zepp', T0, T0 + H), rec('samsung', T0 + 2 * M, T0 + H, { origin: 'com.sec.android.app.shealth' })];
    expect(plan(two).map((a) => a.record.id)).toEqual(['zepp']);
    // Already imported from one app: the other's copy is left out
    expect(plan([two[1]], [row('imp', T0, T0 + H, { source: 'health_connect', hcRecordId: 'zepp' })])).toEqual([]);
  });

  it('already merged into a Nokaru workout, or already imported: nothing to do', () => {
    expect(plan([rec('r1', T0, T0 + H)], [row('mine', T0, T0 + H, { hcRecordId: 'r1' })])).toEqual([]);
    expect(plan([rec('r1', T0, T0 + H)], [row('imp', T0, T0 + H, { source: 'health_connect', hcRecordId: 'r1' })])).toEqual([]);
  });

  it('an import row whose Nokaru workout appeared later is tombstoned and the record merges', () => {
    const out = plan([rec('r1', T0, T0 + H)], [row('imp', T0, T0 + H, { source: 'health_connect', hcRecordId: 'r1' }), row('mine', T0 + 2 * M, T0 + H)]);
    expect(out).toEqual([{ kind: 'merge', record: expect.objectContaining({ id: 'r1' }), targetClientId: 'mine', tombstone: 'imp' }]);
  });

  it('a record whose row was deleted is never brought back', () => {
    expect(plan([rec('r1', T0, T0 + H)], [row('imp', T0, T0 + H, { source: 'health_connect', hcRecordId: 'r1', deletedAt: iso(NOW) })])).toEqual([]);
  });

  it('a record over a gym session belongs to that gym day (strength training, a finisher)', () => {
    expect(plan([rec('lift', T0, T0 + H, { exerciseType: 70 })], [], [{ start: T0 - 5 * M, end: T0 + 70 * M }])).toEqual([]);
    // Overlapping a gym day only a little: still its own workout
    expect(plan([rec('walk', T0, T0 + H)], [], [{ start: T0 + 50 * M, end: T0 + 3 * H }])).toHaveLength(1);
  });

  it('never: longer than 24 h, before 2010, or ending in the future', () => {
    expect(plan([rec('long', T0 - 25 * H, T0)])).toEqual([]);
    expect(plan([rec('old', Date.parse('2009-06-01T10:00:00Z'), Date.parse('2009-06-01T11:00:00Z'))])).toEqual([]);
    expect(plan([rec('future', NOW - M, NOW + H)])).toEqual([]);
  });

  it('a day holding 50 workouts takes no more', () => {
    const full = Array.from({ length: 49 }, (_, i) => row(`w${i}`, T0 - 10 * H + i * M, T0 - 10 * H + i * M + 30_000));
    const out = plan([rec('a', T0, T0 + 10 * M), rec('b', T0 + H, T0 + H + 10 * M)], full);
    expect(out.map((a) => a.record.id)).toEqual(['a']);
  });

  it('the same record twice in one pass is created once', () => {
    expect(plan([rec('r1', T0, T0 + H), rec('r1', T0, T0 + H)])).toHaveLength(1);
  });
});

describe('an import’s fields', () => {
  it('maps Health Connect exercise types, anything else is other', () => {
    expect([79, 56, 57, 8, 9, 37, 25, 53, 54, 73, 74, 83, 70, 0].map(activityTypeOf)).toEqual([
      'walk',
      'run',
      'run',
      'ride',
      'ride',
      'hike',
      'elliptical',
      'row',
      'row',
      'swim',
      'swim',
      'yoga',
      'other',
      'other',
    ]);
  });

  it('pauses are the paused segments, clipped to the record and merged; moving time leaves them out', () => {
    const r = rec('r1', T0, T0 + 40 * M, {
      paused: [
        { startTime: iso(T0 + 10 * M), endTime: iso(T0 + 15 * M) },
        { startTime: iso(T0 + 14 * M), endTime: iso(T0 + 20 * M) },
        { startTime: iso(T0 + 38 * M), endTime: iso(T0 + 50 * M) },
        { startTime: iso(T0 + 25 * M), endTime: iso(T0 + 25 * M) },
      ],
    });
    const pauses = importPauses(r);
    expect(pauses).toEqual([
      { from: iso(T0 + 10 * M), to: iso(T0 + 20 * M) },
      { from: iso(T0 + 38 * M), to: iso(T0 + 40 * M) },
    ]);
    expect(importMovingSeconds(r, pauses)).toBe(28 * 60);
  });

  it('at most 100 pauses', () => {
    const paused = Array.from({ length: 130 }, (_, i) => ({ startTime: iso(T0 + i * 10_000), endTime: iso(T0 + i * 10_000 + 2_000) }));
    expect(importPauses(rec('r', T0, T0 + H, { paused }))).toHaveLength(100);
  });
});
