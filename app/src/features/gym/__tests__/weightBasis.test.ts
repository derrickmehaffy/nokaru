/**
 * What a lift's weight number means (1.9.1, owner decision 2026-12-16). The dumbbell lists come from
 * @nokaru/shared, shared with the server's one-time halving.
 */
import { dumbbellBasis, exerciseLoad, TWO_DUMBBELL_LIFTS, ONE_DUMBBELL_LIFTS, type GymPlates } from '@nokaru/shared';

import { familiesNeededBy } from '@/features/gyms/equipment';
import { ALL_LIFTS } from '../library';
import { weightBasisCardText, weightBasisOf, weightBasisText } from '../weightBasis';

const PLATES = (base: number): GymPlates => ({ unit: 'lb', available: [45, 25], machines: { 'chest-press': { base } } });

describe('weightBasisOf', () => {
  it('two dumbbells: per dumbbell; one dumbbell (goblet squat): dumbbell, at a gym or not', () => {
    for (const plates of [null, undefined, PLATES(0)]) {
      expect(weightBasisOf('db-bench', plates)).toBe('per_dumbbell');
      expect(weightBasisOf('goblet-squat', plates)).toBe('dumbbell');
    }
    expect(weightBasisText('per_dumbbell')).toBe('per dumbbell');
    expect(weightBasisText('dumbbell')).toBe('dumbbell');
  });

  it('barbell, EZ bar and Smith: with the bar', () => {
    expect(weightBasisOf('barbell-bench-press', null)).toBe('with_bar');
    expect(weightBasisOf('smith-bench-press', null)).toBe('with_bar');
    expect(weightBasisText('with_bar')).toBe('with the bar');
  });

  it('a machine: stack, unless the gym lists it plate-loaded (plates only, or with the sled when known)', () => {
    expect(weightBasisOf('chest-press', null)).toBe('stack');
    expect(weightBasisOf('chest-press', PLATES(0))).toBe('plates_only');
    expect(weightBasisOf('chest-press', PLATES(45))).toBe('with_sled');
    expect(weightBasisOf('lat-pulldown', PLATES(0))).toBe('stack');
    expect(weightBasisText('plates_only')).toBe('plates only, not the sled');
    expect(weightBasisCardText('plates_only')).toBe('plates only');
    expect(weightBasisCardText('per_dumbbell')).toBe('per dumbbell');
    expect(weightBasisText('stack')).toBe('stack');
  });

  it('no gym (Added lifts): a machine says nothing, since stack or plates depends on the gym', () => {
    expect(weightBasisOf('chest-press', undefined)).toBeNull();
    expect(weightBasisOf('barbell-bench-press', undefined)).toBe('with_bar');
  });

  it('bodyweight, band and assisted lifts say nothing', () => {
    expect(weightBasisOf('pushup', null)).toBeNull();
    expect(weightBasisOf('glute-bridge', null)).toBeNull();
    expect(weightBasisText(null)).toBeNull();
  });

  it('every dumbbell lift with a weight is labelled from the shared lists, and never as a bar or machine', () => {
    for (const id of [...TWO_DUMBBELL_LIFTS, ...ONE_DUMBBELL_LIFTS]) {
      const b = weightBasisOf(id, PLATES(0));
      if (exerciseLoad(id) !== 'external') expect(b).toBeNull();
      else expect(b).toBe(dumbbellBasis(id) === 'per_dumbbell' ? 'per_dumbbell' : 'dumbbell');
    }
    // A library lift that needs dumbbells and carries a weight is in one of the lists
    for (const l of ALL_LIFTS) {
      if (exerciseLoad(l.id) !== 'external') continue;
      if ((familiesNeededBy(l.id) as string[]).includes('dumbbells')) expect(dumbbellBasis(l.id)).not.toBeNull();
    }
  });
});

describe('the plan tree’s lifts (#902, gym.md weight)', () => {
  it('trap bar: with the bar; landmine press: the plates loaded only; the new machines: the pin', () => {
    expect(weightBasisOf('trap-bar-deadlift', null)).toBe('with_bar');
    expect(weightBasisOf('landmine-press', null)).toBe('plates_only');
    expect(weightBasisOf('landmine-press', undefined)).toBe('plates_only');
    for (const id of ['incline-chest-press', 'chest-supported-row', 'hip-thrust-machine']) expect(weightBasisOf(id, null)).toBe('stack');
    // Body weight: no basis at all
    expect(weightBasisOf('ab-wheel-rollout', null)).toBeNull();
  });
});
