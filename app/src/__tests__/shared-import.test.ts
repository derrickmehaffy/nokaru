import { computeTargets, MealEntryInput, type TargetInput } from '@nokaru/shared';
import { z } from 'zod';

// The fictional sample user (constraints.md); never a real person's stats.
const sampleUser: TargetInput = {
  sex: 'male',
  birthDate: '1990-03-10',
  heightCm: 178,
  weightKg: 100,
  activityLevel: 'sedentary',
  goalWeightKg: 82,
};

describe('@nokaru/shared import alias', () => {
  it("computeTargets for the sample user at asOf '2026-11-28'", () => {
    expect(computeTargets(sampleUser, '2026-11-28')).toMatchObject({ calories: 1830, proteinG: 145, proteinDayG: 120 });
  });

  it('uses the app’s own zod (one instance)', () => {
    // Same class object => the shared schemas were built by the app's zod, not a copy.
    expect(Object.getPrototypeOf(MealEntryInput).constructor).toBe(z.ZodObject);
  });
});
