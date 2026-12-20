/**
 * Supersets and paired lifts, the shared rules (docs/contracts/supersets.md §1, §3, §4, §8; #956):
 * the plan's groups and planIssues' paths, the session's groups, the check and the pruning, the live
 * snapshot's group and do_later moving a group. Synthetic plans and sets.
 */
import { PLAN_SUPERSETS_MAX, PlanDay, TrainingPlanInput, planGroupOf, planIssues } from '../../src/shared/gym';
import { LIVE_MAX_GROUPS, LiveSnapshot, projectLive } from '../../src/shared/gym/live';
import { SESSION_SUPERSETS_MAX, SessionSupersets, pruneSupersets, supersetGroupOf, supersetLiftsNotDone } from '../../src/shared/schemas';

const lift = (key: string, exerciseId: string) => ({ key, exerciseId, sets: 3, optionalSets: 0, repMin: 6, repMax: 10, restSec: 90, warmup: false, progression: 'double' as const });
const LIFTS = [lift('a-1', 'leg-press'), lift('a-2', 'seated-leg-curl'), lift('a-3', 'chest-press'), lift('a-4', 'seated-row')];
const group = (keys: string[], over: Record<string, unknown> = {}) => ({ keys, restBetweenSec: 0, restAfterSec: 90, ...over });
const dayWith = (supersets: Array<{ keys: string[] } & Record<string, unknown>>, lifts = LIFTS) => ({ key: 'a', name: 'Day', lifts, warmupMin: 5, finisherMin: 0, supersets });
const plan = (days: unknown[]) => ({ clientId: '0f2b5c3e-8f7a-4a1b-9c2d-3e4f5a6b7c8d', name: 'Short plan', source: 'scratch', templateId: null, weeks: 4, days, weekdays: null, lighterWeeks: [], weekSets: [], active: false });
const paths = (p: ReturnType<typeof plan>) => {
  const parsed = TrainingPlanInput.safeParse(p);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
};

describe('the plan field (§1)', () => {
  it('a pair and a tri-set of adjacent lifts, in order, parse; absent and [] are no groups', () => {
    expect(paths(plan([dayWith([group(['a-1', 'a-2']), group(['a-3', 'a-4'])])]))).toEqual([]);
    expect(paths(plan([dayWith([group(['a-2', 'a-3', 'a-4'])])]))).toEqual([]);
    expect(paths(plan([dayWith([])]))).toEqual([]);
    const { supersets: _none, ...bare } = dayWith([]);
    expect(paths(plan([bare]))).toEqual([]);
  });

  it.each([
    ['a key from another day', [group(['a-1', 'b-1'])]],
    ['a repeated key', [group(['a-1', 'a-1'])]],
    ['a lift in two groups', [group(['a-1', 'a-2']), group(['a-2', 'a-3'])]],
    ['lifts that aren’t adjacent', [group(['a-1', 'a-3'])]],
    ['keys out of the day’s order', [group(['a-2', 'a-1'])]],
    ['1 key', [group(['a-1'])]],
    ['4 keys', [group(['a-1', 'a-2', 'a-3', 'a-4'])]],
  ])('%s is a 400 at days[i].supersets[j].keys', (_n, supersets) => {
    const days = [dayWith(supersets), { key: 'b', name: 'Other', lifts: [lift('b-1', 'goblet-squat')], warmupMin: 5, finisherMin: 0 }];
    const got = paths(plan(days));
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((p) => /^days\.0\.supersets\.\d\.keys(\.\d)?$/.test(p))).toBe(true);
  });

  it.each([
    ['restBetweenSec', -1],
    ['restBetweenSec', 121],
    ['restBetweenSec', 2.5],
    ['restAfterSec', 14],
    ['restAfterSec', 601],
  ])('%s %s is a 400 at its own path', (field, value) => {
    expect(paths(plan([dayWith([group(['a-1', 'a-2'], { [field]: value })])]))).toEqual([`days.0.supersets.0.${field}`]);
  });

  it(`at most ${PLAN_SUPERSETS_MAX} groups a day: 8 is a 400 at days[i].supersets`, () => {
    const lifts = Array.from({ length: 14 }, (_, i) => lift(`k-${i}`, ['leg-press', 'seated-leg-curl', 'chest-press', 'seated-row', 'goblet-squat', 'lat-pulldown', 'leg-extension'][i % 7]));
    // the lifts once a day each is PlanDay's own rule; this checks the group cap only
    const day = { ...dayWith([], lifts), supersets: Array.from({ length: 8 }, (_, i) => group([`k-${i}`, `k-${i + 1}`])) };
    expect(PlanDay.safeParse(day).error?.issues.some((i) => i.path.join('.') === 'supersets')).toBe(true);
  });

  it('planIssues alone gives the cross-field paths (the server runs it on a merged PUT)', () => {
    const issues = planIssues(plan([dayWith([group(['a-1', 'a-3'])])]) as never);
    expect(issues.map((i) => i.path.join('.'))).toEqual(['days.0.supersets.0.keys']);
  });
});

