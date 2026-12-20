/**
 * "Do this again" with added lifts (lift library design, PM call 1): a repeat adds again the lifts
 * added to that session (with a done working set), with that session's set count and, for "same",
 * its weight; then the user's kept lifts not already there. Pure: repeatPlanOf and createRepeatDraft.
 */
import { PRESETS, SLOTS } from '@nokaru/shared';

import { addLift, createDraft, createRepeatDraft, doAddedAnyway, repeatPlanOf, skipAddedLift, toSessionInput, updateAdded, type GymDraft } from '../draft';
import { estimateMinutes, MIN_PER_LIFT, MIN_PER_SET, MIN_PER_WARMUP_SET } from '../preview';
import type { SlotId } from '../library';
import type { WorkoutSessionRow } from '../schema';

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const DEADLIFT = 'barbell-deadlift';

/** A saved session 4 with the leg press done, the deadlift added and done (3 working sets at 95), and the dumbbell row added but not done. */
const source = (): Pick<WorkoutSessionRow, 'clientId' | 'sequenceNo' | 'localDate' | 'sets'> => {
  let d: GymDraft = createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000e1', sequenceNo: 4, localDate: '2026-11-28', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });
  d = { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], weightText: '100', sets: d.exercises['leg-press'].sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T })) } } };
  d = addLift(addLift(d, DEADLIFT), 'db-row');
  d = updateAdded(d, DEADLIFT, (a) => ({
    ...a,
    weightText: '95',
    sets: [...a.sets.filter((s) => s.warmup), ...[1, 2, 3].map((i) => ({ setIndex: i, warmup: false, reps: 10, done: true, doneAt: T + i }))],
  }));
  const input = toSessionInput(d, T + 3600_000);
  return { clientId: input.clientId, sequenceNo: 4, localDate: '2026-11-28', sets: input.sets };
};

const repeat = (over: Partial<Parameters<typeof createRepeatDraft>[0]> = {}) =>
  createRepeatDraft({ source: source(), fill: 'same', clientId: 'c0000000-0000-4000-8000-0000000000e2', sequenceNo: 4, localDate: '2026-11-29', now: T, gym: null, last: {}, withAdded: true, ...over });

describe('repeatPlanOf', () => {
  it('records the added lifts with a done working set and their counts; one never done is left out', () => {
    const { plan } = repeatPlanOf(source(), 'same');
    expect(plan.added).toEqual([{ id: DEADLIFT, sets: 3 }]);
    expect(plan.weights[DEADLIFT]).toEqual({ weight: 95, unit: 'lb' });
    // The plan slots are as before
    expect(plan.picks['leg-press']).toBe('leg-press');
  });
});

describe('createRepeatDraft with added lifts', () => {
  it('adds them again after the plan lifts, with that session’s set count and, for "same", its weight', () => {
    const d = repeat();
    expect(d.added?.map((a) => a.id)).toEqual([DEADLIFT]);
    const a = d.added![0];
    expect(a.sets.filter((s) => !s.warmup)).toHaveLength(3);
    expect(a.sets.every((s) => !s.done)).toBe(true);
    expect(a.weightText).toBe('95');
  });

  it('"next" pre-fills from the lift’s own history instead (none: a barbell lift starts at the empty bar)', () => {
    expect(repeat({ fill: 'next' }).added![0].weightText).toBe('45');
  });

  it('none while the server doesn’t take added lifts', () => {
    expect(repeat({ withAdded: false, kept: ['db-row'] }).added).toBeUndefined();
  });

  it('kept lifts follow, never twice; a repeated lift the user keeps reads as Kept (QA 1 on #790)', () => {
    const d = repeat({ kept: [DEADLIFT, 'db-row'] });
    expect(d.added?.map((a) => a.id)).toEqual([DEADLIFT, 'db-row']);
    expect(d.added![1].kept).toBe(true);
    expect(d.added![0].kept).toBe(true);
    // Not kept: plain Added
    expect(repeat({ kept: ['db-row'] }).added![0].kept).toBeUndefined();
  });

  it('a lift today’s gym can’t do is "Not set up"; one it can is ready', () => {
    const gymWith = (equipment: unknown) => ({ clientId: 'g1', equipment }) as unknown as Parameters<typeof createRepeatDraft>[0]['gym'];
    // The bodyweight preset has no barbell; big-box with a barbell added has one
    expect(repeat({ gym: gymWith(PRESETS.bodyweight) }).added![0].notSetUp).toBe(true);
    expect(repeat({ gym: gymWith({ ...PRESETS['big-box'], barbell: {} }) }).added![0].notSetUp).toBeUndefined();
  });

  it('a repeat’s added lifts save as added slots like any session’s', () => {
    // No gym is the big-box preset, which has no barbell: done anyway first
    const d = doAddedAnyway(repeat(), DEADLIFT);
    const ticked = updateAdded(d, DEADLIFT, (a) => ({ ...a, sets: a.sets.map((s) => (s.warmup ? s : { ...s, done: true, doneAt: T + 5 })) }));
    expect(toSessionInput(ticked, T + 3600_000).slots).toEqual([{ exerciseId: DEADLIFT, added: true, outcome: 'done', order: 1 }]);
  });
});

describe('the time estimate counts added lifts (QA 1 on #794)', () => {
  it('an added lift adds its sets and a changeover; a skipped one adds nothing', () => {
    const base = createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000f1', sequenceNo: 4, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });
    const plus = addLift(base, 'db-row');
    const working = plus.added![0].sets.filter((s) => !s.warmup).length;
    const warm = plus.added![0].sets.length - working;
    // Unrounded, the difference is exactly the added lift's time; rounded to 5 it never goes down
    expect(estimateMinutes(plus)).toBeGreaterThanOrEqual(estimateMinutes(base));
    const exact = working * MIN_PER_SET + warm * MIN_PER_WARMUP_SET + MIN_PER_LIFT;
    expect(exact).toBeGreaterThanOrEqual(5);
    expect(estimateMinutes(plus)).toBeGreaterThan(estimateMinutes(base));
    expect(estimateMinutes(skipAddedLift(plus, 'db-row', true))).toBe(estimateMinutes(base));
  });
});
