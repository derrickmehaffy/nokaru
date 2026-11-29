import fs from 'node:fs';
import path from 'node:path';

import {
  EXERCISE_LIBRARY,
  inclineStep,
  type InclineState,
  progressionHint,
  setsFor,
  slotOf,
  weekOf,
} from '../../src/shared';

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'gym');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(FIXTURES, file), 'utf8'));
const vectors = read('gym-logic-vectors.json') as {
  version: string;
  sequence: Array<{ input: { sequenceNo: number }; expected: unknown }>;
  sets: Array<{ input: { planWeek: number; exercise: string; lighterWeek: boolean }; expected: unknown }>;
  progression: Array<{ name: string; input: Parameters<typeof progressionHint>[0]; expected: unknown }>;
  cardio: Array<{ name: string; input: Parameters<typeof inclineStep>[0]; expected: unknown }>;
};

describe('the research vectors (gym-logic-vectors.json)', () => {
  it('are the agreed set: 40 sequence, 16 sets, 18 progression, 13 cardio', () => {
    expect(vectors.version).toBe('1.0');
    expect([vectors.sequence.length, vectors.sets.length, vectors.progression.length, vectors.cardio.length]).toEqual([40, 16, 18, 13]);
  });

  it.each(vectors.sequence.map((c) => [c.input.sequenceNo, c] as const))('sequence %i', (_n, c) => {
    expect(weekOf(c.input.sequenceNo)).toEqual(c.expected);
  });

  it.each(vectors.sets.map((c) => [`week ${c.input.planWeek} ${c.input.exercise}${c.input.lighterWeek ? ' (lighter)' : ''}`, c] as const))(
    'sets: %s',
    (_name, c) => {
      expect(setsFor(c.input)).toEqual(c.expected);
    },
  );

  it.each(vectors.progression.map((c) => [c.name, c] as const))('progression: %s', (_name, c) => {
    expect(progressionHint(c.input)).toEqual(c.expected);
  });

  it.each(vectors.cardio.map((c) => [c.name, c] as const))('incline walk: %s', (_name, c) => {
    expect(inclineStep(c.input)).toEqual(c.expected);
  });
});

describe('beyond the vectors', () => {
  it('weekOf refuses a sequence number below 1 or not whole', () => {
    expect(() => weekOf(0)).toThrow(RangeError);
    expect(() => weekOf(1.5)).toThrow(RangeError);
  });

  it("a swap follows its slot's sets: the shoulder-press swaps stay at 2 from week 2", () => {
    for (const id of ['db-shoulder-press', 'high-incline-db-press', 'standing-db-press', 'band-overhead-press']) {
      expect(slotOf(id)).toBe('shoulder-press');
      expect(setsFor({ planWeek: 2, exercise: id, lighterWeek: false })).toEqual({ requiredSets: 2, optionalSets: 0, maxSets: 2 });
    }
    expect(slotOf('goblet-squat')).toBe('leg-press');
    expect(setsFor({ planWeek: 2, exercise: 'goblet-squat', lighterWeek: false })).toEqual({ requiredSets: 2, optionalSets: 1, maxSets: 3 });
    expect(slotOf('not-an-exercise')).toBeNull();
  });

  it('progression answers in the increment unit when the history was logged in lb', () => {
    const hint = progressionHint({
      lastSessionSets: [{ weight: 121.25, unit: 'lb', reps: 12, done: true, warmup: false }],
      increment: { value: 5, unit: 'kg' },
      previousTopWeight: null,
    });
    expect(hint).toEqual({ type: 'addWeight', nextWeight: 60, unit: 'kg', copyKey: 'hint.addWeight' });
  });

  it('a back-off answers the previous top weight in the increment unit', () => {
    const hint = progressionHint({
      lastSessionSets: [{ weight: 50, unit: 'kg', reps: 6, done: true, warmup: false }],
      increment: { value: 10, unit: 'lb' },
      previousTopWeight: { weight: 45, unit: 'kg' },
    });
    expect(hint).toEqual({ type: 'backOff', nextWeight: 99.2, unit: 'lb', copyKey: 'hint.backOff' });
  });
});

describe('the bundled exercise library (single source, D6)', () => {
  it('equals tests/fixtures/gym/exercise-library.json', () => {
    expect(JSON.parse(JSON.stringify(EXERCISE_LIBRARY))).toEqual(read('exercise-library.json'));
  });

  it('has the program order the slots come from', () => {
    expect(EXERCISE_LIBRARY.program.order).toContain('shoulder-press');
  });
});

/**
 * The fixtures are verbatim copies of the research files. Where the research folder is available
 * (the main checkout, or NOKARU_RESEARCH_DIR), any difference fails: update the fixtures (and
 * regenerate library.ts) deliberately, never by drift. In CI the folder is absent (git-ignored).
 */
