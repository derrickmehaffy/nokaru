import fs from 'node:fs';
import path from 'node:path';

import {
  EXERCISE_LIBRARY,
  inclineStep,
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
