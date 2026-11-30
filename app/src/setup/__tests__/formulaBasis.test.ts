import { computeTargets, Profile } from '@nokaru/shared';

import { targetSummary } from '@/features/settings/appInfo';
import { dailyTargets } from '@/features/today/logic';
import { basisOfProfile, FORMULA_BASIS_COPY } from '../formulaBasis';
import { revealTargets } from '../targets';

// The fictional sample user (constraints.md).
const SAMPLE = { birthDate: '1990-03-10', heightCm: 178, goalWeightKg: 82 };
const AS_OF = '2026-11-28';
const reveal = (formulaBasis: 'male' | 'female' | 'average') =>
  revealTargets({ ...SAMPLE, formulaBasis, startWeightKg: 100, units: 'metric', asOf: AS_OF })[0].value;

describe('formula basis on the shared targets', () => {
  it('male and female are unchanged: the sample user still gets 1,830 kcal / 145 g', () => {
    const male = computeTargets({ ...SAMPLE, weightKg: 100, formulaBasis: 'male', activityLevel: 'sedentary' }, AS_OF);
    expect([male.calories, male.proteinG, male.proteinDayG]).toEqual([1830, 145, 120]);
    expect(reveal('male')).toBe('1,830');
    expect(reveal('female')).toBe('1,630');
  });

  it('average sits between male and female', () => {
    expect(reveal('average')).toBe('1,730');
  });

  it('the usual day never changes the starting target (×1.2)', () => {
    const t = (activityLevel: 'sedentary' | 'moderate') =>
      computeTargets({ ...SAMPLE, weightKg: 100, formulaBasis: 'male', activityLevel }, AS_OF).calories;
    expect(t('moderate')).toBe(t('sedentary'));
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

describe('Settings › Targets and Today', () => {
  const profile = { ...SAMPLE, startWeightKg: 100, timezone: 'UTC', calorieTarget: null, proteinTargetG: null };
  const at = new Date('2026-11-28T12:00:00.000Z');

  it('Settings uses formulaBasis (average → 1,730) and ignores the usual day', () => {
    expect(targetSummary({ ...profile, formulaBasis: 'average', activityLevel: 'sedentary' }, at)?.calories).toBe('1,730');
    expect(targetSummary({ ...profile, formulaBasis: 'male', activityLevel: 'active' }, at)?.calories).toBe('1,830');
    expect(targetSummary({ ...profile, sex: 'male', activityLevel: 'sedentary' }, at)?.calories).toBe('1,830');
  });

  it('a server profile for In between parses and gives Today 1,730', () => {
    const p = Profile.parse({
      ...profile,
      documentId: 'prof1',
      updatedAt: '2026-11-28T12:00:00.000Z',
      formulaBasis: 'average',
      sex: 'average',
      activityLevel: 'sedentary',
      startDate: '2026-11-28',
      stepsTarget: null,
      units: 'metric',
      theme: 'dark',
      favoriteRecipes: [],
    });
    expect(dailyTargets(p, AS_OF)).toEqual({ calories: 1730, proteinG: 145 });
  });

  it('Today never guesses a basis: none → no targets', () => {
    const p = { ...profile, activityLevel: 'sedentary', formulaBasis: undefined } as unknown as Profile;
    expect(dailyTargets(p, AS_OF)).toBeNull();
  });
});
