import { computeTargets, proteinDayFor, type TargetInput } from '../../src/shared/targets';

/** The fictional sample user. Never real people's data. */
const sample: TargetInput = {
  sex: 'male',
  birthDate: '1990-03-10',
  heightCm: 178,
  weightKg: 100,
  activityLevel: 'sedentary',
  goalWeightKg: 82,
};

describe('proteinDayFor: 85% of the protein target, rounded down to 5 g', () => {
  it.each([
    [145, 120],
    [150, 125],
    [100, 85],
    [112, 95],
    [200, 170],
  ])('%d g → %d g', (protein, day) => {
    expect(proteinDayFor(protein)).toBe(day);
  });
});

describe('computeTargets', () => {
  it('sample user at 2026-11-28', () => {
    const t = computeTargets(sample, '2026-11-28');
    expect(Math.round(t.bmr)).toBe(1938);
    expect(Math.round(t.tdee)).toBe(2325);
    expect(t.calories).toBe(1830); // 1,825 rounds half-up
    expect(t.proteinG).toBe(145); // 0.8 × 180.8 lb = 144.6 → 145
    expect(t.proteinDayG).toBe(120); // 0.85 × 145 = 123.25, rounded down to 120
  });

  it('female floor of 1,200', () => {
    const t = computeTargets(
      { sex: 'female', birthDate: '1966-11-28', heightCm: 150, weightKg: 45, activityLevel: 'sedentary', goalWeightKg: 45 },
      '2026-11-28'
    );
    expect(t.calories).toBe(1200);
  });

  it('male floor of 1,500', () => {
    const t = computeTargets(
      { sex: 'male', birthDate: '1946-01-01', heightCm: 155, weightKg: 50, activityLevel: 'sedentary', goalWeightKg: 50 },
      '2026-11-28'
    );
    expect(t.calories).toBe(1500);
  });

  it('sample user at 90 kg → 1,710', () => {
    const t = computeTargets({ ...sample, weightKg: 90 }, '2026-11-28');
    expect(t.bmr).toBeCloseTo(1837.5, 6);
    expect(t.tdee).toBeCloseTo(2205, 6);
    expect(t.calories).toBe(1710);
  });

  it('age is counted at asOf, birthday not yet reached', () => {
    // 2026-03-09: still 35
    expect(computeTargets(sample, '2026-03-09').bmr).toBeCloseTo(1942.5, 6);
    expect(computeTargets(sample, '2026-03-10').bmr).toBeCloseTo(1937.5, 6);
  });

  it.each([
    ['light', 1.375],
    ['moderate', 1.55],
    ['active', 1.725],
  ] as const)('%s multiplies BMR by %d', (activityLevel, factor) => {
    const t = computeTargets({ ...sample, activityLevel }, '2026-11-28');
    expect(t.tdee).toBeCloseTo(1937.5 * factor, 6);
  });

  it('every result rounds calories to 10 and protein to 5', () => {
    for (let kg = 45; kg <= 180; kg += 3.7) {
      for (const activityLevel of ['sedentary', 'light', 'moderate', 'active'] as const) {
        for (const sex of ['male', 'female'] as const) {
          const t = computeTargets({ ...sample, sex, weightKg: kg, goalWeightKg: kg * 0.85, activityLevel }, '2026-11-28');
          expect(t.calories % 10).toBe(0);
          expect(t.proteinG % 5).toBe(0);
          expect(t.proteinDayG % 5).toBe(0);
        }
      }
    }
  });

  it('defaults asOf to today (UTC)', () => {
    expect(computeTargets(sample)).toEqual(computeTargets(sample, new Date().toISOString().slice(0, 10)));
  });
});
