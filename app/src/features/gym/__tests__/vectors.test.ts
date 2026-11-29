/**
 * Golden vectors from docs/research/library/gym-logic-vectors.json (copied
 * verbatim to fixtures/). Decisions A1–A12 as in gym-logic-vectors.md.
 */
import vectors from './fixtures/gym-logic-vectors.json';
import { copy } from '../copy';
import { SLOT_EXERCISES } from '../library';
import { sequencePosition, setPrescription } from '../plan';
import { progressionHint, type HintInput } from '../progression';

describe('vectors: sequence → week/slot', () => {
  it('has 40 cases', () => expect(vectors.sequence).toHaveLength(40));
  it.each(vectors.sequence.map((c) => [c.input.sequenceNo, c.expected] as const))(
    'session %i',
    (seq, expected) => {
      expect(sequencePosition(seq)).toEqual(expected);
    },
  );
});

describe('vectors: sets prescription', () => {
  it('has 16 cases', () => expect(vectors.sets).toHaveLength(16));
  it.each(vectors.sets.map((c) => [`week ${c.input.planWeek} ${c.input.exercise} lighter=${c.input.lighterWeek}`, c] as const))(
    '%s',
    (_name, c) => {
      const ex = SLOT_EXERCISES.find((e) => e.id === c.input.exercise)!;
      expect(setPrescription(c.input.planWeek, ex, c.input.lighterWeek)).toEqual(c.expected);
    },
  );
});

describe('vectors: progression hint', () => {
  it('has 18 cases', () => expect(vectors.progression).toHaveLength(18));
  it.each(vectors.progression.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const hint = progressionHint(c.input as HintInput);
    expect(hint).toEqual(c.expected);
    // Every hint maps to a real copy-deck key.
    expect(copy[hint.copyKey]).toBeTruthy();
  });
});

// Cardio later: the incline-walk progression isn't part of the gym day slice yet.
describe.skip('vectors: cardio (cardio later)', () => {
  it.each(vectors.cardio.map((c) => [c.name] as const))('%s', () => undefined);
});
