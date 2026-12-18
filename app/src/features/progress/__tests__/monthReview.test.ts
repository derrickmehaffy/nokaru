/**
 * Month in review, the pure part (review-share-sleep-media.md §1): what each line counts, what's
 * left out, the words, and when the top card is due. Synthetic data.
 */
import { monthReview, reviewLines, topReviewMonth, type MonthReview } from '../monthReview';

const all = () => true;
const names: Record<string, string> = { 'leg-press': 'Leg press', 'seated-row': 'Seated row', 'chest-press': 'Chest press', 'lat-pulldown': 'Lat pulldown' };
const nameOf = (id: string) => names[id] ?? id;
const NONE: MonthReview = { month: '2026-11', workoutDays: null, bests: null, trendChangeKg: null };

describe('monthReview', () => {
  it('workout days: the month’s days with a workout or an activity, once each, in range only', () => {
    const r = monthReview({
      month: '2026-11',
      moveDays: ['2026-10-31', '2026-11-02', '2026-11-02', '2026-11-05', '2026-11-20', '2026-12-01'],
      bests: [],
      trend: [],
      inRange: (d) => d >= '2026-11-03',
    });
    expect(r.workoutDays).toBe(2);
    expect(monthReview({ month: '2026-11', moveDays: ['2026-10-31'], bests: [], trend: [], inRange: all }).workoutDays).toBeNull();
  });

  it('personal bests: one per session and exercise, names once each in date order, the month only', () => {
    const r = monthReview({
      month: '2026-11',
      moveDays: [],
      bests: [
        { localDate: '2026-11-20', exerciseIds: ['leg-press'] },
        { localDate: '2026-11-04', exerciseIds: ['seated-row', 'leg-press'] },
        { localDate: '2026-10-30', exerciseIds: ['chest-press'] },
      ],
      trend: [],
      inRange: all,
    });
    expect(r.bests).toEqual({ count: 3, exerciseIds: ['seated-row', 'leg-press'] });
    expect(monthReview({ month: '2026-11', moveDays: [], bests: [{ localDate: '2026-12-01', exerciseIds: ['leg-press'] }], trend: [], inRange: all }).bests).toBeNull();
    // A best before the start date isn't shown, like its day in the calendar
    expect(
      monthReview({ month: '2026-11', moveDays: [], bests: [{ localDate: '2026-11-04', exerciseIds: ['leg-press'] }, { localDate: '2026-11-20', exerciseIds: ['seated-row'] }], trend: [], inRange: (d) => d >= '2026-11-10' }).bests,
    ).toEqual({ count: 1, exerciseIds: ['seated-row'] });
  });

  it('trend: from where it stood going in to its last point in the month; none under 3 weigh-ins in the month', () => {
    const trend = [
      { localDate: '2026-10-28', trendKg: 66 },
      { localDate: '2026-11-03', trendKg: 65.8 },
      { localDate: '2026-11-15', trendKg: 65.5 },
      { localDate: '2026-11-29', trendKg: 65.1 },
      { localDate: '2026-12-02', trendKg: 64 },
    ];
    expect(monthReview({ month: '2026-11', moveDays: [], bests: [], trend, inRange: all }).trendChangeKg).toBeCloseTo(-0.9);
    // No point before the month: from its first point in it
    expect(monthReview({ month: '2026-11', moveDays: [], bests: [], trend: trend.slice(1), inRange: all }).trendChangeKg).toBeCloseTo(-0.7);
    // Several points before the month: from the last of them (QA 2 on #684)
    expect(monthReview({ month: '2026-11', moveDays: [], bests: [], trend: [{ localDate: '2026-10-20', trendKg: 80.5 }, ...trend], inRange: all }).trendChangeKg).toBeCloseTo(-0.9);
    // Two weigh-ins in the month: too few
    expect(monthReview({ month: '2026-11', moveDays: [], bests: [], trend: trend.slice(0, 3), inRange: all }).trendChangeKg).toBeNull();
    // Out-of-range days don't count toward the 3
    expect(monthReview({ month: '2026-11', moveDays: [], bests: [], trend, inRange: (d) => d >= '2026-11-10' }).trendChangeKg).toBeNull();
  });
});

describe('reviewLines', () => {
  it('each part in plain words, in order; an empty part is left out, never "0"', () => {
    const r: MonthReview = { month: '2026-11', workoutDays: 11, bests: { count: 3, exerciseIds: ['leg-press', 'seated-row', 'chest-press'] }, trendChangeKg: -0.9 };
    expect(reviewLines(r, 'metric', nameOf).map((l) => l.text)).toEqual([
      'Workouts on 11 days',
      '3 personal bests: Leg press, Seated row, Chest press',
      'Trend: down 0.9 kg',
    ]);
    expect(reviewLines(NONE, 'metric', nameOf)).toEqual([]);
    expect(reviewLines({ ...NONE, trendChangeKg: 0.5 }, 'metric', nameOf).map((l) => l.id)).toEqual(['trend']);
  });

  it('one exercise with two bests in the month is "2 personal bests" naming it once (QA 2 on #684)', () => {
    const r = monthReview({
      month: '2026-11',
      moveDays: [],
      bests: [
        { localDate: '2026-11-04', exerciseIds: ['leg-press'] },
        { localDate: '2026-11-20', exerciseIds: ['leg-press'] },
      ],
      trend: [],
      inRange: all,
    });
    expect(r.bests).toEqual({ count: 2, exerciseIds: ['leg-press'] });
    expect(reviewLines(r, 'metric', nameOf)[0].text).toBe('2 personal bests: Leg press');
  });

  it('one of each reads singular; more than 3 names end "and N more"; pounds for imperial; a flat trend says no change', () => {
    expect(reviewLines({ ...NONE, workoutDays: 1, bests: { count: 1, exerciseIds: ['leg-press'] } }, 'metric', nameOf).map((l) => l.text)).toEqual([
      'Workouts on 1 day',
      '1 personal best: Leg press',
    ]);
    expect(reviewLines({ ...NONE, bests: { count: 5, exerciseIds: ['leg-press', 'seated-row', 'chest-press', 'lat-pulldown'] } }, 'metric', nameOf)[0].text).toBe(
      '5 personal bests: Leg press, Seated row, Chest press and 1 more',
    );
    expect(reviewLines({ ...NONE, trendChangeKg: 0.9 }, 'imperial', nameOf)[0]).toEqual({ id: 'trend', icon: 'trending_up', text: 'Trend: up 2.0 lb' });
    expect(reviewLines({ ...NONE, trendChangeKg: 0.01 }, 'metric', nameOf)[0]).toEqual({ id: 'trend', icon: 'trending_flat', text: 'Trend: about the same' });
  });
});

describe('topReviewMonth', () => {
  it('last month on days 1 to 7, none after; January looks back to December', () => {
    expect(topReviewMonth('2026-12-01')).toBe('2026-11');
    expect(topReviewMonth('2026-12-07')).toBe('2026-11');
    expect(topReviewMonth('2026-12-08')).toBeNull();
    expect(topReviewMonth('2027-01-03')).toBe('2026-12');
  });
});
