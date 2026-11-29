/**
 * K2: the check-in inputs, assembled from local data (decisions A1–A32 in checkin-vectors.md).
 * Fixtures use the fictional sample user (formulaBasis male, start 100 kg, goal 82 kg, 1,830 kcal,
 * TDEE 2,325, 145 g protein) and the vectors' startDate 2026-12-07, a Monday. Dates are injected;
 * nothing here reads the clock or the time zone.
 */
import type Database from 'better-sqlite3';
import { dateOfTrackingDay, lbToKg, lossRate, type IfThenEventRecord, type Profile } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { dayOffs, mealEntries, weightEntries } from '@/data/schema';
import { workoutSessions, type WorkoutCardio, type WorkoutSet } from '@/features/gym/schema';
import { assembleInputs, targetHistory, type CheckInHistory, type PastCheckIn, type StepsSource } from '../inputs';
import { isCheckInDue, trackingDay } from '../week';

const START = '2026-12-07';
const day = (n: number, start = START) => dateOfTrackingDay(start, n);

const SAMPLE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-12-07T12:00:00.000Z',
  heightCm: 178,
  birthDate: '1990-03-10',
  formulaBasis: 'male',
  activityLevel: 'sedentary',
  startWeightKg: 100,
  goalWeightKg: 82,
  startDate: START,
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'metric',
  timezone: 'UTC',
  theme: 'dark',
};
const TARGETS = { calories: 1830, proteinG: 145, tdee: 2325 };

let db: Db;
let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const NOW = '2027-01-04T12:00:00.000Z';

beforeEach(() => {
  db = createDb('memory');
});

function addWeight(localDate: string, weightKg: number, time = '07:00') {
  db.insert(weightEntries)
    .values({ clientId: id(), updatedAt: NOW, measuredAt: `${localDate}T${time}:00.000Z`, localDate, weightKg, source: 'manual' })
    .run();
}
function addMeal(localDate: string, calories: number | null, proteinG: number | null = 0, deletedAt: string | null = null) {
  db.insert(mealEntries)
    .values({
      clientId: id(),
      updatedAt: NOW,
      deletedAt,
      eatenAt: `${localDate}T12:00:00.000Z`,
      localDate,
      slot: 'lunch',
      description: 'a sample meal',
      calories,
      proteinG,
      source: 'manual',
    })
    .run();
}
function addDayOff(localDate: string) {
  db.insert(dayOffs).values({ clientId: id(), updatedAt: NOW, localDate }).run();
}
const set = (done: boolean, warmup = false): WorkoutSet => ({
  exerciseId: 'goblet-squat',
  swapId: null,
  setIndex: 0,
  warmup,
  weight: 40,
  unit: 'lb',
  reps: done ? 10 : null,
  done,
});
const block = (kind: WorkoutCardio['kind'], minutes: number): WorkoutCardio => ({ kind, minutes, inclinePct: null, speed: null });
function addSession(localDate: string, sets: WorkoutSet[], cardio: WorkoutCardio[], deletedAt: string | null = null) {
  db.insert(workoutSessions)
    .values({
      clientId: id(),
      updatedAt: NOW,
      deletedAt,
      localDate,
      startedAt: `${localDate}T17:00:00.000Z`,
      endedAt: `${localDate}T18:00:00.000Z`,
      sequenceNo: ++seq,
      planWeek: 1,
      sets,
      cardio,
    })
    .run();
}

/** In-memory history: what PR 15 reads from check_ins. */
function history(past: PastCheckIn[] = []): CheckInHistory {
  return {
    before: (weekOf) => past.filter((c) => c.weekOf < weekOf),
    lastCompletedWeekOf: () =>
      past.filter((c) => c.completedOn !== null).reduce<string | null>((m, c) => (m === null || c.weekOf > m ? c.weekOf : m), null),
  };
}
const past = (weekNo: number, patch: Partial<PastCheckIn> = {}): PastCheckIn => ({
  weekOf: day(weekNo * 7 + 1),
  weekNo,
  completedOn: day(weekNo * 7 + 1),
  adjustmentResponse: null,
  stepsChange: null,
  ifThenEvents: [],
  ...patch,
});

