import { BirthDate, MealEntryInput, MealItem, ProfileInput, Profile, Recipe, SavedMealInput } from '../../src/shared/schemas';

/** The fictional sample user's profile. */
const profile = {
  heightCm: 191,
  birthDate: '1968-11-23',
  sex: 'average',
  activityLevel: 'sedentary',
  goalWeightKg: 70,
  startWeightKg: 88,
  startDate: '2026-11-28',
  calorieTarget: null,
  units: 'imperial',
  timezone: 'America/Chicago',
  theme: 'dark',
} as const;

const issuePaths = (r: { success: boolean; error?: { issues: Array<{ path: PropertyKey[] }> } }) =>
  (r.error?.issues ?? []).map((i) => i.path.join('.'));

/** YYYY-MM-DD for today (UTC) moved by whole years and days. */
const shift = (years: number, days = 0) => {
  const d = new Date();
  const t = new Date(Date.UTC(d.getUTCFullYear() + years, d.getUTCMonth(), d.getUTCDate() + days));
  return t.toISOString().slice(0, 10);
};

describe('calorieTarget is never below the floor for the sex', () => {
  it.each([
    ['male', 1500, true],
    ['male', 1499, false],
    ['female', 1200, true],
    ['female', 1199, false],
    ['female', 1499, true],
    ['male', 6000, true],
    ['male', 6001, false],
    ['average', 1350, true],
    ['average', 1349, false],
  ] as const)('%s %d → %s', (basis, calorieTarget, ok) => {
    const { sex: _sex, ...rest } = profile;
    const r = ProfileInput.safeParse({ ...rest, formulaBasis: basis, calorieTarget });
    expect(r.success).toBe(ok);
    if (!ok) expect(issuePaths(r)).toContain('calorieTarget');
  });

  it('null or missing means "use the computed target"', () => {
    expect(ProfileInput.safeParse({ ...profile, calorieTarget: null }).success).toBe(true);
    const { calorieTarget: _c, ...rest } = profile;
    expect(ProfileInput.safeParse(rest).success).toBe(true);
  });

  it('the Profile response schema applies the same rule', () => {
    const meta = { documentId: 'p9o8i7u6y5t4r3e2w1q0a1s2', updatedAt: '2026-11-28T14:05:01.000Z' };
    const { sex: _sex, ...rest } = profile;
    const answer = { ...rest, formulaBasis: 'male' as const, ...meta };
    expect(Profile.safeParse({ ...answer, calorieTarget: 1499 }).success).toBe(false);
    expect(Profile.safeParse({ ...answer, calorieTarget: 1500 }).success).toBe(true);
  });
});

describe('numeric profile bounds', () => {
  it.each([
    ['heightCm', 99, false],
    ['heightCm', 100, true],
    ['heightCm', 250, true],
    ['heightCm', 251, false],
    ['proteinTargetG', 19, false],
    ['proteinTargetG', 20, true],
    ['proteinTargetG', 400, true],
    ['proteinTargetG', 401, false],
    ['stepsTarget', -1, false],
    ['stepsTarget', 0, true],
    ['stepsTarget', 100000, true],
    ['stepsTarget', 100001, false],
  ] as const)('%s %d → %s', (field, value, ok) => {
    const r = ProfileInput.safeParse({ ...profile, [field]: value });
    expect(r.success).toBe(ok);
    if (!ok) expect(issuePaths(r)).toContain(field);
  });
});

describe('birthDate gives an age of 18–120 and is never in the future', () => {
  it.each([
    ['exactly 18 today', shift(-18), true],
    ['18 tomorrow (17 today)', shift(-18, 1), false],
    ['exactly 120 today', shift(-120), true],
    ['121 today', shift(-121), false],
    ['120 and 364 days', shift(-121, 1), true],
    ['today', shift(0), false],
    ['tomorrow', shift(0, 1), false],
  ])('%s', (_label, birthDate, ok) => {
    expect(BirthDate.safeParse(birthDate).success).toBe(ok);
    const r = ProfileInput.safeParse({ ...profile, birthDate });
    expect(r.success).toBe(ok);
    if (!ok) expect(issuePaths(r)).toContain('birthDate');
  });
});

