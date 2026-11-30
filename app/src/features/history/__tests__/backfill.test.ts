/**
 * Backfill times: a past day's meal or weigh-in is stamped at a fixed local time of that day in
 * the profile's zone, so its localDate is that date exactly, DST included.
 */
import { localDateOf } from '@nokaru/shared';

import { BACKFILL_TIME, backfillMealAt, backfillWeighInAt, fallsOn, WEIGH_IN_TIME, zonedInstant } from '../backfill';

const wall = (at: number, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));

describe('zonedInstant', () => {
  it.each([
    ['UTC', '2026-11-25', '08:00', '2026-11-25T08:00:00.000Z'],
    ['America/Los_Angeles', '2026-11-25', '08:00', '2026-11-25T16:00:00.000Z'],
    ['America/New_York', '2026-11-25', '18:30', '2026-11-25T23:30:00.000Z'],
    // Auckland in summer (NZDT, UTC+13): the instant is the day before in UTC
    ['Pacific/Auckland', '2026-11-25', '07:00', '2026-11-24T18:00:00.000Z'],
    ['Pacific/Auckland', '2026-06-25', '07:00', '2026-06-24T19:00:00.000Z'],
  ])('%s %s %s → %s', (tz, date, hhmm, iso) => {
    expect(new Date(zonedInstant(date, hhmm, tz)).toISOString()).toBe(iso);
  });

  it('keeps the wall time on both sides of a DST change (New York, Mar 8 and Nov 1, 2026)', () => {
    for (const date of ['2026-03-07', '2026-03-08', '2026-03-09', '2026-10-31', '2026-11-01', '2026-11-02']) {
      expect(wall(zonedInstant(date, '08:00', 'America/New_York'), 'America/New_York')).toBe('08:00');
    }
  });

  it('a time in the spring-forward gap lands just after it, on the same date', () => {
    // New York skips 02:00–03:00 on Mar 8, 2026; Auckland skips 02:00–03:00 on Sep 27, 2026
    for (const [tz, date] of [
      ['America/New_York', '2026-03-08'],
      ['Pacific/Auckland', '2026-09-27'],
    ]) {
      const at = zonedInstant(date, '02:30', tz);
      expect(localDateOf(new Date(at), tz)).toBe(date);
      expect(wall(at, tz)).toBe('03:30');
    }
  });

  it('a repeated hour (fall back) picks one of its two instants, on the same date', () => {
    const at = zonedInstant('2026-11-01', '01:30', 'America/New_York');
    expect(wall(at, 'America/New_York')).toBe('01:30');
    expect(localDateOf(new Date(at), 'America/New_York')).toBe('2026-11-01');
  });
});

describe('backfill stamps', () => {
  const zones = ['UTC', 'America/Los_Angeles', 'America/New_York', 'Pacific/Auckland', 'Asia/Kolkata', 'Pacific/Kiritimati'];
  const dates = ['2026-01-01', '2026-03-08', '2026-09-27', '2026-11-01', '2026-11-25', '2026-12-31'];

  it('every slot and the weigh-in fall on the date in every zone', () => {
    for (const tz of zones) {
      for (const date of dates) {
        for (const slot of ['breakfast', 'lunch', 'snack', 'dinner'] as const) {
          const at = backfillMealAt(date, slot, tz);
          expect([tz, date, slot, fallsOn(at, date, tz)]).toEqual([tz, date, slot, true]);
          expect(wall(at, tz)).toBe(BACKFILL_TIME[slot]);
        }
        expect(fallsOn(backfillWeighInAt(date, tz), date, tz)).toBe(true);
        expect(wall(backfillWeighInAt(date, tz), tz)).toBe(WEIGH_IN_TIME);
      }
    }
  });

  it('uses the plan times: 08:00, 12:30, 15:30, 18:30 and 07:00', () => {
    expect(BACKFILL_TIME).toEqual({ breakfast: '08:00', lunch: '12:30', snack: '15:30', dinner: '18:30' });
    expect(WEIGH_IN_TIME).toBe('07:00');
  });
});