const assemble = (today: string, more: Partial<Parameters<typeof assembleInputs>[1]> = {}) =>
  assembleInputs(db, {
    today,
    profile: SAMPLE,
    targets: TARGETS,
    medicationMode: false,
    planActive: false,
    history: history(),
    steps: null,
    ...more,
  });

describe('the tracking week', () => {
  it('trackingDay counts profile.startDate as day 1', () => {
    expect(trackingDay(START, '2026-12-07')).toBe(1);
    expect(trackingDay(START, '2026-12-13')).toBe(7);
    expect(trackingDay(START, '2026-12-14')).toBe(8);
    expect(trackingDay(START, '2027-01-04')).toBe(29);
  });

  it("the check-in is due on Monday from completeWeeks 1, stays due through Sunday, and not after it's completed", () => {
    const due = (today: string, lastCompletedWeekOf: string | null = null) => isCheckInDue({ today, startDate: START, lastCompletedWeekOf });
    expect(due('2026-12-07')).toEqual({ due: false, weekOf: '2026-12-07', weekNo: 0, completeWeeks: 0 });
    expect(due('2026-12-13')).toMatchObject({ due: false, completeWeeks: 0 });
    expect(due('2026-12-14')).toEqual({ due: true, weekOf: '2026-12-14', weekNo: 1, completeWeeks: 1 });
    expect(due('2026-12-20')).toEqual({ due: true, weekOf: '2026-12-14', weekNo: 1, completeWeeks: 1 });
    expect(due('2026-12-17', '2026-12-14')).toMatchObject({ due: false, weekOf: '2026-12-14' });
    expect(due('2026-12-21', '2026-12-14')).toEqual({ due: true, weekOf: '2026-12-21', weekNo: 2, completeWeeks: 2 });
    // a week missed: the new Monday's check-in is due
    expect(due('2027-01-04', '2026-12-14')).toMatchObject({ due: true, weekOf: '2027-01-04', weekNo: 4 });
    // before the start, never due
    expect(due('2026-11-30')).toMatchObject({ due: false, completeWeeks: 0 });
  });

  it('weekOf is the Monday across month and year ends', () => {
    expect(isCheckInDue({ today: '2027-01-03', startDate: START, lastCompletedWeekOf: null }).weekOf).toBe('2026-12-28');
    expect(isCheckInDue({ today: '2027-03-01', startDate: START, lastCompletedWeekOf: null }).weekOf).toBe('2027-03-01');
    expect(isCheckInDue({ today: '2027-02-28', startDate: START, lastCompletedWeekOf: null }).weekOf).toBe('2027-02-22');
  });

  it('a Wednesday start counts weeks from startDate (A3)', () => {
    const wed = '2026-12-09';
    expect(isCheckInDue({ today: '2026-12-14', startDate: wed, lastCompletedWeekOf: null })).toMatchObject({ due: false, completeWeeks: 0 });
    expect(isCheckInDue({ today: '2026-12-21', startDate: wed, lastCompletedWeekOf: null })).toMatchObject({ due: true, weekNo: 1 });

    for (let n = 1; n <= 34; n++) addWeight(day(n, wed), 100 - n * 0.1);
    const monday = '2027-01-11'; // day 34
    const a = assemble(monday, { profile: { ...SAMPLE, startDate: wed } });
    expect(a.week).toEqual({ weekOf: monday, weekNo: 4, completeWeeks: 4, asOfDay: 34 });
    const dates = a.lossRate.weighIns.map((w) => w.localDate);
    expect(dates[0]).toBe(day(8, wed));
    expect(dates[dates.length - 1]).toBe(day(28, wed));
    expect(dates).toHaveLength(21);
    expect(a.decision).toMatchObject({ asOfDay: 34, windowFromDay: 8, completeWeeks: 4 });
    expect(lossRate(a.lossRate)).toMatchObject({ status: 'ok', window: { fromDay: 8, toDay: 28 } });
  });
});

