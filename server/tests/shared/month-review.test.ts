/**
 * Month in review and personal bests in `@nokaru/shared` (#961): the app's own cases
 * (features/progress/__tests__/monthReview.test.ts, features/gym/__tests__/personalBest.test.tsx),
 * run against the shared functions so the app's card and `get_month_review` agree. Synthetic data.
 */
import { monthReview, monthSpan, personalBests, shownDay } from '../../src/shared';

type WorkoutSet = { exerciseId: string; setIndex: number; warmup: boolean; weight: number; unit: 'lb' | 'kg'; reps: number | null; done: boolean; swapId?: string | null; eased?: boolean };

const all = () => true;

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


const set = (exerciseId: string, setIndex: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId,
  setIndex,
  warmup: false,
  weight: 100,
  unit: 'lb',
  reps: 10,
  done: true,
  ...o,
});
const row = (i: number, sets: WorkoutSet[]) => ({ clientId: `s${i}`, startedAt: `2026-11-0${i}T18:00:00.000Z`, sequenceNo: i, sets });
const pbOf = (rows: ReturnType<typeof row>[]) => Object.fromEntries([...personalBests(rows)].map(([k, v]) => [k, [...v].sort()]));

describe('personalBests', () => {
  it('a higher weight × reps than every earlier session is a best; the first session and a tie are not', () => {
    expect(
      pbOf([
        row(1, [set('leg-press', 1, { weight: 100, reps: 10 })]), // first: nothing to beat
        row(2, [set('leg-press', 1, { weight: 100, reps: 10 })]), // a tie
        row(3, [set('leg-press', 1, { weight: 90, reps: 12 })]), // 1080 > 1000
        row(4, [set('leg-press', 1, { weight: 110, reps: 9 })]), // 990: below the best so far
      ]),
    ).toEqual({ s3: ['leg-press'] });
  });

  it('warm-ups and sets not done never count; units compare in kg', () => {
    expect(
      pbOf([
        row(1, [set('leg-press', 1, { weight: 50, unit: 'kg', reps: 10 })]), // 500 kg·reps
        row(2, [set('leg-press', 0, { warmup: true, weight: 300 }), set('leg-press', 1, { weight: 200, done: false, reps: null })]),
        row(3, [set('leg-press', 1, { weight: 100, unit: 'lb', reps: 10 })]), // 45.4 kg × 10 = 454: not a best
        row(4, [set('leg-press', 1, { weight: 120, unit: 'lb', reps: 10 })]), // 544
      ]),
    ).toEqual({ s4: ['leg-press'] });
  });

  it('an eased set is never a best and never raises the bar (eased-sets.md §3)', () => {
    expect(
      pbOf([
        row(1, [set('leg-press', 1, { weight: 100, reps: 10 })]), // 1000
        row(2, [set('leg-press', 1, { weight: 200, reps: 10, eased: true })]), // 2000, eased: not a best
        row(3, [set('leg-press', 1, { weight: 110, reps: 10 })]), // 1100 beats 1000: the eased 2000 isn't the bar
      ]),
    ).toEqual({ s3: ['leg-press'] });
  });

  it('a swap is its own exercise; bodyweight, band and assisted moves never get one', () => {
    expect(
      pbOf([
        row(1, [set('leg-press', 1), set('leg-press', 2, { swapId: 'goblet-squat', weight: 30 }), set('chest-press', 1, { swapId: 'incline-pushup', weight: 0, reps: 8 })]),
        row(2, [set('leg-press', 1, { swapId: 'goblet-squat', weight: 35 }), set('chest-press', 1, { swapId: 'incline-pushup', weight: 0, reps: 12 }), set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 20 })]),
        row(3, [set('lat-pulldown', 1, { swapId: 'assisted-pullup', weight: 60 })]),
      ]),
    ).toEqual({ s2: ['goblet-squat'] });
  });
});

describe('monthSpan and shownDay', () => {
  it('a month runs from its 1st to its last day; a day is shown from the start date to today', () => {
    expect(monthSpan('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthSpan('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthSpan('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(shownDay('2026-11-10', '2026-11-20', '2026-11-05')).toBe(true);
    expect(shownDay('2026-11-04', '2026-11-20', '2026-11-05')).toBe(false);
    expect(shownDay('2026-11-21', '2026-11-20', null)).toBe(false);
  });
});
