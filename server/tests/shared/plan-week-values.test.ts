/**
 * Per-week reps and lighter-week weights (docs/contracts/plan-week-values.md, #1003): repsInWeek, the
 * schema's rules at their paths, lighterLoadOf and dropsOnLighterWeek, lighterWeight's vectors, and
 * progressionHint's lighterPct and previousRange. Synthetic plans and sets.
 */
import { TrainingPlanInput, dropsOnLighterWeek, exerciseLoad, lighterLoadOf, lighterWeight, progressionHint, repsInWeek, type LoggedSet } from '../../src/shared/gym';

const lift = (over: Record<string, unknown> = {}) => ({ key: 'a-1', exerciseId: 'leg-press', sets: 3, optionalSets: 0, repMin: 6, repMax: 8, restSec: 90, warmup: false, progression: 'double' as const, ...over });
const plan = (lifts: unknown[], over: Record<string, unknown> = {}) => ({
  clientId: '0f2b5c3e-8f7a-4a1b-9c2d-3e4f5a6b7c8d',
  name: 'Block plan',
  source: 'scratch',
  templateId: null,
  weeks: 12,
  days: [{ key: 'a', name: 'Day', lifts, warmupMin: 5, finisherMin: 0 }],
  weekdays: null,
  lighterWeeks: [4, 8, 12],
  weekSets: [],
  active: false,
  ...over,
});
const paths = (p: ReturnType<typeof plan>) => {
  const r = TrainingPlanInput.safeParse(p);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};

describe('repsInWeek (§1)', () => {
  const blocks = lift({ repMin: 3, repMax: 5, repsByWeek: [{ fromWeek: 5, repMin: 4, repMax: 6 }, { fromWeek: 1, repMin: 5, repMax: 8 }, { fromWeek: 9, repMin: 3, repMax: 5 }] });
  const p = { weeks: 12 };
  it('no entries: the lift’s own range', () => {
    expect(repsInWeek(p, lift(), 3)).toEqual({ repMin: 6, repMax: 8 });
  });
  it('the latest entry at or before the week, whatever the list order', () => {
    expect(repsInWeek(p, blocks, 1)).toEqual({ repMin: 5, repMax: 8 });
    expect(repsInWeek(p, blocks, 4)).toEqual({ repMin: 5, repMax: 8 });
    expect(repsInWeek(p, blocks, 5)).toEqual({ repMin: 4, repMax: 6 });
    expect(repsInWeek(p, blocks, 11)).toEqual({ repMin: 3, repMax: 5 });
  });
  it('an entry from a later week leaves the earlier weeks on the lift’s own range', () => {
    expect(repsInWeek(p, lift({ repsByWeek: [{ fromWeek: 6, repMin: 10, repMax: 12 }] }), 2)).toEqual({ repMin: 6, repMax: 8 });
  });
  it('a week past the plan’s end reads as its last', () => {
    expect(repsInWeek(p, blocks, 40)).toEqual({ repMin: 3, repMax: 5 });
  });
});

describe('the schema (§1, §2)', () => {
  it('per-week reps and the loads parse', () => {
    expect(paths(plan([lift({ repsByWeek: [{ fromWeek: 1, repMin: 5, repMax: 8 }], lighterLoadPct: 85 })], { lighterLoadPct: 90 }))).toEqual([]);
    expect(paths(plan([lift()], { lighterLoadPct: null }))).toEqual([]);
  });
  it.each([
    ['repMax below repMin', lift({ repsByWeek: [{ fromWeek: 1, repMin: 8, repMax: 5 }] }), 'days.0.lifts.0.repsByWeek.0.repMax'],
    ['a repeated fromWeek', lift({ repsByWeek: [{ fromWeek: 2, repMin: 5, repMax: 8 }, { fromWeek: 2, repMin: 4, repMax: 6 }] }), 'days.0.lifts.0.repsByWeek.1'],
    ['25 entries', lift({ repsByWeek: Array.from({ length: 25 }, (_, i) => ({ fromWeek: (i % 24) + 1, repMin: 5, repMax: 8 })) }), 'days.0.lifts.0.repsByWeek'],
    ['a lift load of 49', lift({ lighterLoadPct: 49 }), 'days.0.lifts.0.lighterLoadPct'],
    ['a lift load of 96', lift({ lighterLoadPct: 96 }), 'days.0.lifts.0.lighterLoadPct'],
    ['a lift load of 72.5', lift({ lighterLoadPct: 72.5 }), 'days.0.lifts.0.lighterLoadPct'],
  ])('%s is a 400 at its path', (_n, l, path) => {
    expect(paths(plan([l]))).toContain(path);
  });
  it('a plan load out of 50–95 is a 400 at lighterLoadPct', () => {
    expect(paths(plan([lift()], { lighterLoadPct: 96 }))).toEqual(['lighterLoadPct']);
  });
  it('a fromWeek past the plan’s weeks is a 400 (planIssues, on the merged plan)', () => {
    expect(paths(plan([lift({ repsByWeek: [{ fromWeek: 13, repMin: 5, repMax: 8 }] })]))).toEqual(['days.0.lifts.0.repsByWeek.0.fromWeek']);
  });
});

