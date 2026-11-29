import { computeTargets } from '@nokaru/shared';

import { targetSummary } from '@/features/settings/appInfo';
import { dailyTargets } from '@/features/today/logic';
import {
  basisOfProfile,
  BMR_CONSTANT,
  CALORIE_FLOOR,
  FORMULA_BASIS_COPY,
  parseProfile,
  previewTargets,
  toWireProfile,
  validationSex,
} from '../formulaBasis';

// The fictional sample user (constraints.md).
const SAMPLE = { birthDate: '1990-03-10', heightCm: 178, weightKg: 100, goalWeightKg: 82 };
const AS_OF = '2026-11-28';

describe('formulaBasis adapter', () => {
  it('mirrors server PR #35: midpoint constant −78, floor 1,350', () => {
    expect(BMR_CONSTANT).toEqual({ male: 5, female: -161, average: -78 });
    expect(BMR_CONSTANT.average).toBe((BMR_CONSTANT.male + BMR_CONSTANT.female) / 2);
    expect(CALORIE_FLOOR).toEqual({ male: 1500, female: 1200, average: 1350 });
  });

  it('male and female are unchanged: exactly main’s shared computeTargets at ×1.2', () => {
    for (const basis of ['male', 'female'] as const) {
      const shared = computeTargets({ sex: basis, ...SAMPLE, activityLevel: 'sedentary' }, AS_OF);
      const mine = previewTargets({ formulaBasis: basis, ...SAMPLE }, AS_OF);
      expect({ ...mine, floored: undefined }).toEqual({ ...shared, floored: undefined });
    }
    const male = previewTargets({ formulaBasis: 'male', ...SAMPLE }, AS_OF);
    expect([male.calories, male.proteinG, male.proteinDayG]).toEqual([1830, 145, 120]);
  });

  it('average sits between male and female', () => {
    const t = (formulaBasis: 'male' | 'female' | 'average') => previewTargets({ formulaBasis, ...SAMPLE }, AS_OF);
    expect(t('female').calories).toBe(1630);
    expect(t('average').calories).toBe(1730);
    expect(t('average').calories).toBeGreaterThan(t('female').calories);
    expect(t('average').calories).toBeLessThan(t('male').calories);
    expect(t('average').proteinG).toBe(145);
  });

  it('average is floored at 1,350', () => {
    const small = { birthDate: '1950-01-01', heightCm: 150, weightKg: 45, goalWeightKg: 42 };
    const t = previewTargets({ formulaBasis: 'average', ...small }, AS_OF);
    expect(t.calories).toBe(1350);
    expect(t.floored).toBe(true);
  });

  it('the payload carries formulaBasis, with the sex alias only for male and female', () => {
    expect(toWireProfile({ heightCm: 178, sex: 'female' }, 'average')).toEqual({ heightCm: 178, formulaBasis: 'average' });
    expect(toWireProfile({ heightCm: 178, sex: 'male' }, 'male')).toEqual({ heightCm: 178, formulaBasis: 'male', sex: 'male' });
    expect(toWireProfile({ sex: 'female' }, 'female')).toEqual({ formulaBasis: 'female', sex: 'female' });
    expect(validationSex('average')).toBe('female');
  });

  it('reads the basis from formulaBasis, or the deprecated sex', () => {
    expect(basisOfProfile({ formulaBasis: 'average', sex: 'average' })).toBe('average');
    expect(basisOfProfile({ sex: 'female' })).toBe('female');
    expect(basisOfProfile({})).toBeNull();
  });

  it('the copy never says "sex"', () => {
    expect(JSON.stringify(FORMULA_BASIS_COPY)).not.toMatch(/\bsex\b/i);
  });
});

describe('Settings › Targets', () => {
  const profile = { ...SAMPLE, startWeightKg: 100, timezone: 'UTC', calorieTarget: null, proteinTargetG: null };
  const at = new Date('2026-11-28T12:00:00.000Z');

  it('uses formulaBasis (average → 1,730) and ignores the usual day', () => {
    expect(targetSummary({ ...profile, formulaBasis: 'average', activityLevel: 'sedentary' }, at)?.calories).toBe('1,730');
    expect(targetSummary({ ...profile, formulaBasis: 'male', activityLevel: 'active' }, at)?.calories).toBe('1,830');
  });

  it('still reads an older server’s sex', () => {
    expect(targetSummary({ ...profile, sex: 'male', activityLevel: 'sedentary' }, at)?.calories).toBe('1,830');
  });
});

describe('cached profile and Today targets', () => {
  const server = {
    documentId: 'prof1',
    birthDate: '1990-03-10',
    heightCm: 178,
    startWeightKg: 100,
    goalWeightKg: 82,
    activityLevel: 'sedentary',
    startDate: '2026-11-28',
    units: 'metric',
    timezone: 'UTC',
    theme: 'dark',
    favoriteRecipes: [],
    updatedAt: '2026-11-28T12:00:00.000Z',
  };

  it('parses a PR #35 answer for In between (formulaBasis plus the "average" sex mirror)', () => {
    const p = parseProfile({ ...server, formulaBasis: 'average', sex: 'average' });
    expect(p?.formulaBasis).toBe('average');
    expect(dailyTargets(p!, '2026-11-28')).toEqual({ calories: 1730, proteinG: 145 });
  });

  it('still parses an older server’s sex, and male Today targets are unchanged', () => {
    const p = parseProfile({ ...server, sex: 'male' });
    expect(p?.formulaBasis).toBe('male');
    expect(dailyTargets(p!, '2026-11-28')).toEqual({ calories: 1830, proteinG: 145 });
  });

  it('the usual day never changes Today’s target', () => {
    const p = parseProfile({ ...server, formulaBasis: 'male', activityLevel: 'active' });
    expect(dailyTargets(p!, '2026-11-28').calories).toBe(1830);
  });

  it('no basis: null', () => {
    expect(parseProfile(server)).toBeNull();
  });
});
