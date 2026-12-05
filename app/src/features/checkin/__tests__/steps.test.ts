/**
 * PR 13: the check-in's steps input comes from daily_steps (features/health). Before this the
 * StepsSource was null and every steps line was hidden (K5 decision 3).
 *
 * Dates are the phone's own days and are injected, so the week alignment must be the same in any
 * zone: `npm run test:tz` runs this file under America/New_York and Pacific/Auckland too (UTC in
 * the main run). Fictional sample user; the vectors' start date 2026-12-07 (a Monday).
 */
import Storage from 'expo-sqlite/kv-store';
import { dateOfTrackingDay, stepsBaseline, type Profile } from '@nokaru/shared';

import { USER_ID_KEY } from '@/auth/accountGuard';
import { createDb, type Db } from '@/data/db';
import { saveDaySteps } from '@/features/health/data';
import { HC_STATE_KEY, resetHealthStateForTests, setHealthState } from '@/features/health/healthState';
import { DEV_STEPS_KEY } from '@/features/health/devSample';
import { insertSampleSteps, removeSampleSteps } from '@/features/health/devSteps';
import { buildCheckInWeek, cachedCheckInWeek, checkInStepsSource, resetCheckInWeekCache } from '../model';

const START = '2026-12-07';
const day = (n: number) => dateOfTrackingDay(START, n);
/** Week n's check-in Monday (tracking day 7n+1). */
const mondayOfWeek = (n: number) => day(7 * n + 1);

const SAMPLE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-12-07T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1994-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: START,
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'metric',
  timezone: 'UTC',
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
const put = (n: number, steps: number) => saveDaySteps(db, { localDate: day(n), steps, source: 'health_connect' });

beforeEach(() => {
  db = createDb('memory');
  Storage.removeItemSync(HC_STATE_KEY);
  Storage.removeItemSync(DEV_STEPS_KEY);
  Storage.setItemSync(USER_ID_KEY, 'sam1');
  resetHealthStateForTests();
  resetCheckInWeekCache();
});

describe('the check-in reads daily_steps', () => {
  it('nulls before the first steps day: the baseline window has null for days with no row', () => {
    // Steps from tracking day 5 only (connected on day 5)
    for (let n = 5; n <= 14; n++) put(n, 4000 + n * 100);
    const week = buildCheckInWeek(db, { today: mondayOfWeek(2), profile: SAMPLE, steps: checkInStepsSource(db), timeZone: 'UTC' })!;
    expect(week.hasSteps).toBe(true);
    const daily = week.inputs.steps.baseline!.dailySteps;
    expect(daily).toHaveLength(14);
    expect(daily.slice(0, 4)).toEqual([null, null, null, null]);
    expect(daily.slice(4)).toEqual(Array.from({ length: 10 }, (_, i) => 4000 + (i + 5) * 100));
    // 10 days with data: the shared rule sets a baseline from them
    expect(stepsBaseline(week.inputs.steps.baseline!)).toEqual({ status: 'ok', stepsTarget: 5000, daysWithData: 10 });
  });

  it("week alignment: each day counts in its own Monday-to-Sunday week, and only the reviewed week's average shows", () => {
    // Week 1 (days 1–7) high, week 2 (days 8–14) low, and day 15 (the check-in Monday) ignored
    for (let n = 1; n <= 7; n++) put(n, 9000);
    for (let n = 8; n <= 14; n++) put(n, 3000 + n);
    put(15, 20000);
    const week = buildCheckInWeek(db, { today: mondayOfWeek(2), profile: { ...SAMPLE, stepsTarget: 5000 }, steps: checkInStepsSource(db), timeZone: 'UTC' })!;
    expect(week.inputs.stats.avgSteps).toBe(Math.round((3000 * 7 + (8 + 9 + 10 + 11 + 12 + 13 + 14)) / 7));
    expect(week.inputs.steps.ramp!.lastTwoWeeks).toEqual([
      { avg: 9000, daysWithData: 7 },
      { avg: (3000 * 7 + (8 + 9 + 10 + 11 + 12 + 13 + 14)) / 7, daysWithData: 7 },
    ]);
  });

  it('the week boundaries are the same whatever the process zone (Sunday stays in the reviewed week, Monday in the next)', () => {
    put(14, 7777); // Sunday of week 2
    put(15, 1111); // Monday of week 3
    const week = buildCheckInWeek(db, { today: mondayOfWeek(2), profile: SAMPLE, steps: checkInStepsSource(db), timeZone: 'UTC' })!;
    expect(week.inputs.stats.avgSteps).toBe(7777);
    expect(week.inputs.steps.baseline!.dailySteps[13]).toBe(7777);
  });
});

describe('the live check-in week passes the steps source', () => {
  it('neither connected nor any stored day: no steps source (no steps lines, as before)', () => {
    const week = cachedCheckInWeek(db, mondayOfWeek(2), SAMPLE, 1)!;
    expect(week.hasSteps).toBe(false);
    expect(week.inputs.steps).toEqual({ baseline: null, ramp: null });
  });

  it('connected to Health Connect: the steps come from daily_steps', () => {
    setHealthState({ connectedAt: '2026-12-07T09:00:00.000Z', userId: 'sam1' });
    put(10, 5000);
    const week = cachedCheckInWeek(db, mondayOfWeek(2), SAMPLE, 2)!;
    expect(week.hasSteps).toBe(true);
    expect(week.inputs.stats.avgSteps).toBe(5000);
  });

  it('stored days without a connection (another device, or a revoked permission) still count', () => {
    put(9, 6000);
    const week = cachedCheckInWeek(db, mondayOfWeek(2), SAMPLE, 3)!;
    expect(week.hasSteps).toBe(true);
    expect(week.inputs.stats.avgSteps).toBe(6000);
  });

  it('while the developer sample steps are here the check-in gets no steps (they never reach a target or stepsChange)', () => {
    setHealthState({ connectedAt: '2026-12-07T09:00:00.000Z', userId: 'sam1' });
    insertSampleSteps(db, day(14));
    expect(checkInStepsSource(db)).toBeNull();
    expect(cachedCheckInWeek(db, mondayOfWeek(2), SAMPLE, 4)!.hasSteps).toBe(false);
    removeSampleSteps(db);
    expect(checkInStepsSource(db)).not.toBeNull();
  });
});
