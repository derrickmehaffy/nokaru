/**
 * Set effort and tags (gym.md "Set effort and tags", #950): the shared fields and how they feed
 * the progression hint. A hard (or to-failure) last working set holds the weight; effort never
 * speeds progression; drop sets are left out like eased ones; no effort is today's rule.
 */
import fs from 'node:fs';
import path from 'node:path';

import { SET_EFFORTS, SET_TAGS, WorkoutSet, progressionHint, topWorkingWeight } from '../../src/shared';

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'gym', 'set-effort-vectors.json'), 'utf8')) as {
  version: string;
  progression: Array<{ name: string; input: Parameters<typeof progressionHint>[0]; expected: unknown }>;
};

describe('set effort and tags', () => {
  it('are the agreed 12 hint vectors (v1.0)', () => {
    expect(vectors.version).toBe('1.0');
    expect(vectors.progression).toHaveLength(12);
  });

  it.each(vectors.progression.map((c) => [c.name, c] as const))('progressionHint: %s', (_name, c) => {
    expect(progressionHint(c.input)).toEqual(c.expected);
  });

  it('a drop set never sets the top weight the app prefills', () => {
    const sets = [
      { weight: 100, unit: 'lb' as const, reps: 10, done: true, warmup: false },
      { weight: 120, unit: 'lb' as const, reps: 4, done: true, warmup: false, tag: 'drop' as const },
    ];
    expect(topWorkingWeight(sets)).toEqual({ weight: 100, unit: 'lb' });
  });

  it('WorkoutSet takes the three words and two tags, null, or nothing; anything else is refused', () => {
    const set = { exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 100, unit: 'lb', reps: 10, done: true };
    expect(SET_EFFORTS).toEqual(['easy', 'ok', 'hard']);
    expect(SET_TAGS).toEqual(['drop', 'failure']);
    for (const effort of [...SET_EFFORTS, null, undefined]) expect(WorkoutSet.safeParse({ ...set, effort }).success).toBe(true);
    for (const tag of [...SET_TAGS, null, undefined]) expect(WorkoutSet.safeParse({ ...set, tag }).success).toBe(true);
    for (const bad of ['Hard', 'rpe9', 9, 'warmup']) {
      expect(WorkoutSet.safeParse({ ...set, effort: bad }).success).toBe(false);
      expect(WorkoutSet.safeParse({ ...set, tag: bad }).success).toBe(false);
    }
  });
});
