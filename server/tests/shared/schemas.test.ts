import {
  HealthResponse,
  MealEntry,
  MealEntryInput,
  MealItem,
  MeResponse,
  Profile,
  ProfileInput,
  Recipe,
  SavedMeal,
  SavedMealInput,
  WeightEntry,
  WeightEntryInput,
} from '../../src/shared/schemas';
import * as shared from '../../src/shared';

// A fictional day for the fictional sample user.
const breakfast = {
  clientId: '7c2f1a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b',
  eatenAt: '2026-11-28T14:05:00.000Z',
  localDate: '2026-11-28',
  slot: 'breakfast',
  description: 'Two eggs scrambled in butter, toast, black coffee',
  source: 'ai',
} as const;
const lunch = {
  clientId: '8d3a2b9f-4c5e-4f60-9bac-1d2e3f4a5b6c',
  eatenAt: '2026-11-28T18:30:00.000Z',
  localDate: '2026-11-28',
  slot: 'lunch',
  description: 'Pasta with tomato sauce and peas, vanilla protein, berries',
  items: [
    { name: 'Pasta with tomato sauce and peas', portion: '1 cup', calories: 150, proteinG: 23 },
    { name: 'Vanilla protein powder', portion: '1 scoop', calories: 120, proteinG: 24 },
    { name: 'Blueberries', portion: '1/2 cup', calories: 42, proteinG: 0.5 },
  ],
  calories: 312,
  proteinG: 47.5,
  source: 'manual',
  servings: 1,
} as const;
const dinner = {
  clientId: '9e4b3c0a-5d6f-4071-8cbd-2e3f4a5b6c7d',
  eatenAt: '2026-11-29T01:15:00.000Z',
  localDate: '2026-11-28',
  slot: 'dinner',
  description: 'Steak, rice and broccoli',
  calories: null,
  source: 'recipe',
  recipe: 'k3n8h2a9d0f7s6g5j4l1q2w3',
  servings: 1.5,
  restaurantPortion: false,
} as const;

const weighIn = {
  clientId: 'a5c4d1b2-6e7f-4182-9dce-3f4a5b6c7d8e',
  measuredAt: '2026-11-28T13:00:00.000Z',
  localDate: '2026-11-28',
  weightKg: 70.9,
  source: 'manual',
} as const;

/** The server's answer for an input profile: formulaBasis, plus the deprecated sex mirror. */
const answer = (p: { sex?: string; [k: string]: unknown }) => {
  const { sex, ...rest } = p;
  return { ...rest, formulaBasis: sex, sex };
};

const profile = {
  heightCm: 191,
  birthDate: '1968-11-23',
  sex: 'average',
  activityLevel: 'sedentary',
  goalWeightKg: 50,
  startWeightKg: 68,
  startDate: '2026-11-28',
  calorieTarget: null,
  units: 'imperial',
  timezone: 'America/Chicago',
  theme: 'dark',
  favoriteRecipes: ['k3n8h2a9d0f7s6g5j4l1q2w3'],
} as const;

const meta = { documentId: 'p9o8i7u6y5t4r3e2w1q0a1s2', updatedAt: '2026-11-28T14:05:01.000Z' };

