import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  EXERCISE_LIBRARY,
  EXERCISE_LOADS,
  exerciseLoad,
  type ExerciseLoad,
  inclineStep,
  type InclineState,
  type WalkRating,
  progressionHint,
  topWorkingWeight,
  setsFor,
  slotOf,
  weekOf,
} from '../../src/shared';

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'gym');
const SERVER = path.join(__dirname, '..', '..');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(FIXTURES, file), 'utf8'));
const vectors = read('gym-logic-vectors.json') as {
  version: string;
  sequence: Array<{ input: { sequenceNo: number }; expected: unknown }>;
  sets: Array<{ input: { planWeek: number; exercise: string; lighterWeek: boolean }; expected: unknown }>;
  progression: Array<{ name: string; input: Parameters<typeof progressionHint>[0]; expected: unknown }>;
  cardio: Array<{ name: string; input: Parameters<typeof inclineStep>[0]; expected: unknown }>;
  progressionByLoad: Array<{ name: string; input: Parameters<typeof progressionHint>[0]; expected: unknown }>;
  cardioWalkSequence: Array<{
    name: string;
    input: { state: InclineState; lastSession: { rating: WalkRating; painOverADay: boolean } | null; planWeek: number; walks: string[] };
    expected: { actions: string[]; finalState: InclineState };
  }>;
};

describe('the research vectors (gym-logic-vectors.json)', () => {
  it('are the agreed set (v1.4): 40 sequence, 16 sets, 18 progression, 35 cardio, 1 walk sequence, 28 by load', () => {
    expect(vectors.version).toBe('1.4');
    expect([
      vectors.sequence.length,
      vectors.sets.length,
      vectors.progression.length,
      vectors.cardio.length,
      vectors.cardioWalkSequence.length,
      vectors.progressionByLoad.length,
    ]).toEqual([40, 16, 18, 35, 1, 28]);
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

  it.each(vectors.progressionByLoad.map((c) => [c.name, c] as const))('progression by load: %s', (_name, c) => {
    expect(progressionHint(c.input)).toEqual(c.expected);
  });

  it.each(vectors.cardio.map((c) => [c.name, c] as const))('incline walk: %s', (_name, c) => {
    expect(inclineStep(c.input)).toEqual(c.expected);
  });

  /** A walk-by-walk run: each walk date is `today`; `lastChangeDate` follows progress and stepBack. */
  it.each(vectors.cardioWalkSequence.map((c) => [c.name, c] as const))('walk sequence: %s', (_name, c) => {
    let state = c.input.state;
    let lastChangeDate: string | null = null;
    const actions: string[] = [];
    for (const today of c.input.walks) {
      const r = inclineStep({ state, lastSession: c.input.lastSession, planWeek: c.input.planWeek, lastChangeDate, today });
      actions.push(r.action);
      if (r.action === 'progress' || r.action === 'stepBack') lastChangeDate = today;
      if (r.action !== 'locked') state = { durationMin: r.durationMin, peakInclinePct: r.peakInclinePct, lastChange: r.lastChange };
    }
    expect(actions).toEqual(c.expected.actions);
    expect(state).toEqual(c.expected.finalState);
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

/**
 * Load-aware progression beyond the research vectors (which run above, `progressionByLoad`).
 * Assisted: the weight is help, so progress takes help off. Bodyweight and band: never a weight.
 */
describe('progression by load', () => {
  const sets = (weight: number, ...reps: number[]) => reps.map((r) => ({ weight, unit: 'lb' as const, reps: r, done: true, warmup: false }));

  it('every research progression vector answers the same with load: external', () => {
    for (const c of vectors.progression) expect(progressionHint({ ...c.input, load: 'external' })).toEqual(c.expected);
  });

  it('topWorkingWeight: heaviest for external, least help for assisted, null with none done', () => {
    const mixed = [...sets(60, 12), ...sets(50, 12), { weight: 40, unit: 'lb' as const, reps: 12, done: true, warmup: true }];
    expect(topWorkingWeight(mixed)).toEqual({ weight: 60, unit: 'lb' });
    expect(topWorkingWeight(mixed, 'assisted')).toEqual({ weight: 50, unit: 'lb' });
    expect(topWorkingWeight([{ ...sets(60, 12)[0], done: false }])).toBeNull();
    expect(topWorkingWeight([{ weight: 25, unit: 'kg', reps: 12, done: true, warmup: false }, ...sets(50, 12)], 'assisted')).toEqual({ weight: 50, unit: 'lb' });
  });
});

describe('the bundled exercise library (single source, D6)', () => {
  const withoutLoad = (lib: unknown) =>
    JSON.parse(JSON.stringify(lib), (key, value) => (key === 'load' || key === 'muscleMap' ? undefined : value)) as unknown;

  it('equals tests/fixtures/gym/exercise-library.json, apart from the added `load` and `muscleMap` and the resolved catalogue', () => {
    const { catalog, ...lib } = EXERCISE_LIBRARY;
    const { catalog: raw = [], ...fixture } = read('exercise-library.json') as { catalog?: Array<{ ref?: string; id?: string }> };
    expect(withoutLoad(lib)).toEqual(fixture);
    // The catalogue (lift-catalogue.test.ts): the same lifts, in the same order, refs resolved
    expect(catalog.map((e: { id: string }) => e.id)).toEqual(raw.map((e) => e.ref ?? e.id));
  });

  it('is what the generator writes (library.ts is never edited by hand)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nokaru-library-'));
    try {
      const out = path.join(dir, 'library.ts');
      execFileSync(process.execPath, ['scripts/generate-exercise-library.mjs', '--out', out], { cwd: SERVER, stdio: 'pipe' });
      expect(fs.readFileSync(out, 'utf8')).toBe(fs.readFileSync(path.join(SERVER, 'src', 'shared', 'gym', 'library.ts'), 'utf8'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('load: how every main exercise and swap is loaded', () => {
    const all = EXERCISE_LIBRARY.exercises.flatMap((e) => [e, ...e.swaps]);
    const loadOf = (id: string) => all.find((e) => e.id === id)?.load;

    it('every library id has a valid load', () => {
      expect(all.length).toBeGreaterThan(0);
      for (const e of all) expect(EXERCISE_LOADS).toContain(e.load);
    });

    it.each<[string, ExerciseLoad]>([
      ['box-squat-bw', 'bodyweight'],
      ['incline-pushup', 'bodyweight'],
      ['glute-bridge', 'bodyweight'],
      ['band-row', 'band'],
      ['band-pulldown', 'band'],
      ['band-overhead-press', 'band'],
      ['leg-press', 'external'],
      ['goblet-squat', 'external'],
      ['cable-row', 'external'],
      ['assisted-pullup', 'assisted'],
    ])('%s → %s', (id, load) => {
      expect(loadOf(id)).toBe(load);
      expect(exerciseLoad(id)).toBe(load);
    });

    it('an id the library does not have is external (the "about half weight" default)', () => {
      expect(exerciseLoad('not-in-library')).toBe('external');
    });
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
