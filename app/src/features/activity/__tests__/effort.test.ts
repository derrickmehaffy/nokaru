/**
 * Session effort's pure parts (P13): the PM's four chips, an activity's feel shown as 3 / 5 / 7, the
 * weekly sums by kind, and the comparison with the user's own last four weeks. No ratios, risk or
 * targets in the copy.
 */
import { chipFor, EFFORT_CHIPS, effortCopy, effortWeeks, kindOf, lastWeekVsUsual, mondayOf, shownEffort, type EffortSession } from '../effort';

const s = (over: Partial<EffortSession>): EffortSession => ({ localDate: '2026-12-02', minutes: 40, kind: 'activity', type: 'run', effort: null, ...over });

describe('the scale', () => {
  it('four chips: Easy 3, OK 5, Hard 7, Very hard 9 (the PM)', () => {
    expect(EFFORT_CHIPS.map((c) => [c.label, c.value])).toEqual([
      ['Easy', 3],
      ['OK', 5],
      ['Hard', 7],
      ['Very hard', 9],
    ]);
  });

  it('a stored rating selects the nearest chip; nothing for no rating or an impossible one', () => {
    expect(chipFor(7)).toBe('hard');
    expect(chipFor(10)).toBe('veryHard');
    expect(chipFor(0)).toBe('easy');
    expect(chipFor(6)).toBe('ok'); // a tie goes to the lighter chip
    expect(chipFor(null)).toBeNull();
    expect(chipFor(11)).toBeNull();
  });

  it('an unrated activity shows its feel as 3 / 5 / 7, marked as such; a rating wins', () => {
    expect(shownEffort({ feel: 'hard' })).toEqual({ value: 7, fromFeel: true });
    expect(shownEffort({ effort: 9, feel: 'easy' })).toEqual({ value: 9, fromFeel: false });
    expect(shownEffort({ effort: 0 })).toEqual({ value: 0, fromFeel: false }); // 0 is a rating, not "unrated"
    expect(shownEffort({})).toBeNull();
  });
});

describe('the week', () => {
  it('kinds: gym is strength; a walk or hike under Hard is easy movement; the rest is cardio', () => {
    expect(kindOf(s({ kind: 'gym', type: null }))).toBe('strength');
    expect(kindOf(s({ type: 'walk' }))).toBe('easy');
    expect(kindOf(s({ type: 'walk', effort: 7 }))).toBe('cardio');
    expect(kindOf(s({ type: 'hike', feel: 'hard' }))).toBe('cardio');
    expect(kindOf(s({ type: 'ride', effort: 3 }))).toBe('cardio');
  });

  it('Monday first; six weeks ending with this one; minutes by kind; effort × minutes over rated sessions', () => {
    expect(mondayOf('2026-12-02')).toBe('2026-11-30');
    expect(mondayOf('2026-11-30')).toBe('2026-11-30');
    const weeks = effortWeeks(
      [s({ kind: 'gym', type: null, minutes: 50, effort: 7 }), s({ type: 'walk', minutes: 30 }), s({ type: 'run', minutes: 20.4, feel: 'ok' }), s({ localDate: '2026-12-09', minutes: 10, effort: 5 })],
      '2026-12-03',
    );
    expect(weeks.map((w) => w.weekOf)).toEqual(['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(weeks[5]).toEqual({ weekOf: '2026-11-30', minutes: { strength: 50, cardio: 20, easy: 30 }, total: 7 * 50 + 5 * 20, rated: 2 });
  });
});

describe('last week against your usual', () => {
  const week = (weekOf: string, total: number, rated = 1) => ({ weekOf, minutes: { strength: 0, cardio: 0, easy: 0 }, total, rated });
  const base = [week('a', 1000), week('b', 1000), week('c', 1000), week('d', 1000)];

  it('lighter under 80%, heavier over 120%, else about; the week in progress never counts', () => {
    expect(lastWeekVsUsual([...base, week('last', 700), week('now', 0)])).toBe('lighter');
    expect(lastWeekVsUsual([...base, week('last', 1300), week('now', 99999)])).toBe('heavier');
    expect(lastWeekVsUsual([...base, week('last', 1000), week('now', 0)])).toBe('about');
  });

  it('fewer than 2 rated weeks before it, or nothing rated last week: no comparison', () => {
    expect(lastWeekVsUsual([week('a', 0, 0), week('b', 0, 0), week('c', 0, 0), week('d', 1000), week('last', 500), week('now', 0)])).toBeNull();
    expect(lastWeekVsUsual([...base, week('last', 0, 0), week('now', 0)])).toBeNull();
  });
});

it('never: risk, overtraining, strain, recovery scores, ratios or targets (contract §5)', () => {
  expect(JSON.stringify(effortCopy) + EFFORT_CHIPS.map((c) => c.label).join(' ')).not.toMatch(/injur|overtrain|strain|recover|danger|ratio|target|goal|risk|should|too much|too little/i);
});