describe('names and descriptions are trimmed before min(1)', () => {
  const meal = {
    clientId: '7c2f1a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b',
    eatenAt: '2026-11-28T14:05:00.000Z',
    localDate: '2026-11-28',
    slot: 'breakfast',
    description: 'Eggs',
    source: 'ai',
  } as const;

  it.each(['', ' ', '   \t\n '])('description %j is refused', (description) => {
    expect(MealEntryInput.safeParse({ ...meal, description }).success).toBe(false);
  });

  it('a description is trimmed', () => {
    expect(MealEntryInput.parse({ ...meal, description: '  Eggs  ' }).description).toBe('Eggs');
  });

  it('a one-character description is accepted', () => {
    expect(MealEntryInput.safeParse({ ...meal, description: 'x' }).success).toBe(true);
  });

  it('item, saved meal and recipe names are trimmed and must not be blank', () => {
    const item = { name: '  Eggs ', portion: '2', calories: 140, proteinG: 12 };
    expect(MealItem.parse(item).name).toBe('Eggs');
    expect(MealItem.safeParse({ ...item, name: '   ' }).success).toBe(false);

    const saved = { clientId: 'b6d5e2c3-7f80-4293-aedf-4a5b6c7d8e9f', name: ' Bowl ', description: '', items: [], calories: 0, proteinG: 0 };
    expect(SavedMealInput.parse(saved).name).toBe('Bowl');
    expect(SavedMealInput.safeParse({ ...saved, name: ' ' }).success).toBe(false);

    const recipe = {
      documentId: 'k3n8h2a9d0f7s6g5j4l1q2w3',
      title: '  ',
      summary: '',
      ingredients: [],
      steps: [],
      prepMinutes: 1,
      servings: 1,
      caloriesPerServing: 1,
      proteinPerServing: 0,
      tags: [],
    };
    expect(Recipe.safeParse(recipe).success).toBe(false);
  });

  it('the 500-character limit applies after trimming', () => {
    expect(MealEntryInput.safeParse({ ...meal, description: ` ${'x'.repeat(500)} ` }).success).toBe(true);
    expect(MealEntryInput.safeParse({ ...meal, description: 'x'.repeat(501) }).success).toBe(false);
  });
});

describe("ProfileInput keeps the app's current writes working (deprecated `sex`, one release)", () => {
  const { sex: _sex, ...base } = profile;

  it('a Partial<ProfileInput> with `sex` compiles, and safeParse keeps `sex` as sent (no remapping)', () => {
    // Mirrors app/src/setup/profile.ts buildProfileInput + saveProfile on main
    const draft: Partial<ProfileInput> = { ...base, sex: 'male' };
    const parsed = ProfileInput.safeParse(draft);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ sex: 'male' });
    expect(parsed.data).not.toHaveProperty('formulaBasis');
  });

  it('formulaBasis alone, or both, are accepted and kept', () => {
    expect(ProfileInput.parse({ ...base, formulaBasis: 'average' })).toMatchObject({ formulaBasis: 'average' });
    expect(ProfileInput.parse({ ...base, formulaBasis: 'average', sex: 'male' })).toMatchObject({ formulaBasis: 'average', sex: 'male' });
  });

  it('neither is refused, on formulaBasis', () => {
    const r = ProfileInput.safeParse(base);
    expect(r.success).toBe(false);
    expect(issuePaths(r)).toContain('formulaBasis');
  });

  it('the floor follows formulaBasis, else sex', () => {
    expect(ProfileInput.safeParse({ ...base, sex: 'female', calorieTarget: 1199 }).success).toBe(false);
    expect(ProfileInput.safeParse({ ...base, sex: 'male', formulaBasis: 'average', calorieTarget: 1350 }).success).toBe(true);
  });
});
