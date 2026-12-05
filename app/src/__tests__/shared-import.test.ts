import { computeTargets, MealEntryInput, type TargetInput } from '@nokaru/shared';
import { z } from 'zod';

// The fictional sample user (constraints.md); never a real person's stats.
const sampleUser: TargetInput = {
  sex: 'average',
  birthDate: '1994-11-23',
  heightCm: 191,
  weightKg: 72,
  activityLevel: 'sedentary',
  goalWeightKg: 54,
};

describe('@nokaru/shared import alias', () => {
  it("computeTargets for the sample user at asOf '2026-11-28'", () => {
    expect(computeTargets(sampleUser, '2026-11-28')).toMatchObject({ calories: 1510, proteinG: 95, proteinDayG: 80 });
  });

  it('uses the app’s own zod (one instance)', () => {
    // Same class object => the shared schemas were built by the app's zod, not a copy.
    expect(Object.getPrototypeOf(MealEntryInput).constructor).toBe(z.ZodObject);
  });
});