describe('planGroupOf (§5): only groups valid on the day count, numbered from 1', () => {
  it('numbers each grouped key, and leaves a lift outside the day, a repeat or a non-adjacent group out', () => {
    expect([...planGroupOf(dayWith([group(['a-1', 'a-2']), group(['a-3', 'a-4'])]))]).toEqual([
      ['a-1', 1],
      ['a-2', 1],
      ['a-3', 2],
      ['a-4', 2],
    ]);
    // A read whose lifts were filtered (SEC-036) keeps no group naming a lift it dropped
    expect(planGroupOf(dayWith([group(['a-1', 'a-2'])], [LIFTS[0], LIFTS[2]])).size).toBe(0);
    expect(planGroupOf(dayWith([group(['a-1', 'a-3']), group(['a-1', 'a-1']), group(['a-3', 'a-4'])]))).toEqual(new Map([['a-3', 1], ['a-4', 1]]));
  });
});

type S = { exerciseId: string; swapId?: string | null; warmup: boolean; done: boolean };
const done = (exerciseId: string, over: Partial<S> = {}): S => ({ exerciseId, swapId: null, warmup: false, done: true, ...over });

describe('the session field (§3)', () => {
  it(`2–3 distinct ids a group, each in one group, at most ${SESSION_SUPERSETS_MAX} groups`, () => {
    expect(SessionSupersets.safeParse([{ exerciseIds: ['chest-press', 'db-row'] }, { exerciseIds: ['leg-press', 'seated-leg-curl', 'calf-raise'] }]).success).toBe(true);
    expect(SessionSupersets.safeParse([{ exerciseIds: ['chest-press'] }]).success).toBe(false);
    expect(SessionSupersets.safeParse([{ exerciseIds: ['a', 'b', 'c', 'd'] }]).success).toBe(false);
    expect(SessionSupersets.safeParse([{ exerciseIds: ['chest-press', 'chest-press'] }]).success).toBe(false);
    expect(SessionSupersets.safeParse([{ exerciseIds: ['a', 'b'] }, { exerciseIds: ['b', 'c'] }]).success).toBe(false);
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ exerciseIds: [`x-${i}a`, `x-${i}b`] }));
    expect(SessionSupersets.safeParse(many(11)).success).toBe(true);
    expect(SessionSupersets.safeParse(many(12)).success).toBe(false);
  });

  it('a sent group needs a done working set for every id: a warm-up, an undone set or a swapId alone doesn’t count', () => {
    const sets = [done('chest-press', { swapId: 'barbell-bench-press' }), done('db-row'), done('leg-press', { warmup: true }), done('seated-leg-curl', { done: false })];
    expect(supersetLiftsNotDone([{ exerciseIds: ['chest-press', 'db-row'] }], sets)).toEqual([]);
    expect(supersetLiftsNotDone([{ exerciseIds: ['chest-press', 'db-row'] }, { exerciseIds: ['leg-press', 'db-row'] }], sets)).toEqual([1]);
    expect(supersetLiftsNotDone([{ exerciseIds: ['seated-leg-curl', 'chest-press'] }], sets)).toEqual([0]);
    expect(supersetLiftsNotDone([{ exerciseIds: ['barbell-bench-press', 'db-row'] }], sets)).toEqual([0]);
  });

  it('pruning drops ids with no done working set, then groups under 2, and never throws', () => {
    const sets = [done('chest-press'), done('db-row'), done('leg-press'), done('seated-leg-curl', { done: false })];
    expect(pruneSupersets([{ exerciseIds: ['chest-press', 'db-row'] }, { exerciseIds: ['leg-press', 'seated-leg-curl'] }], sets)).toEqual([{ exerciseIds: ['chest-press', 'db-row'] }]);
    expect(pruneSupersets([{ exerciseIds: ['chest-press', 'db-row', 'seated-leg-curl'] }], sets)).toEqual([{ exerciseIds: ['chest-press', 'db-row'] }]);
    // Anything stored that isn't a group is dropped, not echoed (SEC-035)
    expect(pruneSupersets([null, 'x', { exerciseIds: 'chest-press' }, { exerciseIds: ['chest-press', 7, 'db-row'] }], sets)).toEqual([{ exerciseIds: ['chest-press', 'db-row'] }]);
    expect(pruneSupersets(null, sets)).toEqual([]);
    expect(pruneSupersets({ not: 'a list' }, sets)).toEqual([]);
  });

  it('supersetGroupOf numbers each id by its group, from 1', () => {
    expect([...supersetGroupOf([{ exerciseIds: ['a', 'b'] }, { exerciseIds: ['c', 'd', 'e'] }])]).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 2],
      ['d', 2],
      ['e', 2],
    ]);
  });
});

