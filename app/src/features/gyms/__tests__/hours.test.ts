/**
 * The weekly hours model and the "Open until" chip (task F1; phase 2 brief §1.6).
 * Hours are the gym's local wall-clock times; the chip reads the device's clock and zone.
 * Every "now" here is built from local fields, so the suite holds in any zone. The DST
 * cases need a real zone change and live in hours.dst.test.ts (`npm run test:tz`).
 */
import * as fc from 'fast-check';
import { WeeklyHours } from '@nokaru/shared';

import {
  addInterval,
  chipText,
  copyTo,
  dayState,
  formatTime,
  hoursChip,
  hoursForSave,
  isPastMidnight,
  nextInterval,
  removeInterval,
  setIntervalClose,
  mergePastMidnight,
  openPastMidnight,
  orderedDays,
  set24h,
  setDayState,
  TIME_STEPS,
  validateDay,
  validateHours,
  type DayKey,
  type Interval,
} from '../hours';

type Hours = NonNullable<WeeklyHours>;
const iv = (open: string, close: string): Interval => ({ open, close });
const ok = (r: ReturnType<typeof copyTo>): Hours => {
  if (!r.ok) throw new Error(`copy refused: ${r.error} on ${r.day}`);
  return r.hours;
};
/** 2026-11-30 is a Monday. */
const at = (day: DayKey, hhmm: string, seconds = 0) => {
  const offset = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 }[day];
  return new Date(2026, 10, 30 + offset, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)), seconds);
};

describe('day states', () => {
  it('a missing day is unknown, [] is closed, and null hours is unknown every day', () => {
    const h: Hours = { mon: [iv('06:00', '22:00')], tue: [] };
    expect(dayState(h, 'mon')).toBe('hours');
    expect(dayState(h, 'tue')).toBe('closed');
    expect(dayState(h, 'wed')).toBe('unknown');
    for (const d of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const) expect(dayState(null, d)).toBe('unknown');
  });

  it('setDayState closed stores [], unknown removes the day, and all-unknown stores null', () => {
    let h = setDayState(null, 'mon', 'closed');
    expect(h).toEqual({ mon: [] });
    h = setDayState(h, 'tue', 'hours');
    expect(h?.tue).toEqual([iv('06:00', '22:00')]);
    // Hours on a day that already has hours keep them.
    expect(setDayState({ tue: [iv('07:00', '09:00')] }, 'tue', 'hours')).toEqual({ tue: [iv('07:00', '09:00')] });
    h = setDayState(h, 'tue', 'unknown');
    expect(h).toEqual({ mon: [] });
    expect(h && 'tue' in h).toBe(false);
    expect(setDayState(h, 'mon', 'unknown')).toBeNull();
  });
});