describe('the rate inputs', () => {
  it('weigh-ins in lb are converted with lbToKg before the slope (A6); the later entry wins a duplicate date (A1)', () => {
    const lbs = Array.from({ length: 21 }, (_, i) => 220.5 - i * 0.3);
    lbs.forEach((lb, i) => addWeight(day(8 + i), lbToKg(lb))); // stored as entered: lbToKg (3 dp)
    // day 10 twice: the later one (19:00) wins, though it was written first
    addWeight(day(10), lbToKg(230), '19:00');
    addWeight(day(10), lbToKg(lbs[2]), '07:00');
    lbs[2] = 230;

    const a = assemble(day(29));
    expect(a.lossRate.weighIns).toEqual(lbs.map((lb, i) => ({ localDate: day(8 + i), weightKg: lbToKg(lb) })));
    const asEntered = { startDate: START, asOf: day(29), weighIns: lbs.map((lb, i) => ({ localDate: day(8 + i), value: lb, unit: 'lb' as const })) };
    expect(lossRate(a.lossRate)).toEqual(lossRate(asEntered));
    expect(lossRate(a.lossRate).status).toBe('ok');
  });

  it("the window excludes today's weigh-in (A2)", () => {
    for (let n = 1; n <= 29; n++) addWeight(day(n), 100 - n * 0.1);
    addWeight(day(29), 120, '06:00');
    const a = assemble(day(29));
    expect(a.lossRate).toMatchObject({ startDate: START, asOf: day(29) });
    expect(a.lossRate.weighIns.map((w) => w.localDate)).not.toContain(day(29));
    expect(a.lossRate.weighIns).toHaveLength(21);
    // the trend stats stop at the end of the week too
    expect(a.stats.sinceStartKg).toBeLessThan(0);
  });

  it('before week 4 the rate is tooEarly and no weigh-ins are passed', () => {
    for (let n = 1; n <= 22; n++) addWeight(day(n), 100);
    const a = assemble(day(22));
    expect(a.lossRate.weighIns).toEqual([]);
    expect(lossRate(a.lossRate)).toEqual({ status: 'tooEarly', completeWeeks: 3 });
  });
});

describe('logging', () => {
  it('loggedDaysPerWeek counts days off as logged (A15)', () => {
    for (const n of [8, 9, 10, 11, 12]) addMeal(day(n), 1800, 120); // week 2: 5
    for (const n of [15, 16, 17, 18]) addMeal(day(n), 1800, 120); // week 3: 4 + a day off
    addDayOff(day(19));
    for (const n of [22, 23, 24]) addMeal(day(n), 1800, 120); // week 4: 3 + a day off, and a day off with a meal
    addDayOff(day(25));
    addDayOff(day(26));
    addMeal(day(26), 900, 10);
    addMeal(day(27), 1800, 120, NOW); // deleted: not logged
    const a = assemble(day(29));
    expect(a.decision.loggedDaysPerWeek).toEqual([5, 5, 5]);
    expect(a.stats.loggedDays).toBe(5);
  });

  it('last7AvgKcal averages logged non-day-off days and is null under 3 days (A16)', () => {
    // week 4 (days 22–28): 3 counted days
    addMeal(day(22), 1000);
    addMeal(day(22), 500);
    addMeal(day(23), 1800);
    addMeal(day(24), 2100);
    addDayOff(day(25));
    addMeal(day(25), 4000); // a day off: left out
    addMeal(day(26), 600);
    addMeal(day(26), null); // still estimating: the day's total isn't known, so it's left out
    // week 3: 2 counted days only
    addMeal(day(15), 900);
    addMeal(day(16), 1000);
    const a = assemble(day(29));
    expect(a.decision.last7AvgKcal).toBe(1800);
    expect(a.decision.prev7AvgKcal).toBeNull();
    expect(a.stats.avgKcal).toBe(1800);

    const low = assemble(day(22)); // week 3 is now this week, week 2 the last
    expect(low.decision.last7AvgKcal).toBeNull();
    expect(low.stats.avgKcal).toBeNull();
  });

  it('a first-week check-in has no previous week', () => {
    for (const n of [1, 2, 3]) addMeal(day(n), 1100);
    const a = assemble(day(8));
    expect(a.decision.last7AvgKcal).toBe(1100);
    expect(a.decision.prev7AvgKcal).toBeNull();
    expect(a.decision.loggedDaysPerWeek).toEqual([3]);
  });

  it('protein days count out of logged non-day-off days (A22)', () => {
    addMeal(day(22), 900, 60);
    addMeal(day(22), 900, 60); // 120 g: at the threshold counts
    addMeal(day(23), 1800, 119);
    addMeal(day(24), 1800, 150);
    addDayOff(day(25));
    addMeal(day(25), 1800, 200); // a day off: neither number
    const a = assemble(day(29));
    expect(a.stats.proteinDays).toEqual({ reached: 2, of: 3 });
    expect(a.ifThen.area).toMatchObject({ loggedDays: 4, proteinDays: 2 });
  });
});

