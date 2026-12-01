import { createMemoryDb } from '@/data/db.memory';
import { logWater, removeWater } from '@/features/water/data';
import { reviewWeekDates, weekWater } from '../water';

describe('check-in water', () => {
  it('reviewWeekDates: the last complete tracking week before the Monday of today', () => {
    // Started Mon Nov 2: the check-in on Mon Nov 30 reviews days 22–28 (Nov 23–29)
    expect(reviewWeekDates('2026-11-02', '2026-11-30')).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
    // Before the first complete week: nothing
    expect(reviewWeekDates('2026-11-26', '2026-11-30')).toEqual([]);
  });

  it('weekWater: the average over days with water; removed drinks and other weeks left out', async () => {
    const db = createMemoryDb();
    const tz = 'America/Los_Angeles';
    const at = (d: string, h = 12) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00-08:00`);
    await logWater(db, { ml: 2000, tz, at: at('2026-11-23') });
    await logWater(db, { ml: 500, tz, at: at('2026-11-24') });
    await logWater(db, { ml: 500, tz, at: at('2026-11-24', 15) });
    const gone = await logWater(db, { ml: 900, tz, at: at('2026-11-25') });
    await removeWater(db, gone);
    await logWater(db, { ml: 3000, tz, at: at('2026-11-30') });
    const w = weekWater(db, reviewWeekDates('2026-11-02', '2026-11-30'));
    expect(w.avgMl).toBe(1500);
    expect(w.daily).toEqual([2000, 1000, null, null, null, null, null]);
    expect(weekWater(db, [])).toEqual({ avgMl: null, daily: [] });
  });
});