describe('editing a day', () => {
  it('addInterval defaults to the previous close + 1 h for 4 h, clamped to 24:00, and stops at 3', () => {
    expect(addInterval([])).toEqual([iv('06:00', '22:00')]);
    expect(addInterval([iv('06:00', '12:00')])).toEqual([iv('06:00', '12:00'), iv('13:00', '17:00')]);
    expect(addInterval([iv('06:00', '21:30')])).toEqual([iv('06:00', '21:30'), iv('22:30', '24:00')]);
    const three = [iv('06:00', '08:00'), iv('09:00', '10:00'), iv('11:00', '12:00')];
    expect(addInterval(three)).toBe(three);
  });

  it('a day that runs to midnight gets the new interval before its first one, never 23:45–24:00', () => {
    // Free time before the first interval: up to 4 h, ending where it opens, listed before it.
    expect(addInterval([iv('06:00', '24:00')])).toEqual([iv('02:00', '06:00'), iv('06:00', '24:00')]);
    expect(addInterval([iv('03:00', '24:00')])).toEqual([iv('00:00', '03:00'), iv('03:00', '24:00')]);
    // Too late for "close + 1 h" counts the same way.
    expect(addInterval([iv('06:00', '23:00')])).toEqual([iv('02:00', '06:00'), iv('06:00', '23:00')]);
    // Yesterday's early part at 00:00: the first free gap instead, before the interval it precedes.
    expect(addInterval([iv('00:00', '02:00'), iv('06:00', '24:00')])).toEqual([iv('00:00', '02:00'), iv('02:00', '06:00'), iv('06:00', '24:00')]);
    for (const day of [[iv('06:00', '24:00')], [iv('00:00', '02:00'), iv('06:00', '24:00')], [iv('22:00', '24:00')]]) {
      expect(addInterval(day)).not.toContainEqual(iv('23:45', '24:00'));
    }
  });

  it('a new interval goes after the one that closes latest, not the last one listed', () => {
    expect(addInterval([iv('18:00', '20:00'), iv('06:00', '10:00')])).toEqual([iv('18:00', '20:00'), iv('06:00', '10:00'), iv('21:00', '24:00')]);
    expect(nextInterval([iv('12:00', '14:00'), iv('06:00', '08:00')])).toEqual({ index: 2, interval: iv('15:00', '19:00') });
  });

  it('a full day has no room: nextInterval is null and addInterval changes nothing', () => {
    for (const day of [[iv('00:00', '24:00')], [iv('00:00', '05:00'), iv('05:00', '24:00')], [iv('00:00', '05:00'), iv('05:10', '24:00')]]) {
      expect(nextInterval(day)).toBeNull();
      expect(addInterval(day)).toBe(day);
    }
  });

  it('adding hours on a past-midnight day keeps the toggle on its own interval', () => {
    const h: Hours = { fri: [iv('18:00', '24:00')], sat: [iv('00:00', '02:00'), iv('08:00', '20:00')] };
    expect(isPastMidnight(h, 'fri', 0)).toBe(true);
    const fri = addInterval(h.fri!);
    expect(fri).toEqual([iv('14:00', '18:00'), iv('18:00', '24:00')]);
    const after = { ...h, fri };
    expect(isPastMidnight(after, 'fri', 1)).toBe(true);
    expect(isPastMidnight(after, 'fri', 0)).toBe(false);
    // And turning it off joins the right one.
    expect(mergePastMidnight(after, 'fri')).toEqual({ fri: [iv('14:00', '18:00'), iv('18:00', '02:00')], sat: [iv('08:00', '20:00')] });
  });

  it('open past midnight splits into open–24:00 and tomorrow 00:00–close, prepended', () => {
    const h: Hours = { fri: [iv('06:00', '10:00'), iv('22:00', '02:00')], sat: [iv('08:00', '20:00')] };
    const r = openPastMidnight(h, 'fri', 1);
    expect(r).toEqual({
      ok: true,
      hours: { fri: [iv('06:00', '10:00'), iv('22:00', '24:00')], sat: [iv('00:00', '02:00'), iv('08:00', '20:00')] },
    });
    // Turning it off joins them again.
    expect(r.ok && mergePastMidnight(r.hours, 'fri')).toEqual(h);
    // Tomorrow unknown or closed becomes hours with just the early part.
    expect(openPastMidnight({ fri: [iv('22:00', '02:00')] }, 'fri', 0)).toEqual({
      ok: true,
      hours: { fri: [iv('22:00', '24:00')], sat: [iv('00:00', '02:00')] },
    });
  });

  it('open past midnight on an ordinary interval adds a short 00:00–02:00 tomorrow, never 00:00–23:00', () => {
    const r = openPastMidnight({ mon: [iv('18:00', '23:00')], tue: [iv('06:00', '22:00')] }, 'mon', 0);
    expect(r).toEqual({ ok: true, hours: { mon: [iv('18:00', '24:00')], tue: [iv('00:00', '02:00'), iv('06:00', '22:00')] } });
    expect(r.ok && r.hours.tue).not.toContainEqual(iv('00:00', '23:00'));
    // Tomorrow unknown: just the early part.
    expect(openPastMidnight({ mon: [iv('06:00', '22:00')] }, 'mon', 0)).toEqual({
      ok: true,
      hours: { mon: [iv('06:00', '24:00')], tue: [iv('00:00', '02:00')] },
    });
  });

  it('open past midnight is refused, changing nothing, when tomorrow\'s hours start too early', () => {
    // Tomorrow opens at 01:00: a 00:00–02:00 early part would overlap.
    const h: Hours = { mon: [iv('18:00', '23:00')], tue: [iv('01:00', '05:00')] };
    expect(openPastMidnight(h, 'mon', 0)).toEqual({ ok: false, error: 'overlap' });
    // The wrapped case too: 22:00–03:00 against a 02:00 opening.
    expect(openPastMidnight({ mon: [iv('22:00', '03:00')], tue: [iv('02:00', '05:00')] }, 'mon', 0)).toEqual({ ok: false, error: 'overlap' });
    // Touching is fine.
    expect(openPastMidnight({ mon: [iv('18:00', '23:00')], tue: [iv('02:00', '05:00')] }, 'mon', 0).ok).toBe(true);
    expect(h).toEqual({ mon: [iv('18:00', '23:00')], tue: [iv('01:00', '05:00')] });
  });

  it('moving a past-midnight close off 24:00 takes tomorrow\'s early part back', () => {
    const h: Hours = { fri: [iv('18:00', '24:00')], sat: [iv('00:00', '02:00'), iv('08:00', '20:00')] };
    expect(setIntervalClose(h, 'fri', 0, '23:45')).toEqual({ fri: [iv('18:00', '23:45')], sat: [iv('08:00', '20:00')] });
    // Only the early part: tomorrow goes back to unknown.
    expect(setIntervalClose({ fri: [iv('18:00', '24:00')], sat: [iv('00:00', '02:00')] }, 'fri', 0, '23:00')).toEqual({ fri: [iv('18:00', '23:00')] });
    // An ordinary close change leaves tomorrow alone.
    expect(setIntervalClose({ fri: [iv('06:00', '22:00')], sat: [iv('00:00', '02:00')] }, 'fri', 0, '21:00')).toEqual({
      fri: [iv('06:00', '21:00')],
      sat: [iv('00:00', '02:00')],
    });
    // Removing it takes the early part too.
    expect(removeInterval(h, 'fri', 0)).toEqual({ sat: [iv('08:00', '20:00')] });
  });

  it('open past midnight on Sunday prepends to Monday', () => {
    const r = openPastMidnight({ sun: [iv('20:00', '01:00')], mon: [] }, 'sun', 0);
    expect(r).toEqual({ ok: true, hours: { sun: [iv('20:00', '24:00')], mon: [iv('00:00', '01:00')] } });
  });

  it('open past midnight refuses a 4th interval tomorrow with hours.error.tooMany', () => {
    const tomorrow = [iv('06:00', '08:00'), iv('09:00', '10:00'), iv('11:00', '12:00')];
    const h: Hours = { mon: [iv('22:00', '02:00')], tue: tomorrow };
    expect(openPastMidnight(h, 'mon', 0)).toEqual({ ok: false, error: 'tooMany' });
  });

  it('copy to weekdays fills Mon–Fri from the first filled day; every day fills all 7', () => {
    const h: Hours = { tue: [iv('06:00', '22:00')], sat: [] };
    const w = ok(copyTo(h, 'tue', 'weekdays'));
    for (const d of ['mon', 'tue', 'wed', 'thu', 'fri'] as const) expect(w[d]).toEqual([iv('06:00', '22:00')]);
    expect(w.sat).toEqual([]);
    expect('sun' in w).toBe(false);
    // Copies, not shared arrays.
    expect(w.mon).not.toBe(w.tue);
    const all = ok(copyTo(h, 'tue', 'all'));
    for (const d of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const) expect(all[d]).toEqual([iv('06:00', '22:00')]);
  });

  it('copy to every day copies past-midnight hours whole: Saturday spills into Sunday and Sunday wraps to Monday', () => {
    const h: Hours = { fri: [iv('18:00', '24:00')], sat: [iv('00:00', '02:00'), iv('08:00', '20:00')] };
    const all = ok(copyTo(h, 'fri', 'all'));
    for (const d of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const) {
      expect([d, all[d]]).toEqual([d, [iv('00:00', '02:00'), iv('18:00', '24:00')]]);
      expect(isPastMidnight(all, d, 1)).toBe(true);
    }
    expect(WeeklyHours.safeParse(hoursForSave(all)).success).toBe(true);
  });

  it('copy to weekdays copies past-midnight hours whole and leaves the weekend\'s own hours', () => {
    const h: Hours = { fri: [iv('18:00', '24:00')], sat: [iv('00:00', '02:00'), iv('08:00', '20:00')], sun: [iv('10:00', '16:00')] };
    const w = ok(copyTo(h, 'fri', 'weekdays'));
    // Monday follows Sunday, which isn't copied to and has no hours past midnight.
    expect(w.mon).toEqual([iv('18:00', '24:00')]);
    for (const d of ['tue', 'wed', 'thu', 'fri'] as const) expect(w[d]).toEqual([iv('00:00', '02:00'), iv('18:00', '24:00')]);
    // Friday's early part on Saturday, with Saturday's own hours kept.
    expect(w.sat).toEqual([iv('00:00', '02:00'), iv('08:00', '20:00')]);
    expect(w.sun).toEqual([iv('10:00', '16:00')]);
  });

  it('copying an ordinary day removes the early parts the old hours left behind, and keeps one from a day not copied to', () => {
    // Sunday runs past midnight into Monday; Thursday ran past midnight into Friday.
    const h: Hours = {
      sun: [iv('20:00', '24:00')],
      mon: [iv('00:00', '01:00'), iv('06:00', '22:00')],
      thu: [iv('20:00', '24:00')],
      fri: [iv('00:00', '03:00')],
    };
    const w = ok(copyTo(h, 'mon', 'weekdays'));
    // Monday keeps Sunday's early part (Sunday isn't a weekday); the source's early part isn't copied.
    expect(w.mon).toEqual([iv('00:00', '01:00'), iv('06:00', '22:00')]);
    for (const d of ['tue', 'wed', 'thu', 'fri'] as const) expect(w[d]).toEqual([iv('06:00', '22:00')]);
    // Saturday was unknown and Friday doesn't run past midnight now: still unknown.
    expect('sat' in w).toBe(false);
    expect(w.sun).toEqual([iv('20:00', '24:00')]);
  });

  it('a copy that would overlap or make 4 sets of hours on a day changes nothing', () => {
    // Monday runs to midnight and into Tuesday until 07:00; Tuesday's own hours would start at 06:00.
    const h: Hours = { mon: [iv('06:00', '24:00')], tue: [iv('00:00', '07:00')] };
    expect(copyTo(h, 'mon', 'weekdays')).toEqual({ ok: false, error: 'overlap', day: 'tue' });
    const three: Hours = { mon: [iv('06:00', '08:00'), iv('10:00', '12:00'), iv('20:00', '24:00')], tue: [iv('00:00', '01:00')] };
    // Every day would get Sunday's early part plus 3 of its own; Monday is checked first.
    expect(copyTo(three, 'mon', 'all')).toEqual({ ok: false, error: 'tooMany', day: 'mon' });
    // The input is untouched.
    expect(h).toEqual({ mon: [iv('06:00', '24:00')], tue: [iv('00:00', '07:00')] });
  });

  it('24 hours stores 00:00–24:00', () => {
    expect(set24h(null, 'wed')).toEqual({ wed: [iv('00:00', '24:00')] });
    expect(set24h({ wed: [iv('06:00', '08:00'), iv('09:00', '10:00')] }, 'wed')).toEqual({ wed: [iv('00:00', '24:00')] });
  });

  it('validateDay flags order, overlap and more than 3', () => {
    expect(validateDay([iv('06:00', '22:00')])).toEqual([]);
    expect(validateDay([iv('22:00', '02:00')])).toEqual([{ index: 0, error: 'order' }]);
    expect(validateDay([iv('10:00', '10:00')])).toEqual([{ index: 0, error: 'order' }]);
    expect(validateDay([iv('06:00', '12:00'), iv('11:00', '14:00')])).toEqual([{ index: 1, error: 'overlap' }]);
    // Touching is fine (12:00 close, 12:00 open).
    expect(validateDay([iv('06:00', '12:00'), iv('12:00', '14:00')])).toEqual([]);
    // Out of order but apart is fine: Save sorts them.
    expect(validateDay([iv('18:00', '20:00'), iv('06:00', '10:00')])).toEqual([]);
    // The later-listed of the two is flagged (it's usually the one just added).
    expect(validateDay([iv('18:00', '20:00'), iv('06:00', '19:00')])).toEqual([{ index: 1, error: 'overlap' }]);
    expect(validateDay([iv('01:00', '02:00'), iv('03:00', '04:00'), iv('05:00', '06:00'), iv('07:00', '08:00')])).toEqual([
      { index: 3, error: 'tooMany' },
    ]);
  });

  it('every value the editor can save passes WeeklyHours (fast-check)', () => {
    const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
    const day = fc.constantFrom(...days);
    const opens = TIME_STEPS.filter((t) => t !== '24:00');
    const closes = TIME_STEPS.filter((t) => t !== '00:00');
    const op = fc.oneof(
      fc.record({ k: fc.constant('state' as const), d: day, s: fc.constantFrom('hours' as const, 'closed' as const, 'unknown' as const) }),
      fc.record({ k: fc.constant('add' as const), d: day }),
      fc.record({ k: fc.constant('24h' as const), d: day }),
      fc.record({ k: fc.constant('past' as const), d: day, i: fc.nat(3) }),
      fc.record({ k: fc.constant('merge' as const), d: day }),
      fc.record({ k: fc.constant('copy' as const), d: day, t: fc.constantFrom('weekdays' as const, 'all' as const) }),
      fc.record({ k: fc.constant('set' as const), d: day, i: fc.nat(3), open: fc.constantFrom(...opens), close: fc.constantFrom(...closes) }),
    );
    fc.assert(
      fc.property(fc.array(op, { maxLength: 30 }), (ops) => {
        let h = null as WeeklyHours | null;
        for (const o of ops) {
          if (o.k === 'state') h = setDayState(h, o.d, o.s);
          else if (o.k === '24h') h = set24h(h, o.d);
          else if (o.k === 'add') h = { ...(h ?? {}), [o.d]: addInterval(h?.[o.d] ?? []) };
          else if (o.k === 'copy') {
            const r = h ? copyTo(h, o.d, o.t) : null;
            if (r?.ok) h = r.hours;
          }
          else if (o.k === 'merge') h = h ? mergePastMidnight(h, o.d) : h;
          else if (o.k === 'past') {
            if (h?.[o.d]?.[o.i]) {
              const r = openPastMidnight(h, o.d, o.i);
              if (r.ok) h = r.hours;
            }
          } else {
            const cur = h;
            if (cur?.[o.d]?.[o.i]) {
              const list: Interval[] = [...cur[o.d]!];
              list[o.i] = iv(o.open, o.close);
              h = { ...cur, [o.d]: list };
            }
          }
        }
        if (validateHours(h).length === 0) expect(WeeklyHours.nullable().safeParse(hoursForSave(h)).success).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('days start on Monday, or on Sunday when the locale\'s first weekday is Sunday', () => {
    expect(orderedDays(1)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
    expect(orderedDays(7)).toEqual(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
    expect(orderedDays(6)).toEqual(['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri']);
  });

  it('TIME_STEPS are 15 minutes apart from 00:00 to 24:00', () => {
    expect(TIME_STEPS).toHaveLength(97);
    expect(TIME_STEPS.slice(0, 3)).toEqual(['00:00', '00:15', '00:30']);
    expect(TIME_STEPS[TIME_STEPS.length - 1]).toBe('24:00');
  });

  it('hoursForSave sorts each day and stores all-unknown as null', () => {
    expect(hoursForSave({ mon: [iv('18:00', '20:00'), iv('06:00', '10:00')] })).toEqual({ mon: [iv('06:00', '10:00'), iv('18:00', '20:00')] });
    expect(hoursForSave({})).toBeNull();
    expect(hoursForSave(null)).toBeNull();
  });
});

describe('the chip', () => {
  const weekday: Hours = { mon: [iv('06:00', '22:00')], tue: [iv('06:00', '12:00'), iv('16:00', '22:00')] };

  it('unknown today shows no chip', () => {
    expect(hoursChip(null, at('mon', '10:00'))).toBeNull();
    expect(hoursChip(weekday, at('wed', '10:00'))).toBeNull();
  });

  it('Open 24 hours only when open without a break for the whole next 24 hours', () => {
    expect(hoursChip({ mon: [iv('00:00', '24:00')], tue: [iv('00:00', '24:00')] }, at('mon', '03:00'))).toEqual({ key: 'hours.chip.24h' });
    // PM (QA): all of Monday, then Tuesday only to 2 am: the close is in view, so it's "Open until 2 am".
    expect(hoursChip({ mon: [iv('00:00', '24:00')], tue: [iv('00:00', '02:00')] }, at('mon', '03:00'))).toEqual({
      key: 'hours.chip.openUntil',
      time: '02:00',
    });
    expect(hoursChip({ mon: [iv('00:00', '24:00')], tue: [iv('00:00', '02:00')] }, at('mon', '23:30'))).toEqual({
      key: 'hours.chip.openUntil',
      time: '02:00',
    });
    // Exactly 24 hours ahead, unbroken: Mon 06:00 on to Tue 06:00.
    expect(hoursChip({ mon: [iv('06:00', '24:00')], tue: [iv('00:00', '06:00')] }, at('mon', '06:00'))).toEqual({ key: 'hours.chip.24h' });
    expect(hoursChip({ mon: [iv('06:00', '24:00')], tue: [iv('00:00', '06:00')] }, at('mon', '06:01'))).toEqual({
      key: 'hours.chip.openUntil',
      time: '06:00',
    });
    // Every day round the clock.
    const always = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [iv('00:00', '24:00')]]));
    expect(hoursChip(always, at('sun', '23:59'))).toEqual({ key: 'hours.chip.24h' });
  });

  it('00:00–24:00 with tomorrow closed or unknown counts down to midnight like any day', () => {
    for (const tue of [[], undefined]) {
      const h: Hours = tue ? { mon: [iv('00:00', '24:00')], tue } : { mon: [iv('00:00', '24:00')] };
      expect(hoursChip(h, at('mon', '10:00'))).toEqual({ key: 'hours.chip.openUntil', time: '24:00' });
      // PM (QA): that reads "Open until midnight", never "Open 24 hours" or "12 am".
      expect(chipText(hoursChip(h, at('mon', '10:00')), false)).toBe('Open until midnight');
      expect(chipText(hoursChip(h, at('mon', '10:00')), true)).toBe('Open until midnight');
      expect(hoursChip(h, at('mon', '23:30'))).toEqual({ key: 'hours.chip.closingSoon', n: 30 });
    }
    // Tomorrow opening later isn't a carry-on either.
    expect(hoursChip({ mon: [iv('00:00', '24:00')], tue: [iv('06:00', '22:00')] }, at('mon', '23:30'))).toEqual({
      key: 'hours.chip.closingSoon',
      n: 30,
    });
  });

  it('hours past midnight chain across several days: Mon 22:00 to Wed 02:00', () => {
    const h: Hours = { mon: [iv('22:00', '24:00')], tue: [iv('00:00', '24:00')], wed: [iv('00:00', '02:00')] };
    // 27 unbroken hours ahead on Monday night: Open 24 hours (PM, QA); from Tuesday 03:00, 23 left.
    expect(hoursChip(h, at('mon', '23:00'))).toEqual({ key: 'hours.chip.24h' });
    expect(hoursChip(h, at('tue', '03:00'))).toEqual({ key: 'hours.chip.openUntil', time: '02:00' });
    expect(formatTime('02:00', false)).toBe('2 am');
    // Wednesday itself counts down.
    expect(hoursChip(h, at('wed', '01:30'))).toEqual({ key: 'hours.chip.closingSoon', n: 30 });
  });

  it('61 min before close is Open until {time}', () => {
    expect(hoursChip(weekday, at('mon', '20:59'))).toEqual({ key: 'hours.chip.openUntil', time: '22:00' });
  });

  it('exactly 60 min before close is Closes in 60 min', () => {
    expect(hoursChip(weekday, at('mon', '21:00'))).toEqual({ key: 'hours.chip.closingSoon', n: 60 });
    expect(hoursChip(weekday, at('mon', '21:45'))).toEqual({ key: 'hours.chip.closingSoon', n: 15 });
  });

  it('closed now and opening later today is Opens at {time}', () => {
    expect(hoursChip(weekday, at('mon', '05:00'))).toEqual({ key: 'hours.chip.opensAt', time: '06:00' });
    expect(hoursChip(weekday, at('tue', '13:00'))).toEqual({ key: 'hours.chip.opensAt', time: '16:00' });
    // The close minute itself is closed.
    expect(hoursChip(weekday, at('tue', '12:00'))).toEqual({ key: 'hours.chip.opensAt', time: '16:00' });
  });

  it('after the last interval is Closed today', () => {
    expect(hoursChip(weekday, at('mon', '22:00'))).toEqual({ key: 'hours.chip.closedToday' });
    expect(hoursChip(weekday, at('tue', '23:00'))).toEqual({ key: 'hours.chip.closedToday' });
  });

  it('[] is Closed today', () => {
    expect(hoursChip({ sun: [] }, at('sun', '10:00'))).toEqual({ key: 'hours.chip.closedToday' });
  });

  it('22:00–24:00 then tomorrow 00:00–02:00 at 23:30 is Open until 2 am', () => {
    const h: Hours = { fri: [iv('22:00', '24:00')], sat: [iv('00:00', '02:00'), iv('08:00', '20:00')] };
    const chip = hoursChip(h, at('fri', '23:30'));
    expect(chip).toEqual({ key: 'hours.chip.openUntil', time: '02:00' });
    expect(formatTime('02:00', false)).toBe('2 am');
    // Sunday into Monday too, and 61 minutes before the real close.
    expect(hoursChip({ sun: [iv('22:00', '24:00')], mon: [iv('00:00', '01:00')] }, at('sun', '23:59'))).toEqual({
      key: 'hours.chip.openUntil',
      time: '01:00',
    });
    // And the early part is just today's own interval, seen from after midnight.
    expect(hoursChip(h, at('sat', '01:30'))).toEqual({ key: 'hours.chip.closingSoon', n: 30 });
  });

  it('at 23:59 with a 24:00 close and nothing tomorrow is Closes in 1 min', () => {
    expect(hoursChip({ mon: [iv('18:00', '24:00')] }, at('mon', '23:59'))).toEqual({ key: 'hours.chip.closingSoon', n: 1 });
    // Part of a minute left still says 1.
    expect(hoursChip({ mon: [iv('18:00', '24:00')] }, at('mon', '23:59', 30))).toEqual({ key: 'hours.chip.closingSoon', n: 1 });
    // Tomorrow closed or unknown doesn't extend it either.
    expect(hoursChip({ mon: [iv('18:00', '24:00')], tue: [] }, at('mon', '23:59'))).toEqual({ key: 'hours.chip.closingSoon', n: 1 });
  });

  it('times follow the locale\'s 12- or 24-hour clock', () => {
    expect(formatTime('22:00', false)).toBe('10 pm');
    expect(formatTime('06:30', false)).toBe('6:30 am');
    expect(formatTime('12:00', false)).toBe('12 pm');
    expect(formatTime('00:00', false)).toBe('12 am');
    expect(formatTime('24:00', false)).toBe('12 am');
    expect(formatTime('22:00', true)).toBe('22:00');
    expect(formatTime('06:30', true)).toBe('06:30');
    expect(formatTime('24:00', true)).toBe('24:00');
    // The editor's full form keeps the minutes ("6:00 am – 10:00 pm", brief §1.6).
    expect(formatTime('06:00', false, true)).toBe('6:00 am');
    expect(formatTime('22:00', true, true)).toBe('22:00');
  });
  // The DST cases need the device zone to be New York: hours.dst.test.ts, run by `npm run test:tz`.
});
