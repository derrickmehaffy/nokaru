/**
 * The check-in's sleep line maths (P7 PR 2, design §4): shown from 4 of 7 nights; the average;
 * "in bed" when any night was unstaged; bedtime within ±45 minutes of the week's median start,
 * counted from 18:00 so midnight doesn't split nights.
 */
import { bedtimeMinutes, hoursMinutes, sleepWeek, type NightLite } from '../sleepWeek';

const TZ = 'America/Chicago';
const DATES = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'];
/** A night waking on `date`, started at `bed` local time (HH:MM, the evening before when ≥ 18:00). */
function n(date: string, minutes: number, bed = '23:00', staged = true): NightLite {
  const prev = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const day = Number(bed.slice(0, 2)) >= 18 ? prev : date;
  return { localDate: date, minutesAsleep: minutes, sleepStart: new Date(Date.parse(`${day}T${bed}:00-06:00`)).toISOString(), staged, timeZone: TZ };
}

it('fewer than 4 of 7 nights: no line', () => {
  expect(sleepWeek(DATES, [n('2026-11-23', 420), n('2026-11-24', 420), n('2026-11-25', 420)])).toBeNull();
});

it('the average, nights recorded, and a 7-day series with gaps', () => {
  const w = sleepWeek(DATES, [n('2026-11-23', 400), n('2026-11-24', 430), n('2026-11-26', 440), n('2026-11-28', 430), n('2026-11-29', 425)]);
  expect(w).toMatchObject({ recorded: 5, avgMinutes: 425, inBed: false, perDay: [400, 430, null, 440, null, 430, 425] });
  expect(hoursMinutes(425)).toBe('7 h 05 m');
  expect(hoursMinutes(60)).toBe('1 h 00 m');
});

it('nights outside the week never count', () => {
  expect(sleepWeek(DATES, [n('2026-11-22', 400), n('2026-11-30', 400), n('2026-11-23', 400), n('2026-11-24', 400), n('2026-11-25', 400)])).toBeNull();
});

it('any unstaged night makes the week "in bed"', () => {
  const w = sleepWeek(DATES, [n('2026-11-23', 420), n('2026-11-24', 420), n('2026-11-25', 420), n('2026-11-26', 450, '23:00', false)]);
  expect(w?.inBed).toBe(true);
});

it('bedtime within ±45 minutes of the median, across midnight', () => {
  // 23:30, 00:10, 23:50, 00:15 and 02:00: median 00:10; within ±45: 23:30, 00:10, 23:50, 00:15
  const w = sleepWeek(DATES, [n('2026-11-23', 420, '23:30'), n('2026-11-24', 420, '00:10'), n('2026-11-25', 420, '23:50'), n('2026-11-26', 420, '00:15'), n('2026-11-27', 300, '02:00')]);
  expect(w?.nearUsualBedtime).toBe(4);
  expect(bedtimeMinutes('2026-11-24T06:10:00.000Z', TZ)).toBe(370); // 00:10 is 6 h 10 m after 18:00
});

it('a night without a start, or with a zone the device does not know, leaves the bedtime count out', () => {
  const nights = [n('2026-11-23', 420), n('2026-11-24', 420), n('2026-11-25', 420), { ...n('2026-11-26', 420), sleepStart: null }, { ...n('2026-11-27', 420), timeZone: 'Not/AZone' }];
  expect(sleepWeek(DATES, nights)).toMatchObject({ recorded: 5, nearUsualBedtime: 3 });
});
