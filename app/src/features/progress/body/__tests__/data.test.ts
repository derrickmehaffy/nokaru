/**
 * Body measurements on the device (P10, design §2): readings averaged to 1 decimal, a third offered
 * past 1 cm, one row per day (a later measurement updates it with every value), the shared rules
 * at enqueue, and the check-in's 4-week waist change (≥ 2 cm, 21–35 days back, both directions).
 */
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { averageOf, measurementOn, measurementsBetween, needsThird, saveMeasurement, waistChange } from '../data';

const AT = '2026-12-02T14:00:00.000Z';
let db: Db;
beforeEach(() => {
  setClock(() => Date.parse(AT));
  db = createDb('memory');
});
afterEach(() => setClock(null));

it('readings: the average to 1 decimal; a third when two differ by more than 1 cm', () => {
  expect(averageOf([96.4, 96.7])).toBe(96.6);
  expect(averageOf([96, 97.5, 96.5])).toBe(96.7);
  expect(needsThird(96, 97)).toBe(false);
  expect(needsThird(96, 97.1)).toBe(true);
});

it('one row per day: a later measurement updates it, keeping the other sites; the arm keeps its side', () => {
  saveMeasurement(db, { localDate: '2026-12-02', measuredAt: AT, values: { waistCm: 96.55 } });
  saveMeasurement(db, { localDate: '2026-12-02', measuredAt: AT, values: { armCm: 35 }, armSide: 'left' });
  expect(measurementOn(db, '2026-12-02')).toMatchObject({ waistCm: 96.6, armCm: 35, armSide: 'left', hipsCm: null });
  saveMeasurement(db, { localDate: '2026-12-02', measuredAt: AT, values: { armCm: 35.5 } });
  expect(measurementOn(db, '2026-12-02')).toMatchObject({ armCm: 35.5, armSide: 'left' });
  expect(measurementsBetween(db, '2026-11-01', '2026-12-31')).toHaveLength(1);
  // Not synced yet: the updates fold into the one create
  expect(listOps(db).map((o) => o.op)).toEqual(['create']);
});

it('the shared rules at enqueue: out of range or empty writes nothing', () => {
  expect(() => saveMeasurement(db, { localDate: '2026-12-02', measuredAt: AT, values: { waistCm: 19 } })).toThrow();
  expect(() => saveMeasurement(db, { localDate: '2026-12-02', measuredAt: AT, values: {} })).toThrow();
  expect(listOps(db)).toEqual([]);
});

describe("the check-in's waist change", () => {
  const w = (localDate: string, waistCm: number | null) => ({ localDate, waistCm });
  const WEEK = ['2026-11-23', '2026-11-29'] as const;

  it('the latest waist in the week against the one nearest 28 days before; ≥ 2 cm, either way', () => {
    expect(waistChange([w('2026-10-27', 99.5), w('2026-10-31', 99), w('2026-11-27', 96.5)], ...WEEK)).toEqual({ latestCm: 96.5, changeCm: -2.5 });
    expect(waistChange([w('2026-10-30', 94.4), w('2026-11-28', 96.5)], ...WEEK)).toEqual({ latestCm: 96.5, changeCm: 2.1 });
  });

  it('under 2 cm, nothing to compare in 21–35 days, or no waist this week: no line', () => {
    expect(waistChange([w('2026-10-30', 98.4), w('2026-11-28', 96.5)], ...WEEK)).toBeNull();
    expect(waistChange([w('2026-11-14', 100), w('2026-11-28', 96.5)], ...WEEK)).toBeNull(); // 14 days
    expect(waistChange([w('2026-10-20', 100), w('2026-11-28', 96.5)], ...WEEK)).toBeNull(); // 39 days
    expect(waistChange([w('2026-10-30', 100), w('2026-11-30', 96.5)], ...WEEK)).toBeNull(); // after the week
    expect(waistChange([w('2026-10-30', 100), w('2026-11-28', null)], ...WEEK)).toBeNull(); // no waist that day
  });
});
