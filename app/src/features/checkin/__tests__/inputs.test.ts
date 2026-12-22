/**
 * K2: the check-in inputs, assembled from local data (decisions A1–A32 in checkin-vectors.md).
 * Fixtures use the fictional sample user (formulaBasis average, start 72 kg, goal 54 kg, 1,510 kcal,
 * TDEE 2,011, a set protein target of 125 g) and the vectors' startDate 2026-12-07, a Monday. Dates are injected;
 * nothing here reads the clock or the time zone.
 */
import type Database from 'better-sqlite3';
import { checkInDecision, dateOfTrackingDay, emaTrend, lbToKg, lossRate, lossRateExact, stepsBaseline, type IfThenEventRecord, type Profile } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { dayOffs, mealEntries, weightEntries } from '@/data/schema';
import { activitySessions } from '@/features/activity/schema';
import { workoutSessions, type WorkoutCardio, type WorkoutSet } from '@/features/gym/schema';
import { pauses } from '@/features/pauses/schema';
import { assembleInputs, breakHeldOf, decisionInput, targetHistory, weekInsideBreak, type CheckInHistory, type PastCheckIn, type StepsSource } from '../inputs';
import { isCheckInDue, mondayOf, trackingDay } from '../week';

const START = '2026-12-07';
const day = (n: number, start = START) => dateOfTrackingDay(start, n);

