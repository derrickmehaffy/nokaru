import { stepsChangeOf } from '../../src/lib/profile';
import { mondayOf } from '../../src/shared/dates';

describe('mondayOf', () => {
  it.each([
    ['2026-11-30', '2026-11-30'], // a Monday
    ['2026-12-06', '2026-11-30'], // its Sunday
    ['2026-12-01', '2026-11-30'],
    ['2027-01-01', '2026-12-28'], // across a year
    ['2028-03-01', '2028-02-28'], // across a leap February
  ])('%s → %s', (date, monday) => {
    expect(mondayOf(date)).toBe(monday);
  });
});

describe('stepsChangeOf', () => {
  // Sunday 2026-12-06 23:30 in Chicago is Monday 2026-12-07 05:30 UTC
  const now = new Date('2026-12-07T05:30:00Z');

  it('a change of an existing target: the Monday of this week in the profile time zone', () => {
    expect(stepsChangeOf({ stepsTarget: 6600, timezone: 'America/Chicago' }, { stepsTarget: 7600 }, now)).toEqual({ stepsChangedWeekOf: '2026-11-30' });
    expect(stepsChangeOf({ stepsTarget: 6600, timezone: 'UTC' }, { stepsTarget: 7600 }, now)).toEqual({ stepsChangedWeekOf: '2026-12-07' });
    // A time zone in the same write wins over the stored one
    expect(stepsChangeOf({ stepsTarget: 6600, timezone: 'UTC' }, { stepsTarget: 7600, timezone: 'America/Chicago' }, now)).toEqual({ stepsChangedWeekOf: '2026-11-30' });
    expect(stepsChangeOf({ stepsTarget: 6600, timezone: 'UTC' }, { stepsTarget: null }, now)).toEqual({ stepsChangedWeekOf: '2026-12-07' });
  });

  it('not a change: the first target, the same value, or no stepsTarget in the write', () => {
    expect(stepsChangeOf({ stepsTarget: null }, { stepsTarget: 8000 }, now)).toEqual({});
    expect(stepsChangeOf(null, { stepsTarget: 8000 }, now)).toEqual({});
    expect(stepsChangeOf({ stepsTarget: 8000 }, { stepsTarget: 8000 }, now)).toEqual({});
    expect(stepsChangeOf({ stepsTarget: 8000 }, {}, now)).toEqual({});
  });
});
