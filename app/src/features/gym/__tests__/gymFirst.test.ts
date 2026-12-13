import { gymFirst, weekdayOf } from '../gymFirst';

const base = { open: false, gymDay: true, cleared: true, dayOff: false, doneToday: false };

describe('gymFirst (UI/UX deep dive #1)', () => {
  it('a gym day, cleared, nothing done yet: first', () => {
    expect(gymFirst(base)).toBe(true);
  });

  it.each([
    ['not a gym day', { gymDay: false }],
    ['before the readiness check', { cleared: false }],
    ['a day off', { dayOff: true }],
    ["after today's session", { doneToday: true }],
  ])('%s: not first', (_name, patch) => {
    expect(gymFirst({ ...base, ...patch })).toBe(false);
  });

  it('a session in progress: first on any day, even a day off', () => {
    expect(gymFirst({ open: true, gymDay: false, cleared: false, dayOff: true, doneToday: true })).toBe(true);
  });
});

describe('weekdayOf', () => {
  it.each([
    ['2026-12-06', 0],
    ['2026-12-07', 1],
    ['2026-11-28', 6],
  ])('%s is %i, in every zone', (date, day) => {
    expect(weekdayOf(date)).toBe(day);
  });
});