describe('the live snapshot and do_later (§4)', () => {
  const ex = (exerciseId: string, n: number, groupNo?: number) => ({
    exerciseId,
    sets: Array.from({ length: n }, (_, i) => ({ setIndex: i, warmup: false, reps: 10, weight: 20, done: false })),
    ...(groupNo !== undefined ? { group: groupNo } : {}),
  });
  const snap = (exercises: ReturnType<typeof ex>[], queue: Array<[string, number]>) => ({
    sessionClientId: '0f2b5c3e-8f7a-4a1b-9c2d-3e4f5a6b7c8d',
    openedAt: '2026-12-20T10:00:00.000Z',
    version: 1,
    units: 'kg' as const,
    current: null,
    next: null,
    restEndsAt: null,
    queue: queue.map(([exerciseId, setIndex]) => ({ exerciseId, setIndex })),
    exercises,
  });

  it(`a group number is 1–${LIVE_MAX_GROUPS}`, () => {
    expect(LiveSnapshot.safeParse(snap([ex('chest-press', 1, 1), ex('db-row', 1, 1)], [])).success).toBe(true);
    expect(LiveSnapshot.safeParse(snap([ex('chest-press', 1, 11)], [])).success).toBe(true);
    expect(LiveSnapshot.safeParse(snap([ex('chest-press', 1, 0)], [])).success).toBe(false);
    expect(LiveSnapshot.safeParse(snap([ex('chest-press', 1, 12)], [])).success).toBe(false);
  });

  const later = { clientId: 'c1', kind: 'do_later' } as never;
  it('do_later on a grouped lift moves the whole group’s queued sets, in order', () => {
    const s = snap([ex('chest-press', 2, 1), ex('db-row', 2, 1), ex('leg-press', 1)], [['chest-press', 0], ['db-row', 0], ['chest-press', 1], ['db-row', 1], ['leg-press', 0]]);
    expect(projectLive(s, [later]).queue.map((r) => `${r.exerciseId}:${r.setIndex}`)).toEqual(['leg-press:0', 'chest-press:0', 'db-row:0', 'chest-press:1', 'db-row:1']);
  });

  it('with one lift of the pair finished, only its partner’s sets move', () => {
    const s = snap([ex('chest-press', 2, 1), ex('db-row', 3, 1), ex('leg-press', 1)], [['db-row', 2], ['leg-press', 0]]);
    expect(projectLive(s, [later]).queue.map((r) => `${r.exerciseId}:${r.setIndex}`)).toEqual(['leg-press:0', 'db-row:2']);
  });

  it('an ungrouped lift moves alone, as before', () => {
    const s = snap([ex('chest-press', 1, 1), ex('db-row', 1, 1), ex('leg-press', 2)], [['leg-press', 0], ['chest-press', 0], ['leg-press', 1], ['db-row', 0]]);
    expect(projectLive(s, [later]).queue.map((r) => `${r.exerciseId}:${r.setIndex}`)).toEqual(['chest-press:0', 'db-row:0', 'leg-press:0', 'leg-press:1']);
  });

  it('skip_lift skips the one lift; its partner stays', () => {
    const s = snap([ex('chest-press', 1, 1), ex('db-row', 1, 1)], [['chest-press', 0], ['db-row', 0]]);
    expect(projectLive(s, [{ clientId: 'c2', kind: 'skip_lift', expectedExercise: 'chest-press' } as never]).queue).toEqual([{ exerciseId: 'db-row', setIndex: 0 }]);
  });
});
