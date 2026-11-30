/**
 * Golden vectors from docs/research/library/gym-logic-vectors.json (copied verbatim to fixtures/,
 * the same file as the server's), run through @nokaru/shared: the app has no rules of its own.
 * Decisions A1–A12 as in gym-logic-vectors.md.
 */
import fs from 'node:fs';
import path from 'node:path';

import * as shared from '@nokaru/shared';
import { inclineStep, progressionHint, setsFor, weekOf } from '@nokaru/shared';
import vectors from './fixtures/gym-logic-vectors.json';
import serverVectors from '../../../../../server/tests/fixtures/gym/gym-logic-vectors.json';
import { copy } from '../copy';
import { hintFor } from '../GymDayScreen';

// Spy on the shared hint (same implementation) to pin what the screen passes it.
jest.mock('@nokaru/shared', () => {
  const actual = jest.requireActual<typeof import('@nokaru/shared')>('@nokaru/shared');
  return { ...actual, progressionHint: jest.fn(actual.progressionHint) };
});

type HintArgs = Parameters<typeof progressionHint>[0];
type InclineArgs = Parameters<typeof inclineStep>[0];

it('app fixture is identical to the server\'s gym-logic-vectors.json', () => {
  expect(vectors).toEqual(serverVectors);
});

describe('vectors: sequence → week/slot', () => {
  it('has 40 cases', () => expect(vectors.sequence).toHaveLength(40));
  it.each(vectors.sequence.map((c) => [c.input.sequenceNo, c.expected] as const))('session %i', (seq, expected) => {
    expect(weekOf(seq)).toEqual(expected);
  });
});

describe('vectors: sets prescription', () => {
  it('has 16 cases', () => expect(vectors.sets).toHaveLength(16));
  it.each(vectors.sets.map((c) => [`week ${c.input.planWeek} ${c.input.exercise} lighter=${c.input.lighterWeek}`, c] as const))(
    '%s',
    (_name, c) => {
      expect(setsFor(c.input)).toEqual(c.expected);
    },
  );
});

describe('vectors: progression hint', () => {
  it('has 18 cases', () => expect(vectors.progression).toHaveLength(18));
  it.each(vectors.progression.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const hint = progressionHint(c.input as HintArgs);
    expect(hint).toEqual(c.expected);
    // Every hint maps to a real copy-deck key.
    expect(copy[hint.copyKey]).toBeTruthy();
  });
});

describe('vectors: cardio (incline walk)', () => {
  it('has 35 cases', () => expect(vectors.cardio).toHaveLength(35));
  it.each(vectors.cardio.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(inclineStep(c.input as InclineArgs)).toEqual(c.expected);
  });
});

describe('the gym day\'s hint', () => {
  beforeEach(() => jest.mocked(shared.progressionHint).mockClear());

  it('progressionHint gets null, not [], when an exercise has no history', () => {
    expect(hintFor(undefined)).toEqual({ type: 'firstTime', copyKey: 'lift.firstTime' });
    expect(shared.progressionHint).toHaveBeenCalledTimes(1);
    expect(jest.mocked(shared.progressionHint).mock.calls[0][0].lastSessionSets).toBeNull();
  });

  it('passes the last session\'s sets, the stepper increment and the previous top', () => {
    const sets = [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 90, unit: 'lb' as const, reps: 12, done: true }];
    const hint = hintFor({ weight: 90, unit: 'lb', reps: [12], sequenceNo: 3, sets, previousTop: { weight: 85, unit: 'lb' } });
    expect(shared.progressionHint).toHaveBeenCalledWith({
      lastSessionSets: sets,
      increment: { value: 5, unit: 'lb' },
      previousTopWeight: { weight: 85, unit: 'lb' },
      load: 'external',
    });
    expect(hint).toEqual({ type: 'addWeight', nextWeight: 95, unit: 'lb', copyKey: 'hint.addWeight' });
  });

  it('no local progression rules remain', () => {
    expect(fs.existsSync(path.join(__dirname, '..', 'progression.ts'))).toBe(false);
  });
});
