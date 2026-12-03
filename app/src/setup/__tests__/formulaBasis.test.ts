import { computeTargets, Profile } from '@nokaru/shared';

import { targetSummary } from '@/features/settings/appInfo';
import { dailyTargets } from '@/features/today/logic';
import { basisOfProfile, FORMULA_BASIS_COPY } from '../formulaBasis';
import { revealTargets } from '../targets';

// The fictional sample user (constraints.md).
const SAMPLE = { birthDate: '1968-11-23', heightCm: 191, goalWeightKg: 70 };
const AS_OF = '2026-11-28';
const reveal = (formulaBasis: 'male' | 'female' | 'average') =>
  revealTargets({ ...SAMPLE, formulaBasis, startWeightKg: 88, units: 'metric', asOf: AS_OF })[0].value;

describe('formula basis on the shared targets', () => {
  it('the sample user (average) gets 1,550 kcal / 125 g; male and female give 1,650 and 1,450', () => {
    const average = computeTargets({ ...SAMPLE, weightKg: 88, formulaBasis: 'average', activityLevel: 'sedentary' }, AS_OF);
    expect([average.calories, average.proteinG, average.proteinDayG]).toEqual([1550, 125, 105]);
    expect(reveal('male')).toBe('1,650');
    expect(reveal('female')).toBe('1,450');
  });

  it('average sits between male and female', () => {
    expect(reveal('average')).toBe('1,550');
  });

  it('the usual day never changes the starting target (×1.2)', () => {
    const t = (activityLevel: 'sedentary' | 'moderate') =>
      computeTargets({ ...SAMPLE, weightKg: 88, formulaBasis: 'average', activityLevel }, AS_OF).calories;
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
  const profile = { ...SAMPLE, startWeightKg: 88, timezone: 'UTC', calorieTarget: null, proteinTargetG: null };
  const at = new Date('2026-11-28T12:00:00.000Z');

  it('Settings uses formulaBasis (average → 1,550) and ignores the usual day', () => {
    expect(targetSummary({ ...profile, formulaBasis: 'average', activityLevel: 'sedentary' }, at)?.calories).toBe('1,550');
    expect(targetSummary({ ...profile, formulaBasis: 'male', activityLevel: 'active' }, at)?.calories).toBe('1,650');
    expect(targetSummary({ ...profile, sex: 'male', activityLevel: 'sedentary' }, at)?.calories).toBe('1,650');
  });

  it('a server profile for In between parses and gives Today 1,550', () => {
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
    expect(dailyTargets(p, AS_OF)).toEqual({ calories: 1550, proteinG: 125 });
  });

  it('Today never guesses a basis: none → no targets', () => {
    const p = { ...profile, activityLevel: 'sedentary', formulaBasis: undefined } as unknown as Profile;
    expect(dailyTargets(p, AS_OF)).toBeNull();
  });
});

describe('targets version 2 at every caller (targets-v2.md §4)', () => {
  const profile = { ...SAMPLE, startWeightKg: 88, timezone: 'UTC', calorieTarget: null, proteinTargetG: null, formulaBasis: 'average', activityLevel: 'sedentary' };
  const at = new Date('2026-11-28T12:00:00.000Z');
  const server = (targetsVersion: 1 | 2 | null) =>
    Profile.parse({ ...profile, documentId: 'prof1', updatedAt: '2026-11-28T12:00:00.000Z', startDate: '2026-11-28', stepsTarget: null, units: 'metric', theme: 'dark', favoriteRecipes: [], targetsVersion });
  const v2 = computeTargets({ ...SAMPLE, weightKg: 88, formulaBasis: 'average', activityLevel: 'sedentary', targetsVersion: 2 }, AS_OF);

  it('version 2 is ×1.4 and 2.0 g/kg of goal: 1,890 kcal and 140 g for the sample user (v1: 1,550 and 125)', () => {
    expect([v2.calories, v2.proteinG]).toEqual([1890, 140]);
  });

  it('Today and Settings follow the stored version; null and 1 stay on version 1', () => {
    expect(dailyTargets(server(2), AS_OF)).toEqual({ calories: 1890, proteinG: 140 });
    expect(dailyTargets(server(null), AS_OF)).toEqual({ calories: 1550, proteinG: 125 });
    expect(dailyTargets(server(1), AS_OF)).toEqual({ calories: 1550, proteinG: 125 });
    expect(targetSummary({ ...profile, targetsVersion: 2 }, at)).toMatchObject({ calories: '1,890', protein: '140 g' });
    expect(targetSummary({ ...profile, targetsVersion: null }, at)).toMatchObject({ calories: '1,550', protein: '125 g' });
  });

  it('an override still wins on version 2', () => {
    expect(dailyTargets({ ...server(2), calorieTarget: 1700, proteinTargetG: 130 }, AS_OF)).toEqual({ calories: 1700, proteinG: 130 });
  });

  it('the setup reveal shows version 2 with the "tunes it after 4 weeks" estimate copy', () => {
    const r = revealTargets({ ...SAMPLE, formulaBasis: 'average', startWeightKg: 88, units: 'metric', asOf: AS_OF, targetsVersion: 2 });
    expect(r[0]).toMatchObject({ value: '1,890', why: expect.stringContaining('The app tunes it after 4 weeks') });
    expect(r[0].why).toMatch(/estimated/i);
    expect(r[1].value).toBe('140');
  });
});