describe('schemas accept the sample day', () => {
  it.each([breakfast, lunch, dinner])('MealEntryInput: %s', (meal) => {
    expect(MealEntryInput.safeParse(meal).success).toBe(true);
  });

  it('servings defaults to 1', () => {
    expect(MealEntryInput.parse(breakfast).servings).toBe(1);
  });

  it('MealEntry adds server fields', () => {
    const entry = { ...lunch, ...meta, estimateStatus: 'done', notes: 'Assumed plain dried pasta.', deletedAt: null };
    expect(MealEntry.parse(entry).estimateStatus).toBe('done');
    expect(MealEntry.safeParse({ ...entry, estimateStatus: 'failed', estimateError: 'daily_limit' }).success).toBe(true);
    expect(MealEntry.safeParse({ ...entry, estimateStatus: 'nope' }).success).toBe(false);
  });

  it('MealItem', () => {
    expect(MealItem.safeParse(lunch.items[0]).success).toBe(true);
    expect(MealItem.safeParse({ ...lunch.items[0], calories: 1.5 }).success).toBe(false);
    expect(MealItem.safeParse({ ...lunch.items[0], proteinG: -1 }).success).toBe(false);
  });

  it('WeightEntryInput and WeightEntry: a 70.9 kg weigh-in', () => {
    expect(WeightEntryInput.safeParse(weighIn).success).toBe(true);
    expect(WeightEntry.safeParse({ ...weighIn, ...meta, deletedAt: null }).success).toBe(true);
  });

  it('SavedMealInput and SavedMeal', () => {
    const saved = {
      clientId: 'b6d5e2c3-7f80-4293-aedf-4a5b6c7d8e9f',
      name: 'Bean chili',
      description: lunch.description,
      items: lunch.items,
      calories: 312,
      proteinG: 47.5,
    };
    expect(SavedMealInput.safeParse(saved).success).toBe(true);
    expect(SavedMeal.safeParse({ ...saved, ...meta, deletedAt: null }).success).toBe(true);
  });

  it('Recipe', () => {
    const recipe = {
      documentId: 'k3n8h2a9d0f7s6g5j4l1q2w3',
      title: 'Lemon chicken and rice',
      summary: 'Bright, quick, high protein.',
      ingredients: [{ qty: '200 g', name: 'chicken thigh' }],
      steps: ['Season the chicken.', 'Pan-fry 6 minutes a side.'],
      prepMinutes: 25,
      servings: 2,
      caloriesPerServing: 520,
      proteinPerServing: 42,
      tags: ['dinner', 'meal-prep'],
    };
    expect(Recipe.safeParse(recipe).success).toBe(true);
    expect(Recipe.safeParse({ ...recipe, tags: ['brunch'] }).success).toBe(false);
  });

  it('ProfileInput and Profile', () => {
    expect(ProfileInput.safeParse(profile).success).toBe(true);
    // The server answers formulaBasis (and, for one release, the deprecated sex mirror)
    expect(Profile.safeParse({ ...answer(profile), ...meta }).success).toBe(true);
    expect(ProfileInput.safeParse({ ...profile, timezone: 'Mars/Olympus' }).success).toBe(false);
    expect(ProfileInput.safeParse({ ...profile, theme: 'neon' }).success).toBe(false);
  });

  it('MeResponse', () => {
    const user = { documentId: 'u1s2e3r4d5o6c7i8d9a0b1c2', name: 'Sam Sample', email: 'sam.sample@example.test' };
    expect(MeResponse.safeParse({ user, role: 'Pending', profile: null }).success).toBe(true);
    expect(MeResponse.safeParse({ user, role: 'Member', profile: { ...answer(profile), ...meta } }).success).toBe(true);
    expect(MeResponse.safeParse({ user, role: 'Admin', profile: null }).success).toBe(false);
  });

  it('HealthResponse', () => {
    const health = { ok: true, strapiVersion: '0.0.0-experimental.x', serverTime: '2026-11-28T14:05:00.000Z' };
    // A server from before the commit field, and one with it
    expect(HealthResponse.safeParse(health).success).toBe(true);
    expect(HealthResponse.safeParse({ ...health, commit: '1aba4b0' }).success).toBe(true);
    expect(HealthResponse.safeParse({ ...health, commit: 'unknown' }).success).toBe(true);
    expect(HealthResponse.safeParse({ ...health, commit: 'not a sha' }).success).toBe(false);
    expect(HealthResponse.safeParse({ ok: false, strapiVersion: 'x', serverTime: '2026-11-28T14:05:00.000Z' }).success).toBe(false);
  });
});

describe('schemas reject bad input', () => {
  it('weightKg: 0', () => {
    expect(WeightEntryInput.safeParse({ ...weighIn, weightKg: 0 }).success).toBe(false);
  });

  it('weightKg out of range', () => {
    expect(WeightEntryInput.safeParse({ ...weighIn, weightKg: 20 }).success).toBe(false);
    expect(WeightEntryInput.safeParse({ ...weighIn, weightKg: 400 }).success).toBe(false);
  });

  it('an empty description', () => {
    expect(MealEntryInput.safeParse({ ...breakfast, description: '' }).success).toBe(false);
  });

  it('a description over 500 characters', () => {
    expect(MealEntryInput.safeParse({ ...breakfast, description: 'x'.repeat(501) }).success).toBe(false);
  });

  it('a non-uuid clientId', () => {
    expect(MealEntryInput.safeParse({ ...breakfast, clientId: 'not-a-uuid' }).success).toBe(false);
    expect(WeightEntryInput.safeParse({ ...weighIn, clientId: '123' }).success).toBe(false);
  });

  it('a malformed localDate', () => {
    expect(MealEntryInput.safeParse({ ...breakfast, localDate: '2026-13-01' }).success).toBe(false);
    expect(MealEntryInput.safeParse({ ...breakfast, localDate: '28/11/2026' }).success).toBe(false);
  });

  it('servings of 0', () => {
    expect(MealEntryInput.safeParse({ ...breakfast, servings: 0 }).success).toBe(false);
  });
});

it('index re-exports every module', () => {
  for (const name of [
    'computeTargets', 'emaTrend', 'milestones', 'kgToLb', 'lbToKg', 'formatWeight', 'localDateOf', 'defaultSlot',
    'MealItem', 'MealEntryInput', 'MealEntry', 'WeightEntryInput', 'WeightEntry', 'SavedMealInput', 'SavedMeal',
    'Recipe', 'ProfileInput', 'Profile', 'MeResponse', 'HealthResponse',
  ]) {
    expect(shared).toHaveProperty(name);
  }
});