const SAMPLE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-12-07T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: START,
  calorieTarget: null,
  proteinTargetG: 125,
  stepsTarget: null,
  units: 'metric',
  timezone: 'UTC',
  theme: 'dark',
};
const TARGETS = { calories: 1560, proteinG: 125, tdee: 2064.9 };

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

  it('mondayOf and the due window across the US (2027-03-14) and NZ (2027-04-04) clock changes', () => {
    expect(mondayOf('2027-03-14')).toBe('2027-03-08'); // US DST starts (a Sunday)
    expect(mondayOf('2027-03-15')).toBe('2027-03-15');
    expect(mondayOf('2027-04-04')).toBe('2027-03-29'); // NZ DST ends (a Sunday)
    expect(mondayOf('2027-04-05')).toBe('2027-04-05');
    const due = (today: string, last: string | null) => isCheckInDue({ today, startDate: START, lastCompletedWeekOf: last });
    expect(due('2027-03-14', null)).toEqual({ due: true, weekOf: '2027-03-08', weekNo: 13, completeWeeks: 13 });
    expect(due('2027-03-14', '2027-03-08')).toMatchObject({ due: false });
    expect(due('2027-03-15', '2027-03-08')).toEqual({ due: true, weekOf: '2027-03-15', weekNo: 14, completeWeeks: 14 });
    expect(due('2027-04-04', '2027-03-29')).toMatchObject({ due: false, weekOf: '2027-03-29', weekNo: 16 });
    expect(due('2027-04-05', '2027-03-29')).toEqual({ due: true, weekOf: '2027-04-05', weekNo: 17, completeWeeks: 17 });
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

    for (let n = 1; n <= 34; n++) addWeight(day(n, wed), 72 - n * 0.1);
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

describe('the goal facts (maintenance.md §3, #958)', () => {
  it('prevTrendKg is the trend a week before the week\'s end, from the same series as trendKg; maintainSinceDay is the switch\'s tracking day', () => {
    for (let n = 1; n <= 28; n++) addWeight(day(n), 72 - n * 0.1);
    const a = assemble(day(29), { profile: { ...SAMPLE, goal: 'maintain', maintainWeightKg: 69.5, maintainSince: day(15) } });
    const trend = emaTrend(Array.from({ length: 28 }, (_, i) => ({ localDate: day(i + 1), weightKg: 72 - (i + 1) * 0.1 })));
    const at = (d: string) => trend.filter((p) => p.localDate <= d).at(-1)?.trendKg ?? null;
    expect(a.decision.trendKg).toBe(at(day(28)));
    expect(a.goalFacts).toEqual({ prevTrendKg: at(day(21)), maintainSinceDay: 15 });
  });

  it('no switch date and no weigh-ins a week back: both null', () => {
    addWeight(day(27), 70);
    addWeight(day(28), 70);
    const a = assemble(day(29));
    expect(a.goalFacts).toEqual({ prevTrendKg: null, maintainSinceDay: null });
  });
});

describe('the rate inputs', () => {
  it('weigh-ins in lb are converted with lbToKg before the slope (A6); the earlier entry wins a duplicate date (A2, #1036)', () => {
    const lbs = Array.from({ length: 21 }, (_, i) => 150 - i * 0.3);
    lbs.forEach((lb, i) => addWeight(day(8 + i), lbToKg(lb))); // stored as entered: lbToKg (3 dp)
    // day 10 twice, both manual: the earlier one (07:00) wins, though it was written last (A2, #1036)
    addWeight(day(10), lbToKg(160), '19:00');
    addWeight(day(10), lbToKg(lbs[2]), '07:00');

    const a = assemble(day(29));
    expect(a.lossRate.weighIns).toEqual(lbs.map((lb, i) => ({ localDate: day(8 + i), weightKg: lbToKg(lb) })));
    const asEntered = { startDate: START, asOf: day(29), weighIns: lbs.map((lb, i) => ({ localDate: day(8 + i), value: lb, unit: 'lb' as const })) };
    expect(lossRate(a.lossRate)).toEqual(lossRate(asEntered));
    expect(lossRate(a.lossRate).status).toBe('ok');
  });

  it("the window excludes today's weigh-in (A2)", () => {
    for (let n = 1; n <= 29; n++) addWeight(day(n), 72 - n * 0.1);
    addWeight(day(29), 72, '06:00');
    const a = assemble(day(29));
    expect(a.lossRate).toMatchObject({ startDate: START, asOf: day(29) });
    expect(a.lossRate.weighIns.map((w) => w.localDate)).not.toContain(day(29));
    expect(a.lossRate.weighIns).toHaveLength(21);
    // the trend stats stop at the end of the week too
    expect(a.stats.sinceStartKg).toBeLessThan(0);
  });

  it('before week 4 the rate is tooEarly and no weigh-ins are passed', () => {
    for (let n = 1; n <= 22; n++) addWeight(day(n), 72);
    const a = assemble(day(22));
    expect(a.lossRate.weighIns).toEqual([]);
    expect(lossRate(a.lossRate)).toEqual({ status: 'tooEarly', completeWeeks: 3 });
  });
});

describe('logging', () => {
  it('loggedDaysPerWeek counts days off as logged (A15)', () => {
    for (const n of [8, 9, 10, 11, 12]) addMeal(day(n), 1800, 105); // week 2: 5
    for (const n of [15, 16, 17, 18]) addMeal(day(n), 1800, 105); // week 3: 4 + a day off
    addDayOff(day(19));
    for (const n of [22, 23, 24]) addMeal(day(n), 1800, 105); // week 4: 3 + a day off, and a day off with a meal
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
    addMeal(day(22), 900, 50);
    addMeal(day(22), 900, 55); // 105 g: at the threshold counts
    addMeal(day(23), 1800, 104);
    addMeal(day(24), 1800, 130);
    addDayOff(day(25));
    addMeal(day(25), 1800, 200); // a day off: neither number
    const a = assemble(day(29));
    expect(a.stats.proteinDays).toEqual({ reached: 2, of: 3 });
    expect(a.ifThen.area).toMatchObject({ loggedDays: 4, proteinDays: 2 });
  });
});

describe('protein days with estimating meals', () => {
  it("leaves out a day whose total isn't known yet, unless its known protein already reaches the protein day", () => {
    addMeal(day(22), 900, 70);
    addMeal(day(22), null, 90); // estimating: its protein isn't counted, and 70 < 105: left out
    addMeal(day(23), 900, 110);
    addMeal(day(23), null, 0); // estimating, but 110 already reaches 105: counted, reached
    addMeal(day(24), 1800, 90); // known: counted, not reached
    const a = assemble(day(29));
    expect(a.stats.proteinDays).toEqual({ reached: 1, of: 2 });
    expect(a.stats.loggedDays).toBe(3); // still logged days
  });
});

describe('the decision input', () => {
  it('decisionInput passes the exact rate: one that rounds to 0.250 % but is under 0.25 % is slow', () => {
    // a straight line over the window, mean 72 kg; find a slope whose stored (3 dp) weights give
    // an exact rate just under 0.25 % that the display rounding shows as 0.25
    const stored = (k: number) => Array.from({ length: 21 }, (_, i) => Math.round((72 - k * (i - 10)) * 1000) / 1000);
    const asIns = (ws: number[]) => ({ startDate: START, asOf: day(29), weighIns: ws.map((w, i) => ({ localDate: day(8 + i), weightKg: w })) });
    let found: number[] | null = null;
    for (let i = 0; i < 2000 && !found; i++) {
      const ws = stored(0.0256 + i * 0.0000005);
      const exact = lossRateExact(asIns(ws));
      const shown = lossRate(asIns(ws));
      if (exact.status === 'ok' && exact.lossPctPerWeek < 0.25 && shown.status === 'ok' && shown.lossPctPerWeek === 0.25) found = ws;
    }
    expect(found).not.toBeNull();
    (found as number[]).forEach((w, i) => addWeight(day(8 + i), w));
    for (let n = 8; n <= 28; n++) addMeal(day(n), 1800, 105);
    const a = assemble(day(29));
    expect(checkInDecision(decisionInput(a)).offer?.key).toBe('offer.slow');
    // the rounded rate would have read on track
    expect(checkInDecision({ ...a.decision, rate: lossRate(a.lossRate) }).noOfferReason).toBe('onTrack');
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
    // an accepted fast +200 that was undone is stored as null: no target change
    expect(h([past(5, { adjustmentResponse: null, completedOn: day(38) })])).toBeNull();
    // this week's own record isn't history
    expect(h([past(8, { adjustmentResponse: 'accepted' })])).toBeNull();
  });

  it('lastDeclineDay comes from the latest declined offer; Later records nothing', () => {
    const h = (list: PastCheckIn[]) => assemble(day(57), { history: history(list) }).decision.lastDeclineDay;
    expect(h([past(5, { adjustmentResponse: 'later' })])).toBeNull();
    // the check-in's Monday, whatever day it was answered
    expect(h([past(5, { adjustmentResponse: 'declined', completedOn: day(38) }), past(6, { adjustmentResponse: 'later' })])).toBe(36);
    expect(h([past(4, { adjustmentResponse: 'declined' }), past(6, { adjustmentResponse: 'declined' })])).toBe(43);
  });

  it('declined on a Thursday at week 4, the offer is back at week 6 (asOfDay 43)', () => {
    // a slow rate with full logging, so only the cooldown could hold the offer back
    for (let n = 1; n <= 42; n++) {
      addWeight(day(n), 72);
      addMeal(day(n), 1800, 105);
    }
    const thursday = day(32); // week 4's check-in (Monday day 29), answered on day 32
    const list = [past(4, { adjustmentResponse: 'declined', completedOn: thursday })];
    const a = assemble(day(43), { history: history(list) });
    expect(a.decision).toMatchObject({ asOfDay: 43, lastDeclineDay: 29 });
    const d = checkInDecision(decisionInput(a));
    expect(d.noOfferReason).toBeNull();
    expect(d.offer?.key).toBe('offer.slow');
    // and at week 5 it's still held back
    expect(checkInDecision(decisionInput(assemble(day(36), { history: history(list) }))).noOfferReason).toBe('declinedRecently');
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

  it('an event type this app does not know leaves the plans unchanged', () => {
    const tried = [{ week: 4, type: 'tryIt', area: 'protein' }] as IfThenEventRecord[];
    const before = assemble(day(57), { history: history([past(4, { ifThenEvents: tried })]) }).ifThen.plans;
    const future = { week: 4, type: 'future', id: 1 } as unknown as IfThenEventRecord;
    const after = assemble(day(57), { history: history([past(4, { ifThenEvents: [...tried, future] })]) }).ifThen.plans;
    expect(before).toHaveLength(1);
    expect(after).toEqual(before);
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

  it('a session with no done working set but some cardio is bonus (PM: intended)', () => {
    // A working set left undone plus an incline walk: not strength, but a bonus session
    addSession(day(27), [set(false), set(true, true)], [block('incline_walk', 15)]);
    expect(assemble(day(29)).stats).toMatchObject({ strength: 1, bonus: 3 });
  });

  it("active minutes sum the week's cardio blocks (information only; HC minutes later)", () => {
    expect(assemble(day(29)).stats.activeMinutes).toBe(65);
  });

  it("ad-hoc workouts in the week (timed or imported) are bonus sessions; their moving time is active", () => {
    const walk = (localDate: string, clientId: string, movingSeconds: number, deletedAt: string | null = null) => ({
      clientId,
      updatedAt: NOW,
      deletedAt,
      localDate,
      type: 'walk' as const,
      startedAt: `${localDate}T15:00:00.000Z`,
      endedAt: `${localDate}T16:00:00.000Z`,
      movingSeconds,
      pauses: [],
      source: 'nokaru' as const,
    });
    db.insert(activitySessions)
      .values([
        walk(day(27), 'w1', 30 * 60),
        walk(day(28), 'w2', 20 * 60 + 40),
        walk(day(28), 'w3', 45 * 60, NOW), // deleted
        walk(day(21), 'w4', 60 * 60), // last week
      ])
      .run();
    // 65 cardio minutes + 50 min 40 s of walking, rounded
    expect(assemble(day(29)).stats).toMatchObject({ strength: 1, bonus: 4, activeMinutes: 116 });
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
    // week 3 check-in, no target yet: the baseline from the last 2 complete weeks (days 8–21)
    const a = assemble(day(22), { steps: source });
    expect(a.steps.baseline).toEqual({ completeWeeks: 3, dailySteps: Array.from({ length: 21 }, (_, i) => (i < 7 ? null : (days.get(day(i + 1)) ?? null))) });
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
      eatingDisorderSafe: false,
      weeksAtCurrentTarget: 3,
      medicationMode: false,
      lastTwoWeeks: [
        { avg: (4800 + 5000 + 5100 + 5300 + 5400) / 5, daysWithData: 5 },
        { avg: 6000, daysWithData: 6 },
      ],
    });
    expect(b.decision.stepsTarget).toBe(5000);
    expect(b.ifThen.area).toMatchObject({ stepsAvg: 6000, stepsTarget: 5000 });
    for (const [from, to] of calls) expect(to <= day(21) && from >= day(8)).toBe(true);
  });

  /**
   * The 3 rolling `stepsBaseline` cases of checkin-vectors.json v1.1 (also run against shared in
   * vectors.test.ts), end to end through the app's inputs: `dailySteps` days 1…7n with only the
   * last 2 complete weeks read, plus `completeWeeks: n`, reach shared `stepsBaseline`.
   */
  const ROLLING_V1_1 = [
    {
      name: 'rolling: week 2 check-in, only 6 days with data',
      completeWeeks: 2,
      dailySteps: [4200, null, null, null, 4500, 6100, null, null, null, 4700, 3800, null, 4900, null],
      expected: { status: 'notEnoughData', daysWithData: 6 },
    },
    {
      name: 'rolling: next week sets it from weeks 2–3, not 1–2',
      completeWeeks: 3,
      dailySteps: [4200, null, null, null, 4500, 6100, null, null, null, 4700, 3800, null, 4900, null, 5000, 5200, 4800, null, 5100, 4600, 5300],
      expected: { status: 'ok', stepsTarget: 4800, daysWithData: 9 },
    },
    {
      name: 'rolling: still short when week 3 has no step data',
      completeWeeks: 3,
      dailySteps: [4200, null, null, null, 4500, 6100, null, null, null, 4700, 3800, null, 4900, null, null, null, null, null, null, null, null],
      expected: { status: 'notEnoughData', daysWithData: 3 },
    },
  ];
  it.each(ROLLING_V1_1.map((c) => [c.name, c] as const))('stepsBaseline v1.1 through the window selection: %s', (_n, c) => {
    const source: StepsSource = {
      daysBetween: (from, to) =>
        c.dailySteps.flatMap((steps, i) => {
          const localDate = day(i + 1);
          return steps !== null && localDate >= from && localDate <= to ? [{ localDate, steps }] : [];
        }),
    };
    const a = assemble(day(7 * c.completeWeeks + 1), { steps: source });
    expect(a.week.completeWeeks).toBe(c.completeWeeks);
    expect(a.steps.baseline).toMatchObject({ completeWeeks: c.completeWeeks });
    expect(a.steps.baseline!.dailySteps).toHaveLength(7 * c.completeWeeks);
    expect(stepsBaseline(a.steps.baseline!)).toEqual(c.expected);
  });

  it('a short baseline at week 2 (steps.baseline.short) is set at week 3 from days 8–21', () => {
    const days = new Map<string, number>();
    for (const n of [2, 5, 9, 11]) days.set(day(n), 3000); // weeks 1–2: 4 days only
    for (let n = 15; n <= 21; n++) days.set(day(n), 5000 + n * 10); // week 3: all 7
    const calls: [string, string][] = [];
    const source: StepsSource = {
      daysBetween: (from, to) => {
        calls.push([from, to]);
        return [...days].filter(([d]) => d >= from && d <= to).map(([localDate, steps]) => ({ localDate, steps }));
      },
    };
    const week2 = assemble(day(15), { steps: source });
    expect(week2.steps.baseline?.dailySteps).toHaveLength(14);
    expect(stepsBaseline(week2.steps.baseline!)).toEqual({ status: 'notEnoughData', daysWithData: 4 });

    const week3 = assemble(day(22), { steps: source });
    expect(week3.steps.baseline).toEqual({ completeWeeks: 3, dailySteps: Array.from({ length: 21 }, (_, i) => (i < 7 ? null : (days.get(day(i + 1)) ?? null))) });
    const mean = (3000 * 2 + [15, 16, 17, 18, 19, 20, 21].reduce((s, n) => s + 5000 + n * 10, 0)) / 9;
    expect(stepsBaseline(week3.steps.baseline!)).toEqual({
      status: 'ok',
      stepsTarget: Math.round(mean / 100) * 100,
      daysWithData: 9,
    });
    expect(calls).toEqual([
      [day(1), day(14)],
      [day(8), day(21)],
    ]);
  });
});

describe('the trend', () => {
  it('trendChangeKg is this week against last week; sinceStartKg against the start weight', () => {
    for (let n = 1; n <= 28; n++) addWeight(day(n), 72 - n * 0.1);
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
  expect(a.decision).toMatchObject({ formulaBasis: 'average', target: 1700, tdee: 2064.9, medicationMode: true, completeWeeks: 4, asOfDay: 29, windowFromDay: 8 });
  // Research #525 A1: the goal and the current trend go to the decision (no weigh-ins: no trend)
  expect(a.decision).toMatchObject({ goalWeightKg: SAMPLE.goalWeightKg, trendKg: null });
  for (let n = 1; n <= 28; n++) addWeight(day(n), 66 - n * 0.1);
  const withTrend = assemble(day(29));
  expect(withTrend.decision.goalWeightKg).toBe(SAMPLE.goalWeightKg);
  // The unrounded trend at the week's end (sinceStartKg is the same trend, rounded to 3 dp)
  expect(withTrend.decision.trendKg).toBeCloseTo(withTrend.stats.sinceStartKg! + SAMPLE.startWeightKg, 2);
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

describe('planned breaks (pauses.md §3, #981)', () => {
  const addBreak = (fromDate: string, toDate: string, deletedAt: string | null = null) =>
    db.insert(pauses).values({ clientId: id(), updatedAt: NOW, deletedAt, fromDate, toDate }).run();
  const stepsOf = (days: Map<string, number>): StepsSource => ({
    daysBetween: (from, to) => [...days].filter(([d]) => d >= from && d <= to).map(([localDate, steps]) => ({ localDate, steps })),
  });

  it('no break, or a removed one: the inputs are exactly as before (no paused key)', () => {
    addBreak(day(22), day(24), NOW);
    const a = assemble(day(29));
    expect(a.decision).not.toHaveProperty('paused');
    expect(breakHeldOf(decisionInput(a))).toBe(false);
  });

  it('a break in the 3-week window holds the offer, and paused days count as logged for the decision only', () => {
    for (const n of [8, 9, 10, 11, 12, 15, 16, 17, 18, 19]) addMeal(day(n), 1800, 105);
    addMeal(day(22), 1800, 105);
    addBreak(day(23), day(28)); // the rest of week 4
    const a = assemble(day(29));
    expect(a.decision.paused).toBe(true);
    expect(a.decision.loggedDaysPerWeek).toEqual([5, 5, 7]);
    // What the user reads stays what they logged
    expect(a.stats.loggedDays).toBe(1);
    expect(a.ifThen.area.loggedDays).toBe(7);
    expect(breakHeldOf(decisionInput(a))).toBe(true);
  });

  it('the hold lasts while the break is in the last 3 weeks (PM, option a), and ends after', () => {
    addBreak(day(8), day(14)); // week 2
    expect(assemble(day(29)).decision.paused).toBe(true); // week 4's check-in: window weeks 2–4
    // The window starts at day 7(n−3)+1: week 5's is days 15–35, so the break is out of it
    expect(assemble(day(36)).decision).not.toHaveProperty('paused');
  });

  it('a week entirely inside a break is not due; a week only partly inside is', () => {
    addBreak(day(15), day(28)); // weeks 3 and 4
    expect(weekInsideBreak(db, START, 3)).toBe(true);
    expect(weekInsideBreak(db, START, 4)).toBe(true);
    expect(weekInsideBreak(db, START, 5)).toBe(false);
    addBreak(day(36), day(38)); // part of week 6
    expect(weekInsideBreak(db, START, 6)).toBe(false);
  });

  it('the steps ramp: holds over a break, leaves paused days out of the averages and paused weeks out of its weeks at the target', () => {
    const days = new Map<string, number>();
    for (let n = 1; n <= 28; n++) days.set(day(n), n >= 22 && n <= 24 ? 100 : 7000);
    addBreak(day(22), day(24));
    const a = assemble(day(29), { steps: stepsOf(days), profile: { ...SAMPLE, stepsTarget: 6000 } });
    expect(a.steps.ramp).toMatchObject({
      paused: true,
      lastTwoWeeks: [
        { avg: 7000, daysWithData: 7 },
        { avg: 7000, daysWithData: 4 },
      ],
    });
    addBreak(day(8), day(21)); // weeks 2 and 3, whole
    const b = assemble(day(29), { steps: stepsOf(days), profile: { ...SAMPLE, stepsTarget: 6000 } });
    expect(b.steps.ramp?.weeksAtCurrentTarget).toBe(2); // weeks 1 and 4 of 4
  });

  it('the steps baseline waits while either of its 2 weeks is inside a break', () => {
    const days = new Map<string, number>();
    for (let n = 1; n <= 21; n++) days.set(day(n), 6000);
    addBreak(day(15), day(21)); // week 3, whole
    expect(assemble(day(22), { steps: stepsOf(days) }).steps.baseline).toBeNull();
  });
});
