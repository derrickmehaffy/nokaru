/**
 * A saved custom-plan session's name (training-plans.md §5): the day's name and plan week from the plan
 * on this phone (a removed plan included), "Your plan" when the plan isn't here, never "Full body".
 * Synthetic names only.
 */
import { createMemoryDb } from '@/data/db.memory';
import type { Db } from '@/data/db';
import { recentRow } from '../MoveSummary';
import { nextTimeLines } from '../reviewNextTime';
import type { WorkoutSessionRow, WorkoutSet } from '../schema';
import { savedPlanTitle, sessionTitle } from '../sessionTitle';
import { savedPlanDay } from '../trainingPlans';
import { trainingPlans } from '../trainingPlansSchema';

const lift = (key: string, exerciseId: string, extra: Record<string, unknown> = {}) => ({ key, exerciseId, sets: 2, optionalSets: 0, repMin: 6, repMax: 10, restSec: 90, warmup: false, progression: 'double', ...extra });
const DAYS = [
  { key: 'a', name: 'Pull day', warmupMin: 0, finisherMin: 0, lifts: [lift('a-row', 'seated-row'), lift('a-curl', 'db-curl', { progression: 'none' })] },
  { key: 'b', name: 'Push day', warmupMin: 0, finisherMin: 0, lifts: [lift('b-chest', 'chest-press', { progression: 'reps' })] },
];
let db: Db;
beforeEach(() => {
  db = createMemoryDb();
});
const insertPlan = (extra: Record<string, unknown> = {}) =>
  db.insert(trainingPlans)
    .values({ clientId: 'p1', documentId: 'plandoc1', updatedAt: '2026-12-17T15:00:00.000Z', deletedAt: null, name: 'Example plan', source: 'scratch', templateId: null, weeks: 4, days: DAYS, weekdays: null, lighterWeeks: [], weekSets: [], active: true, revision: 2, ...extra } as never)
    .run();

const set = (exerciseId: string, setIndex: number, reps: number, weight = 100): WorkoutSet => ({ exerciseId, setIndex, warmup: false, weight, unit: 'lb', reps, done: true }) as WorkoutSet;
const session = (extra: Partial<WorkoutSessionRow> = {}): WorkoutSessionRow =>
  ({
    clientId: 's1',
    documentId: 'd1',
    updatedAt: '2026-12-17T15:00:00.000Z',
    deletedAt: null,
    localDate: '2026-12-17',
    startedAt: '2026-12-17T14:00:00.000Z',
    endedAt: '2026-12-17T15:00:00.000Z',
    sequenceNo: 5,
    planWeek: 2,
    sets: [set('seated-row', 1, 10), set('seated-row', 2, 10)],
    cardio: [],
    planId: 'plandoc1',
    planDay: 'a',
    planRevision: 2,
    planWeekNo: 3,
    ...extra,
  }) as WorkoutSessionRow;

describe('the name of a saved plan session', () => {
  it('is its day’s name and plan week, also for a plan removed since', () => {
    insertPlan();
    const row = session();
    expect(sessionTitle({ ...row, plan: savedPlanTitle(row, savedPlanDay(db, row)) })).toBe('Pull day · Week 3');
    expect(recentRow(row, null, savedPlanDay(db, row))).toMatch(/^Pull day · Week 3 · /);
    db.update(trainingPlans).set({ deletedAt: '2026-12-17T16:00:00.000Z', active: false }).run();
    expect(savedPlanDay(db, row)?.name).toBe('Pull day');
  });

  it('reads "Your plan · Week N" when the plan isn’t on this phone, never "Full body"', () => {
    const row = session();
    expect(savedPlanDay(db, row)).toBeNull();
    expect(sessionTitle(row)).toBe('Your plan · Week 3');
    expect(recentRow(row)).toMatch(/^Your plan · Week 3 · /);
  });

  it('a built-in session keeps its name', () => {
    const row = session({ planId: null, planDay: null, planRevision: null, planWeekNo: null });
    expect(sessionTitle(row)).toBe('Full body · Week 2');
  });
});

describe('the review’s "Next time" on a plan session (training-plans.md §6)', () => {
  it('follows the plan lift’s range: 10 on every set is an increase on 6–10, a hold on the built-in 8–12', () => {
    insertPlan();
    const row = session();
    expect(nextTimeLines(row, [row], savedPlanDay(db, row)).get('seated-row')?.text).toBe('Next time: try 105 lb');
    expect(nextTimeLines(row, [row]).get('seated-row')?.text).toBe('Next time: same weight, aim for 12 on every set');
  });

  it('none gives no line; reps never more weight', () => {
    insertPlan();
    const curl = session({ sets: [set('db-curl', 1, 10, 20), set('db-curl', 2, 10, 20)] });
    expect(nextTimeLines(curl, [curl], savedPlanDay(db, curl)).has('db-curl')).toBe(false);
    const push = session({ planDay: 'b', sets: [set('chest-press', 1, 10), set('chest-press', 2, 10)] });
    expect(nextTimeLines(push, [push], savedPlanDay(db, push)).get('chest-press')?.text).toBe('Next time: same weight, aim for 10 on every set');
  });
});
