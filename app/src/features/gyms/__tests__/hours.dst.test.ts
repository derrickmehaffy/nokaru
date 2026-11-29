/**
 * The hours chip across DST changes (task F1; phase 2 brief §1.6). These need the process
 * zone to really be New York, which Jest can't change from inside a test (process.env.TZ
 * set in a test doesn't reach Date). Run them with `npm run test:tz` (TZ=America/New_York);
 * CI runs that as its own step. Under any other zone the suite skips itself.
 */
import type { WeeklyHours } from '@nokaru/shared';

import { hoursChip, type Interval } from '../hours';

type Hours = NonNullable<WeeklyHours>;
const iv = (open: string, close: string): Interval => ({ open, close });

/** New York's 2026 offsets: EST in January, EDT after 2026-03-08 02:00, EST after 2026-11-01 02:00. */
const inNewYork =
  new Date(2026, 0, 15, 12).getTimezoneOffset() === 300 &&
  new Date(2026, 2, 8, 12).getTimezoneOffset() === 240 &&
  new Date(2026, 2, 8, 1, 30).getTimezoneOffset() === 300 &&
  new Date(2026, 10, 1, 12).getTimezoneOffset() === 300;

const suite = inNewYork ? describe : describe.skip;

suite('the hours chip across a DST change (America/New_York)', () => {
  it('spring forward counts real minutes: 01:30 to a 03:00 close is 30 min', () => {
    // 2026-03-08 is a Sunday; 02:00 jumps to 03:00.
    const now = new Date(2026, 2, 8, 1, 30);
    expect(hoursChip({ sun: [iv('00:00', '03:00')] }, now)).toEqual({ key: 'hours.chip.closingSoon', n: 30 });
  });

  it('fall back counts real minutes: the first 01:15 to a 02:00 close is 105 min', () => {
    // 2026-11-01 is a Sunday; 02:00 falls back to 01:00. new Date picks the first 01:15.
    const now = new Date(2026, 10, 1, 1, 15);
    expect(hoursChip({ sun: [iv('00:00', '02:00')] }, now)).toEqual({ key: 'hours.chip.openUntil', time: '02:00' });
  });

  it('fall back: at the second 01:15, a 01:30 close (its first occurrence is behind us) uses the wall clock, 15 min', () => {
    const first = new Date(2026, 10, 1, 1, 15);
    const second = new Date(first.getTime() + 60 * 60_000);
    expect([second.getHours(), second.getMinutes()]).toEqual([1, 15]);
    expect(hoursChip({ sun: [iv('00:00', '01:30')] }, second)).toEqual({ key: 'hours.chip.closingSoon', n: 15 });
    // At the first 01:15 it's the plain real count.
    expect(hoursChip({ sun: [iv('00:00', '01:30')] }, first)).toEqual({ key: 'hours.chip.closingSoon', n: 15 });
  });

  it('spring forward: a close inside the skipped hour (02:30) still reads open, counting up to an hour long', () => {
    // 02:30 doesn't exist that night; Date makes it 03:30 EDT, an hour after 01:30 EST.
    expect(hoursChip({ sun: [iv('00:00', '02:30')] }, new Date(2026, 2, 8, 1, 30))).toEqual({ key: 'hours.chip.closingSoon', n: 60 });
  });

  it('a past-midnight close on the night the clocks change still reads the next day', () => {
    // Saturday 2026-03-07 23:30, open until Sunday 03:00: 3 h 30 by the wall, 2 h 30 for real.
    const h: Hours = { sat: [iv('20:00', '24:00')], sun: [iv('00:00', '03:00')] };
    expect(hoursChip(h, new Date(2026, 2, 7, 23, 30))).toEqual({ key: 'hours.chip.openUntil', time: '03:00' });
    // 01:15 is 105 min before 03:00 by the wall, but only 45 for real.
    expect(hoursChip(h, new Date(2026, 2, 8, 1, 15))).toEqual({ key: 'hours.chip.closingSoon', n: 45 });
  });
});

if (!inNewYork) {
  describe('the hours chip across a DST change', () => {
    it.skip('skipped: the process zone isn\'t America/New_York. Run `npm run test:tz` (TZ=America/New_York).', () => undefined);
  });
}
