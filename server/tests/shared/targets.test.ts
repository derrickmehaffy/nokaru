import { ACTIVITY_FACTOR, BMR_CONSTANT, CALORIE_FLOOR, computeTargets, proteinDayFor, targetsVersionOf, type Sex, type TargetInput } from '../../src/shared/targets';

/** The fictional sample user. Never real people's data. */
const sample: TargetInput = {
  sex: 'average',
  birthDate: '1968-11-23',
  heightCm: 191,
  weightKg: 88,
  activityLevel: 'sedentary',
  goalWeightKg: 70,
};

describe('proteinDayFor: 85% of the protein target, rounded down to 5 g', () => {
  it.each([
    [125, 105],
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
    expect(Math.round(t.bmr)).toBe(1706);
    expect(Math.round(t.tdee)).toBe(2047);
    expect(t.calories).toBe(1550); // 1,546.9 rounds to 1,550
    expect(t.proteinG).toBe(125); // 0.8 × 154.3 lb = 123.5 → 125
    expect(t.proteinDayG).toBe(105); // 0.85 × 125 = 106.25, rounded down to 105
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

  it('sample user at 78 kg → 1,430', () => {
    const t = computeTargets({ ...sample, weightKg: 78 }, '2026-11-28');
    expect(t.bmr).toBeCloseTo(1605.75, 6);
    expect(t.tdee).toBeCloseTo(1926.9, 6);
    expect(t.calories).toBe(1430);
  });

  it('age is counted at asOf, birthday not yet reached', () => {
    // 2026-11-22: still 57
    expect(computeTargets(sample, '2026-11-22').bmr).toBeCloseTo(1710.75, 6);
    expect(computeTargets(sample, '2026-11-23').bmr).toBeCloseTo(1705.75, 6);
  });

  it.each(['sedentary', 'light', 'moderate', 'active'] as const)(
    'activity %s gives the same target: the start always uses ×1.2 (spec §10)',
    (activityLevel) => {
      const t = computeTargets({ ...sample, activityLevel }, '2026-11-28');
      expect(t.tdee).toBeCloseTo(1705.75 * 1.2, 6);
      expect(t).toEqual(computeTargets({ ...sample, activityLevel: 'sedentary' }, '2026-11-28'));
    },
  );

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

describe('formula basis (male, female, average)', () => {
  const base = { birthDate: '1990-11-28', heightCm: 170, weightKg: 80, activityLevel: 'sedentary' as const, goalWeightKg: 70 };

  it("'average' uses the midpoint constant −78, between male (+5) and female (−161)", () => {
    const male = computeTargets({ ...base, formulaBasis: 'male' }, '2026-11-28');
    const female = computeTargets({ ...base, formulaBasis: 'female' }, '2026-11-28');
    const average = computeTargets({ ...base, formulaBasis: 'average' }, '2026-11-28');
    expect(BMR_CONSTANT).toEqual({ male: 5, female: -161, average: -78 });
    expect(average.bmr).toBeCloseTo(male.bmr - 83, 6);
    expect(average.bmr).toBeCloseTo(female.bmr + 83, 6);
    expect(average.bmr).toBeCloseTo((male.bmr + female.bmr) / 2, 6);
    expect(average.proteinG).toBe(male.proteinG);
  });

  it("'average' has its own floor, 1,350", () => {
    expect(CALORIE_FLOOR).toEqual({ male: 1500, female: 1200, average: 1350 });
    const small = { birthDate: '1960-01-01', heightCm: 150, weightKg: 48, activityLevel: 'sedentary' as const, goalWeightKg: 45 };
    expect(computeTargets({ ...small, formulaBasis: 'average' }, '2026-11-28').calories).toBe(1350);
    expect(computeTargets({ ...small, formulaBasis: 'female' }, '2026-11-28').calories).toBe(1200);
  });

  it('the deprecated `sex` input gives exactly the same targets as `formulaBasis`', () => {
    for (const basis of ['male', 'female', 'average'] as const) {
      expect(computeTargets({ ...base, sex: basis }, '2026-11-28')).toEqual(computeTargets({ ...base, formulaBasis: basis }, '2026-11-28'));
    }
  });

  it('the sample (average, sedentary) is 1,550 kcal / 125 g / 105 g', () => {
    expect(computeTargets(sample, '2026-11-28')).toMatchObject({ calories: 1550, proteinG: 125, proteinDayG: 105 });
  });
});

describe("the app's current usage still compiles and works (one release of `sex`)", () => {
  it('a TargetInput with `sex`, CALORIE_FLOOR[sex] and the Sex type', () => {
    // Mirrors app/src/__tests__/shared-import.test.ts and app/src/setup/targets.ts on main
    const sampleUser: TargetInput = { sex: 'average', birthDate: '1968-11-23', heightCm: 191, weightKg: 87.997, activityLevel: 'sedentary', goalWeightKg: 70 };
    expect(computeTargets(sampleUser, '2026-11-28')).toMatchObject({ calories: 1550, proteinG: 125, proteinDayG: 105 });
    const p: { sex: Sex } = { sex: 'female' };
    expect(CALORIE_FLOOR[p.sex]).toBe(1200);
  });
});

describe('targets version 2 (targets-v2.md): ×1.4 − 500, 2.0 g protein per kg of goal weight', () => {
  it('absent and null compute version 1, unchanged', () => {
    const v1 = computeTargets(sample, '2026-11-28');
    expect(computeTargets({ ...sample, targetsVersion: null }, '2026-11-28')).toEqual(v1);
    expect(computeTargets({ ...sample, targetsVersion: 1 }, '2026-11-28')).toEqual(v1);
    expect(v1.calories).toBe(1550);
    expect(v1.proteinG).toBe(125);
  });

  it('the contract’s synthetic example: female basis, 45, 165 cm, 90 kg, goal 75 kg', () => {
    const p: TargetInput = { formulaBasis: 'female', birthDate: '1981-06-01', heightCm: 165, weightKg: 90, activityLevel: 'light', goalWeightKg: 75 };
    const v1 = computeTargets(p, '2026-11-28');
    const v2 = computeTargets({ ...p, targetsVersion: 2 }, '2026-11-28');
    expect(v2.bmr).toBeCloseTo(1545.25, 6);
    expect([v1.calories, v1.proteinG]).toEqual([1350, 130]);
    expect(v2.tdee).toBeCloseTo(2163.35, 6);
    expect([v2.calories, v2.proteinG, v2.proteinDayG]).toEqual([1660, 150, 125]);
  });

  it.each([
    ['male', 1788.75, 2000],
    ['average', 1705.75, 1890],
  ] as const)('%s basis: BMR %d → %d kcal', (basis, bmr, calories) => {
    const t = computeTargets({ ...sample, sex: undefined, formulaBasis: basis, targetsVersion: 2 } as TargetInput, '2026-11-28');
    expect(t.bmr).toBeCloseTo(bmr, 6);
    expect(t.tdee).toBeCloseTo(bmr * 1.4, 6);
    expect(t.calories).toBe(calories);
    expect(t.proteinG).toBe(140); // 2.0 × 70 = 140
  });

  it('the floor still applies', () => {
    const t = computeTargets(
      { formulaBasis: 'female', birthDate: '1966-11-28', heightCm: 150, weightKg: 45, activityLevel: 'sedentary', goalWeightKg: 45, targetsVersion: 2 },
      '2026-11-28'
    );
    expect(t.tdee - 500).toBeLessThan(1200);
    expect(t.calories).toBe(1200);
  });

  it.each([
    [72.4, 145], // 144.8
    [71.2, 140], // 142.4
    [71.25, 145], // 142.5 rounds half up
  ])('protein for a goal of %d kg: %d g', (goal, protein) => {
    expect(computeTargets({ ...sample, goalWeightKg: goal, targetsVersion: 2 }, '2026-11-28').proteinG).toBe(protein);
  });

  it('only 2 selects version 2', () => {
    expect(targetsVersionOf({})).toBe(1);
    expect(targetsVersionOf({ targetsVersion: null })).toBe(1);
    expect(targetsVersionOf({ targetsVersion: 1 })).toBe(1);
    expect(targetsVersionOf({ targetsVersion: 2 })).toBe(2);
    expect(ACTIVITY_FACTOR).toEqual({ 1: 1.2, 2: 1.4 });
  });
});