describe('lighterLoadOf and dropsOnLighterWeek (§2)', () => {
  it('a lift’s own load overrides the plan’s; null everywhere is none', () => {
    expect(lighterLoadOf({ lighterLoadPct: 90 }, { lighterLoadPct: 85 })).toBe(85);
    expect(lighterLoadOf({ lighterLoadPct: 90 }, {})).toBe(90);
    expect(lighterLoadOf({ lighterLoadPct: null }, { lighterLoadPct: null })).toBeNull();
  });
  it('only an external-load lift on double progression drops (App 1)', () => {
    expect(exerciseLoad('assisted-pullup')).toBe('assisted');
    expect(dropsOnLighterWeek({ exerciseId: 'leg-press', progression: 'double' })).toBe(true);
    expect(dropsOnLighterWeek({ exerciseId: 'assisted-pullup', progression: 'double' })).toBe(false);
    expect(dropsOnLighterWeek({ exerciseId: 'leg-press', progression: 'reps' })).toBe(false);
    expect(dropsOnLighterWeek({ exerciseId: 'leg-press', progression: 'none' })).toBe(false);
  });
});

describe('lighterWeight (§2’s vectors)', () => {
  it.each([
    [100, 2.5, 90, 90],
    [102.5, 5, 90, 87.5],
    [37.5, 5, 90, 32.5],
    [4, 2, 90, 2],
    [2, 2, 90, null],
    [60, 2.5, 85, 50],
  ])('W %s, inc %s, %s%% → %s', (W, inc, pct, out) => {
    expect(lighterWeight(W, pct, inc)).toBe(out);
  });
});

const set = (weight: number, reps: number, over: Partial<LoggedSet> = {}): LoggedSet => ({ weight, unit: 'kg', reps, done: true, warmup: false, ...over }) as LoggedSet;
const inc = { value: 2.5, unit: 'kg' as const };

describe('progressionHint (§2a)', () => {
  const last = [set(100, 8), set(100, 8), set(100, 8)];
  it('without the new inputs, today’s hint', () => {
    expect(progressionHint({ lastSessionSets: last, increment: inc, previousTopWeight: null, repRange: { min: 6, max: 8 } })).toMatchObject({ type: 'addWeight', nextWeight: 102.5 });
  });
  it('on a lighter week: stepped down from today’s weight, type lighter, never addWeight', () => {
    const h = progressionHint({ lastSessionSets: last, increment: inc, previousTopWeight: null, repRange: { min: 6, max: 8 }, lighterPct: 90 });
    expect(h).toEqual({ type: 'lighter', nextWeight: lighterWeight(102.5, 90, 2.5), unit: 'kg', targetReps: 8, copyKey: 'hint.lighter' });
  });
  it('the floor: no drop and no add, the weight held', () => {
    const h = progressionHint({ lastSessionSets: [set(2.5, 7)], increment: inc, previousTopWeight: null, repRange: { min: 6, max: 8 }, lighterPct: 90 });
    expect(h.type).toBe('hold');
    expect(h).not.toMatchObject({ type: 'addWeight' });
  });
  it('a body-weight lift gets no weight on a lighter week', () => {
    const h = progressionHint({ lastSessionSets: [set(0, 12)], increment: inc, previousTopWeight: null, load: 'bodyweight', repRange: { min: 8, max: 12 }, lighterPct: 90 });
    expect(h).not.toHaveProperty('nextWeight');
  });
  it('at a block change: one step up only if the last full session topped its old range', () => {
    // Old block 5–8, new block 4–6: 8 on every set tops the old range
    expect(progressionHint({ lastSessionSets: last, increment: inc, previousTopWeight: null, repRange: { min: 4, max: 6 }, previousRange: { min: 5, max: 8 } })).toMatchObject({ type: 'addWeight', nextWeight: 102.5 });
    // 6 on every set reaches the new top but not the old one: the same weight
    const six = [set(100, 6), set(100, 6), set(100, 6)];
    expect(progressionHint({ lastSessionSets: six, increment: inc, previousTopWeight: null, repRange: { min: 4, max: 6 }, previousRange: { min: 5, max: 8 } })).toMatchObject({ type: 'hold', nextWeight: 100, targetReps: 6 });
    // Without previousRange (a session with no planWeekNo), today's rule: 6 tops 4–6
    expect(progressionHint({ lastSessionSets: six, increment: inc, previousTopWeight: null, repRange: { min: 4, max: 6 } })).toMatchObject({ type: 'addWeight' });
  });
  it('a rising or equal range is no block change', () => {
    const ten = [set(80, 10), set(80, 10)];
    expect(progressionHint({ lastSessionSets: ten, increment: inc, previousTopWeight: null, repRange: { min: 8, max: 10 }, previousRange: { min: 6, max: 8 } })).toMatchObject({ type: 'addWeight' });
  });
});
