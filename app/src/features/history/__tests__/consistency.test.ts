/**
 * The consistency calendar's pure parts (design 2026-12-02): the grid, the marks, what's shown, the
 * spoken labels and the one neutral fact line. A record, not a score: no streak or guilt words.
 */
import { consistencyCopy, dayLabel, factLine, marksOn, monthGrid, monthSpan, monthTitle, shiftMonth, shownDay } from '../consistency';
import type { DayMarks } from '../queries';

const marks = (over: Partial<Record<keyof DayMarks, string[]>> = {}): DayMarks => ({
  workouts: new Set(over.workouts ?? []),
  activities: new Set(over.activities ?? []),
  food: new Set(over.food ?? []),
  checkIns: new Set(over.checkIns ?? []),
  dayOffs: new Set(over.dayOffs ?? []),
  breaks: new Set(over.breaks ?? []),
});

describe('planned breaks (pauses.md §3c)', () => {
  it('a break day is a soft "planned break" mark, spoken last, never "missed"', () => {
    const m = marks({ breaks: ['2026-12-08'], food: ['2026-12-08'] });
    expect(marksOn('2026-12-08', m)).toEqual(['food', 'break']);
    expect(dayLabel('2026-12-08', marksOn('2026-12-08', m))).toBe('Tuesday, December 8: food logged, planned break');
  });

  it("the month's fact line leaves break days out of its counts", () => {
    const m = marks({ food: ['2026-12-01', '2026-12-02', '2026-12-08'], workouts: ['2026-12-08'], breaks: ['2026-12-08'] });
    expect(factLine('2026-12', m, () => true)).toBe('December: food logged on 2 days');
  });
});

describe('the grid', () => {
  it('Monday first, padded, whole weeks', () => {
    const g = monthGrid('2026-12'); // Dec 1 2026 is a Tuesday
    expect(g[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(g.flat().filter(Boolean)).toHaveLength(31);
    expect(g.at(-1)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null, null]);
  });

  it('months: span, title, shifting across years', () => {
    expect(monthSpan('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthSpan('2028-02').to).toBe('2028-02-29');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(monthTitle('2026-12')).toBe('December 2026');
  });

  it('shown: from the start date to today; never the future', () => {
    expect(shownDay('2026-12-02', '2026-12-02', '2026-11-28')).toBe(true);
    expect(shownDay('2026-12-03', '2026-12-02', '2026-11-28')).toBe(false);
    expect(shownDay('2026-11-27', '2026-12-02', '2026-11-28')).toBe(false);
    expect(shownDay('2026-11-27', '2026-12-02', null)).toBe(true);
  });
});

describe('marks and labels', () => {
  const m = marks({ workouts: ['2026-12-02'], activities: ['2026-12-02', '2026-12-03'], food: ['2026-12-02'], checkIns: ['2026-11-30'], dayOffs: ['2026-12-04'] });

  it('each source its own mark, in a fixed order', () => {
    expect(marksOn('2026-12-02', m)).toEqual(['workout', 'activity', 'food']);
    expect(marksOn('2026-11-30', m)).toEqual(['checkIn']);
    expect(marksOn('2026-12-04', m)).toEqual(['dayOff']);
    expect(marksOn('2026-12-05', m)).toEqual([]);
  });

  it('spoken: the date and what happened; an empty day is its date alone', () => {
    expect(dayLabel('2026-12-02', marksOn('2026-12-02', m))).toBe('Wednesday, December 2: workout, activity, food logged');
    expect(dayLabel('2026-12-04', ['dayOff'])).toBe('Friday, December 4: day off');
    expect(dayLabel('2026-12-05', [])).toBe('Saturday, December 5');
  });

  it('one neutral fact line, counting shown days only; nothing to say: no line', () => {
    const shown = (d: string) => d <= '2026-12-03';
    expect(factLine('2026-12', m, shown)).toBe('December: workouts on 2 days · food logged on 1 day');
    expect(factLine('2026-12', marks(), shown)).toBeNull();
    expect(factLine('2026-12', marks({ food: ['2026-11-30'] }), () => true)).toBeNull(); // another month's day
  });
});

it('a record, not a score: no streak, miss or guilt words anywhere in the copy (PM)', () => {
  const m = marks({ workouts: ['2026-12-02'], food: ['2026-12-02', '2026-12-03'] });
  const texts = [JSON.stringify(consistencyCopy), factLine('2026-12', m, () => true), dayLabel('2026-12-05', []), dayLabel('2026-12-02', ['workout'])].join(' ');
  expect(texts).not.toMatch(/streak|missed|miss\b|in a row|only|should|again|keep it up|goal|behind|nothing|chain|vs\.?|last month|better|worse/i);
});
