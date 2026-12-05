import { WEEK_AVERAGE_MIN_DAYS, weekAverage, weekAverageCopy, weekAverageWindow } from '../weekAverage';

const TODAY = '2026-11-28';
const meal = (localDate: string, calories: number | null) => ({ localDate, calories });

describe('weekAverage (weekly-budget.md K1)', () => {
  it('looks at the 7 days before today, today left out (across a month end too)', () => {
    expect(weekAverageWindow(TODAY)).toEqual({ from: '2026-11-21', to: '2026-11-27' });
    expect(weekAverageWindow('2026-12-03')).toEqual({ from: '2026-11-26', to: '2026-12-02' });
  });

  it('averages the logged days only; unlogged days are left out, never counted as zero', () => {
    const meals = [meal('2026-11-27', 1200), meal('2026-11-27', 400), meal('2026-11-25', 1700), meal('2026-11-22', 1500)];
    expect(weekAverage(TODAY, meals, [])).toEqual({ avgKcal: 1600, days: 3 });
  });

  it('leaves out today, days outside the window, days off and days with a meal still estimating', () => {
    const meals = [
      meal(TODAY, 3000),
      meal('2026-11-20', 3000),
      meal('2026-11-27', 1500),
      meal('2026-11-26', 1600),
      meal('2026-11-25', 1700),
      meal('2026-11-24', 900),
      meal('2026-11-23', 1400),
      meal('2026-11-23', null),
    ];
    expect(weekAverage(TODAY, meals, ['2026-11-24'])).toEqual({ avgKcal: 1600, days: 3 });
  });

  it(`no average with fewer than ${WEEK_AVERAGE_MIN_DAYS} counted days (the check-in's rule)`, () => {
    expect(weekAverage(TODAY, [meal('2026-11-27', 1500), meal('2026-11-26', 1600)], [])).toBeNull();
    expect(weekAverage(TODAY, [], [])).toBeNull();
  });

  it('rounds to whole kcal', () => {
    expect(weekAverage(TODAY, [meal('2026-11-27', 1500), meal('2026-11-26', 1500), meal('2026-11-25', 1501)], [])?.avgKcal).toBe(1500);
  });

  it('the copy never banks or earns (health-copy.md)', () => {
    const text = weekAverageCopy.line('1,640', 5, '1,650') + weekAverageCopy.a11y('1,640', 5, '1,650');
    expect(weekAverageCopy.line('1,640', 5, '1,650')).toBe('Past 7 days: 1,640 a day on average (5 logged days) · target 1,650');
    expect(text).not.toMatch(/save up|earn|cheat|make up|bank|left over/i);
  });
});