describe('from past check-ins (the history interface)', () => {
  it('lastTargetChangeDay comes from the latest accepted offer, applied raise or accepted step-back', () => {
    const h = (list: PastCheckIn[]) => assemble(day(57), { history: history(list) }).decision.lastTargetChangeDay;
    expect(h([])).toBeNull();
    expect(h([past(4, { adjustmentResponse: 'accepted', completedOn: day(31) })])).toBe(31);
    expect(h([past(4, { adjustmentResponse: 'accepted' }), past(5, { adjustmentResponse: 'declined' })])).toBe(29);
    expect(
      h([
        past(4, { adjustmentResponse: 'accepted' }),
        past(6, { stepsChange: { action: 'raise', from: 5000, to: 6000, undone: false }, completedOn: day(45) }),
      ]),
    ).toBe(45);
    expect(h([past(4, { adjustmentResponse: 'accepted' }), past(6, { stepsChange: { action: 'stepBack', from: 6000, to: 5000, undone: false } })])).toBe(43);
    // an undone raise left the target where it was
    expect(h([past(4, { adjustmentResponse: 'accepted' }), past(6, { stepsChange: { action: 'raise', from: 5000, to: 6000, undone: true } })])).toBe(29);
    // a check-in opened but not completed: its Monday
    expect(h([past(5, { adjustmentResponse: 'accepted', completedOn: null })])).toBe(36);
    // this week's own record isn't history
    expect(h([past(8, { adjustmentResponse: 'accepted' })])).toBeNull();
  });

  it('lastDeclineDay comes from the latest declined offer; Later records nothing', () => {
    const h = (list: PastCheckIn[]) => assemble(day(57), { history: history(list) }).decision.lastDeclineDay;
    expect(h([past(5, { adjustmentResponse: 'later' })])).toBeNull();
    expect(h([past(5, { adjustmentResponse: 'declined', completedOn: day(38) }), past(6, { adjustmentResponse: 'later' })])).toBe(38);
    expect(h([past(4, { adjustmentResponse: 'declined' }), past(6, { adjustmentResponse: 'declined' })])).toBe(43);
  });

  it('weeksAtCurrentTarget resets on a raise, an undo or an accepted step-back', () => {
    const w = (list: PastCheckIn[], weekNo = 8) => targetHistory(list, START, weekNo).weeksAtCurrentTarget;
    const steps = (action: string, undone = false) => ({ stepsChange: { action, from: 5000, to: 6000, undone } });
    expect(w([])).toBe(8);
    expect(w([past(2, steps('baseline'))])).toBe(6);
    expect(w([past(2, steps('baseline')), past(6, steps('raise'))])).toBe(2);
    expect(w([past(2, steps('baseline')), past(7, steps('raise', true))])).toBe(1);
    expect(w([past(2, steps('baseline')), past(5, steps('stepBack')), past(6, { adjustmentResponse: 'declined' })])).toBe(3);
    // and it reaches the ramp
    const source: StepsSource = { daysBetween: () => [] };
    const a = assemble(day(57), {
      profile: { ...SAMPLE, stepsTarget: 6000 },
      steps: source,
      history: history([past(2, steps('baseline')), past(6, steps('raise'))]),
    });
    expect(a.steps.ramp).toMatchObject({ stepsTarget: 6000, completeWeeks: 8, weeksAtCurrentTarget: 2 });
  });

  it('if-then plans come from replaying check_ins.ifThenEvents through ifThenReduce', () => {
    const ev = (e: IfThenEventRecord) => e;
    const list = [
      past(4, {
        ifThenEvents: [
          ev({ week: 4, type: 'checkIn' }),
          ev({ week: 4, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' }),
        ],
      }),
      past(5, {
        ifThenEvents: [
          ev({ week: 5, type: 'checkIn' }),
          ev({ week: 5, type: 'stuckYes', id: 1 }),
          ev({ week: 5, type: 'tryIt', area: 'logging', cue: 'I sit down to eat', action: "type what's on the plate" }),
        ],
      }),
      past(6, { ifThenEvents: [ev({ week: 6, type: 'checkIn' }), ev({ week: 6, type: 'remove', id: 2 })] }),
      past(7, { ifThenEvents: [ev({ week: 7, type: 'checkIn' }), ev({ week: 7, type: 'tryIt', area: 'steps' })] }),
    ];
    const a = assemble(day(57), { history: history(list) });
    expect(a.ifThen.plans).toEqual([
      { id: 1, area: 'protein', kind: 'plan', status: 'active', createdWeek: 4, stuckWeek: 5, cue: 'my gym session', action: 'have a shake' },
      { id: 2, area: 'logging', kind: 'plan', status: 'removed', createdWeek: 5, cue: 'I sit down to eat', action: "type what's on the plate" },
      { id: 3, area: 'steps', kind: 'plan', status: 'pending', createdWeek: 7 },
    ]);
    expect(a.ifThen.area.activeAreas).toEqual(['protein', 'steps']);
  });

  it('a malformed stored event is skipped, not thrown', () => {
    const a = assemble(day(57), {
      history: history([past(4, { ifThenEvents: [{ week: 4, type: 'tryIt' }, { week: 4, type: 'stuckYes' }] })]),
    });
    expect(a.ifThen.plans).toEqual([]);
  });
});

describe('workouts', () => {
  beforeEach(() => {
    addSession(day(22), [set(true, true), set(true)], [block('warmup', 5), block('finisher', 10)]); // strength
    addSession(day(23), [set(true, true)], [block('incline_walk', 20)]); // only a warm-up set done: bonus
    addSession(day(24), [], [block('incline_walk', 30)]); // bonus
    addSession(day(25), [set(false)], []); // nothing done: neither
    addSession(day(26), [set(true)], [block('incline_walk', 25)], NOW); // deleted
    addSession(day(21), [set(true)], [block('incline_walk', 40)]); // last week
    addSession(day(29), [set(true)], [block('incline_walk', 40)]); // this week (today)
  });

  it('strength counts sessions with a done working set in the tracking week; bonus counts cardio-only sessions', () => {
    const a = assemble(day(29), { planActive: true });
    expect(a.stats).toMatchObject({ strength: 1, bonus: 2 });
    expect(a.ifThen.area).toMatchObject({ planActive: true, strengthDone: 1 });
  });

  it("active minutes sum the week's cardio blocks (information only; HC minutes later)", () => {
    expect(assemble(day(29)).stats.activeMinutes).toBe(65);
  });
});

describe('steps', () => {
  it('without step data (until PR 13) there are no steps lines and no steps offer', () => {
    const a = assemble(day(57), { profile: { ...SAMPLE, stepsTarget: 6000 }, steps: null });
    expect(a.steps).toEqual({ baseline: null, ramp: null });
    expect(a.decision.stepsTarget).toBeNull();
    expect(a.stats.avgSteps).toBeNull();
    expect(a.ifThen.area).toMatchObject({ stepsAvg: null, stepsTarget: null });
  });

  it('step data comes from daily_steps; a missing day has no data', () => {
    const days = new Map<string, number>();
    for (let n = 1; n <= 14; n++) if (n % 3 !== 0) days.set(day(n), 4000 + n * 100); // days 3, 6, 9, 12 missing
    for (let n = 15; n <= 21; n++) if (n !== 16) days.set(day(n), 6000);
    const calls: [string, string][] = [];
    const source: StepsSource = {
      daysBetween: (from, to) => {
        calls.push([from, to]);
        return [...days].filter(([d]) => d >= from && d <= to).map(([localDate, steps]) => ({ localDate, steps }));
      },
    };
    // week 3 check-in, no target yet: the baseline from weeks 1–2
    const a = assemble(day(22), { steps: source });
    expect(a.steps.baseline).toEqual({
      dailySteps: Array.from({ length: 14 }, (_, i) => (days.has(day(i + 1)) ? 4000 + (i + 1) * 100 : null)),
    });
    expect(a.steps.ramp).toBeNull();
    expect(a.stats.avgSteps).toBe(6000);
    expect(a.decision.stepsTarget).toBeNull();
    expect(a.ifThen.area).toMatchObject({ stepsAvg: 6000, stepsTarget: null });

    // with a target: the ramp gets the last 2 weeks, weighted by days with data
    const b = assemble(day(22), { steps: source, profile: { ...SAMPLE, stepsTarget: 5000 } });
    expect(b.steps.baseline).toBeNull();
    expect(b.steps.ramp).toEqual({
      stepsTarget: 5000,
      completeWeeks: 3,
      weeksAtCurrentTarget: 3,
      medicationMode: false,
      lastTwoWeeks: [
        { avg: (4800 + 5000 + 5100 + 5300 + 5400) / 5, daysWithData: 5 },
        { avg: 6000, daysWithData: 6 },
      ],
    });
    expect(b.decision.stepsTarget).toBe(5000);
    expect(b.ifThen.area).toMatchObject({ stepsAvg: 6000, stepsTarget: 5000 });
    for (const [from, to] of calls) expect(to <= day(21) && from >= day(1)).toBe(true);
  });
});

describe('the trend', () => {
  it('trendChangeKg is this week against last week; sinceStartKg against the start weight', () => {
    for (let n = 1; n <= 28; n++) addWeight(day(n), 100 - n * 0.1);
    const a = assemble(day(29));
    expect(a.stats.trendChangeKg).toBeLessThan(0);
    expect(a.stats.sinceStartKg).toBeLessThan(a.stats.trendChangeKg as number);
    expect(assemble(day(8)).stats.trendChangeKg).toBeNull(); // no week before week 1
  });

  it('no weigh-ins: no trend numbers', () => {
    expect(assemble(day(29)).stats).toMatchObject({ trendChangeKg: null, sinceStartKg: null });
  });
});

it('the decision gets the profile and targets as they are now', () => {
  const a = assemble(day(29), { medicationMode: true, profile: { ...SAMPLE, calorieTarget: 1700 }, targets: { ...TARGETS, calories: 1700 } });
  expect(a.decision).toMatchObject({ formulaBasis: 'male', target: 1700, tdee: 2325, medicationMode: true, completeWeeks: 4, asOfDay: 29, windowFromDay: 8 });
});

it('inputs read only the window date range (narrow queries)', () => {
  const client = (db as unknown as { $client: Database.Database }).$client;
  const seen: { sql: string; args: unknown[] }[] = [];
  const original = client.prepare.bind(client);
  client.prepare = ((sql: string) => {
    const stmt = original(sql);
    for (const m of ['all', 'get'] as const) {
      const fn = (stmt as unknown as Record<string, (...a: unknown[]) => unknown>)[m];
      if (typeof fn !== 'function') continue;
      (stmt as unknown as Record<string, unknown>)[m] = (...args: unknown[]) => {
        seen.push({ sql, args: args.flat() });
        return fn.apply(stmt, args);
      };
    }
    return stmt;
  }) as typeof client.prepare;

  assemble(day(29), { planActive: true });
  const reads = seen.filter((s) => /meal_entries|weight_entries|day_offs|workout_sessions/.test(s.sql));
  expect(new Set(reads.map((r) => /from "(\w+)"/.exec(r.sql)?.[1]))).toEqual(
    new Set(['meal_entries', 'weight_entries', 'day_offs', 'workout_sessions']),
  );
  for (const r of reads) {
    expect(r.sql).toMatch(/"localDate" between \? and \?/);
    const dates = r.args.filter((x): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x));
    expect(dates).toHaveLength(2);
    // nothing after the week in review; nothing older than the 90-day trend lookback
    expect(dates[1] <= day(28)).toBe(true);
    expect(dates[0] >= dateOfTrackingDay(START, 28 - 89)).toBe(true);
  }
});
