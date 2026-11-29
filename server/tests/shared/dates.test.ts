import { defaultSlot, localDateOf } from '../../src/shared/dates';

describe('localDateOf', () => {
  it('late evening in Chicago is still the previous UTC day', () => {
    expect(localDateOf(new Date('2026-11-29T05:45:00Z'), 'America/Chicago')).toBe('2026-11-28');
  });

  it('the same instant in Auckland is the next day', () => {
    expect(localDateOf(new Date('2026-11-29T05:45:00Z'), 'Pacific/Auckland')).toBe('2026-11-29');
  });

  it('23:45 on the day DST ends in Chicago maps to that date', () => {
    // 2026-11-01 is the first Sunday of November: CDT ends, 23:45 CST = 05:45Z next day
    expect(localDateOf(new Date('2026-11-02T05:45:00Z'), 'America/Chicago')).toBe('2026-11-01');
  });

  it('23:45 on the day DST ends in Auckland maps to that date', () => {
    // NZDT ends 2026-04-05 03:00 local; 23:45 NZST (UTC+12) = 11:45Z
    expect(localDateOf(new Date('2026-04-05T11:45:00Z'), 'Pacific/Auckland')).toBe('2026-04-05');
  });

  it('UTC is UTC', () => {
    expect(localDateOf(new Date('2026-11-28T23:45:00Z'), 'UTC')).toBe('2026-11-28');
    expect(localDateOf(new Date('2026-11-29T00:00:00Z'), 'UTC')).toBe('2026-11-29');
  });

  it('does not depend on the process timezone', () => {
    // TZ is varied by npm run test:tz; the answer must not move
    expect(localDateOf(new Date('2026-03-08T07:59:00Z'), 'America/Chicago')).toBe('2026-03-08');
  });
});

describe('defaultSlot', () => {
  const at = (hhmm: string, tz: string, offset: string) => new Date(`2026-11-28T${hhmm}:00${offset}`);

  it.each([
    ['10:29', 'breakfast'],
    ['10:30', 'lunch'],
    ['14:59', 'lunch'],
    ['15:00', 'dinner'],
    ['20:59', 'dinner'],
    ['21:00', 'snack'],
    ['00:00', 'breakfast'],
    ['23:59', 'snack'],
  ])('%s local in UTC → %s', (hhmm, slot) => {
    expect(defaultSlot(at(hhmm, 'UTC', 'Z'), 'UTC')).toBe(slot);
  });

  it.each([
    ['10:29', 'breakfast'],
    ['10:30', 'lunch'],
    ['14:59', 'lunch'],
    ['15:00', 'dinner'],
    ['20:59', 'dinner'],
    ['21:00', 'snack'],
  ])('%s local in Chicago (CST) → %s', (hhmm, slot) => {
    expect(defaultSlot(at(hhmm, 'America/Chicago', '-06:00'), 'America/Chicago')).toBe(slot);
  });

  it('uses the given timezone, not the device clock', () => {
    // 20:30 in Chicago is 15:30 the next day in Auckland
    const d = new Date('2026-11-29T02:30:00Z');
    expect(defaultSlot(d, 'America/Chicago')).toBe('dinner');
    expect(defaultSlot(d, 'Pacific/Auckland')).toBe('dinner');
    expect(defaultSlot(new Date('2026-11-29T03:30:00Z'), 'America/Chicago')).toBe('snack');
  });
});