describe('fixtures match the research library', () => {
  const candidates = [process.env.NOKARU_RESEARCH_DIR, path.join(__dirname, '..', '..', '..', 'docs', 'research', 'library')].filter(
    (d): d is string => !!d,
  );
  const dir = candidates.find((d) => fs.existsSync(path.join(d, 'gym-logic-vectors.json')));
  const files = ['gym-logic-vectors.json', 'exercise-library.json'];

  (dir ? it.each(files) : it.skip.each(files))('%s is unchanged', (file) => {
    expect(fs.readFileSync(path.join(FIXTURES, file), 'utf8')).toBe(fs.readFileSync(path.join(dir!, file), 'utf8'));
  });
});

/**
 * inclineStep safety and the 7-day gap (proposed for gym-logic-vectors.json): a hard or painful walk
 * always steps back, even right after a change; steps up are limited by calendar days since the
 * last change, not by plan week, so a walks-only user still progresses weekly.
 */
describe('inclineStep: safety first, and one step up per 7 days', () => {
  const easy = { rating: 'easy' as const, painOverADay: false };
  const afterUp = { durationMin: 40, peakInclinePct: 6, lastChange: 'duration' as const };

  it.each<[string, Parameters<typeof inclineStep>[0], unknown]>([
    ['pain right after a same-week step up → step back (changedThisWeek)', { state: afterUp, lastSession: { rating: 'easy', painOverADay: true }, planWeek: 9, changedThisWeek: true }, { action: 'stepBack', durationMin: 35, peakInclinePct: 6, lastChange: null }],
    ['hard right after a same-week step up → step back (changedThisWeek)', { state: afterUp, lastSession: { rating: 'hard', painOverADay: false }, planWeek: 9, changedThisWeek: true }, { action: 'stepBack', durationMin: 35, peakInclinePct: 6, lastChange: null }],
    ['very hard the day after an incline step up → step back (dates)', { state: { durationMin: 35, peakInclinePct: 6, lastChange: 'incline' }, lastSession: { rating: 'veryHard', painOverADay: false }, planWeek: 9, lastChangeDate: '2026-12-07', today: '2026-12-08' }, { action: 'stepBack', durationMin: 35, peakInclinePct: 5, lastChange: null }],
    ['easy 6 days after a change → hold', { state: afterUp, lastSession: easy, planWeek: 9, lastChangeDate: '2026-12-01', today: '2026-12-07' }, { action: 'hold', durationMin: 40, peakInclinePct: 6, lastChange: 'duration' }],
    ['easy 7 days after a change → step up', { state: afterUp, lastSession: easy, planWeek: 9, lastChangeDate: '2026-12-01', today: '2026-12-08' }, { action: 'progress', durationMin: 40, peakInclinePct: 7, lastChange: 'incline' }],
    ['7 days across a year end → step up', { state: afterUp, lastSession: easy, planWeek: 9, lastChangeDate: '2026-12-29', today: '2027-01-05' }, { action: 'progress', durationMin: 40, peakInclinePct: 7, lastChange: 'incline' }],
    ['a step back counts as a change: easy 3 days later → hold', { state: { durationMin: 35, peakInclinePct: 6, lastChange: null }, lastSession: easy, planWeek: 9, lastChangeDate: '2026-12-05', today: '2026-12-08' }, { action: 'hold', durationMin: 35, peakInclinePct: 6, lastChange: null }],
    ['with today, the dates decide and changedThisWeek is ignored', { state: afterUp, lastSession: easy, planWeek: 9, changedThisWeek: true, lastChangeDate: null, today: '2026-12-08' }, { action: 'progress', durationMin: 40, peakInclinePct: 7, lastChange: 'incline' }],
  ])('%s', (_name, input, expected) => {
    expect(inclineStep(input)).toEqual(expected);
  });

  describe('the unlock: plan week 5, or 28 days after the first walk with 6 walks logged', () => {
    const start = { durationMin: 25, peakInclinePct: 4, lastChange: null };
    it.each<[string, Parameters<typeof inclineStep>[0], unknown]>([
      ['walks only: day 27 after the first walk, 8 walks → locked', { state: start, lastSession: easy, planWeek: 1, firstWalkDate: '2026-12-01', walksLogged: 8, lastChangeDate: null, today: '2026-12-28' }, { action: 'locked', durationMin: 25, peakInclinePct: 4 }],
      ['walks only: day 28 after the first walk, 6 walks → unlocked, step up', { state: start, lastSession: easy, planWeek: 1, firstWalkDate: '2026-12-01', walksLogged: 6, lastChangeDate: null, today: '2026-12-29' }, { action: 'progress', durationMin: 30, peakInclinePct: 4, lastChange: 'duration' }],
      ['walks only: day 28 but only 5 walks → locked', { state: start, lastSession: easy, planWeek: 1, firstWalkDate: '2026-12-01', walksLogged: 5, lastChangeDate: null, today: '2026-12-29' }, { action: 'locked', durationMin: 25, peakInclinePct: 4 }],
      ['walks only: one walk, then 4 weeks off → locked', { state: start, lastSession: easy, planWeek: 1, firstWalkDate: '2026-12-01', walksLogged: 1, lastChangeDate: null, today: '2027-01-05' }, { action: 'locked', durationMin: 25, peakInclinePct: 4 }],
      ['walks only: day 28 with no walksLogged given → locked (counts as 0)', { state: start, lastSession: easy, planWeek: 1, firstWalkDate: '2026-12-01', lastChangeDate: null, today: '2026-12-29' }, { action: 'locked', durationMin: 25, peakInclinePct: 4 }],
      ['walks only: the first decision after unlocking, no structured walk yet → hold at the start', { state: start, lastSession: null, planWeek: 1, firstWalkDate: '2026-12-01', walksLogged: 9, lastChangeDate: null, today: '2026-12-29' }, { action: 'hold', durationMin: 25, peakInclinePct: 4, lastChange: null }],
      ['strength only (no first walk): week 4 → locked, as before', { state: start, lastSession: easy, planWeek: 4, firstWalkDate: null, lastChangeDate: null, today: '2026-12-29' }, { action: 'locked', durationMin: 25, peakInclinePct: 4 }],
      ['strength only (no first walk): week 5 → unlocked, as before', { state: start, lastSession: easy, planWeek: 5, firstWalkDate: null, lastChangeDate: null, today: '2026-12-29' }, { action: 'progress', durationMin: 30, peakInclinePct: 4, lastChange: 'duration' }],
      ['week 5 unlocks even 3 days after the first walk', { state: start, lastSession: easy, planWeek: 5, firstWalkDate: '2026-12-26', lastChangeDate: null, today: '2026-12-29' }, { action: 'progress', durationMin: 30, peakInclinePct: 4, lastChange: 'duration' }],
      ['firstWalkDate without today → plan week only (as today)', { state: start, lastSession: easy, planWeek: 1, firstWalkDate: '2026-01-01', changedThisWeek: false }, { action: 'locked', durationMin: 25, peakInclinePct: 4 }],
    ])('%s', (_name, input, expected) => {
      expect(inclineStep(input)).toEqual(expected);
    });
  });

  it('a walks-only user (plan week stuck at 6) steps up once a week over 3 calendar weeks', () => {
    let state: InclineState = { durationMin: 25, peakInclinePct: 4, lastChange: null };
    let lastChangeDate: string | null = null;
    const walks = ['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-08', '2026-12-10', '2026-12-15', '2026-12-19'];
    const actions: string[] = [];
    for (const today of walks) {
      const r = inclineStep({ state, lastSession: easy, planWeek: 6, lastChangeDate, today });
      actions.push(r.action);
      if (r.action === 'progress' || r.action === 'stepBack') lastChangeDate = today;
      if (r.action !== 'locked') state = { durationMin: r.durationMin, peakInclinePct: r.peakInclinePct, lastChange: r.lastChange };
    }
    expect(actions).toEqual(['progress', 'hold', 'hold', 'progress', 'hold', 'progress', 'hold']);
    expect(state).toEqual({ durationMin: 35, peakInclinePct: 5, lastChange: 'duration' });
  });
});

describe('inclineStep cap (the treadmill maximum)', () => {
  const base = { state: { durationMin: 45, peakInclinePct: 5, lastChange: 'duration' as const }, lastSession: { rating: 'easy' as const, painOverADay: false }, planWeek: 8, changedThisWeek: false };
  it('progress stops at the cap, then the walk is maxed', () => {
    expect(inclineStep({ ...base, cap: 6 })).toMatchObject({ action: 'progress', peakInclinePct: 6 });
    expect(inclineStep({ ...base, state: { ...base.state, peakInclinePct: 6, lastChange: 'duration' }, cap: 6 })).toMatchObject({ action: 'maxed', peakInclinePct: 6 });
  });
  it('no cap, or a cap above 8%, keeps the plan maximum', () => {
    expect(inclineStep(base)).toEqual(inclineStep({ ...base, cap: null }));
    expect(inclineStep({ ...base, state: { ...base.state, peakInclinePct: 8 }, cap: 12 })).toMatchObject({ action: 'maxed', peakInclinePct: 8 });
  });
});
