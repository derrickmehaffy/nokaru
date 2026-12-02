/** My recipes (docs/contracts/user-recipes.md §2): the shared schemas and their caps. */
import { MAX_USER_RECIPES, USER_RECIPE_LIMITS, UserRecipe, UserRecipeInput } from '../../src/shared/schemas';

const recipe = {
  clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f',
  title: '  Chicken burrito bowl  ',
  summary: null,
  ingredients: [
    { qty: '150 g', name: 'chicken breast' },
    { qty: '', name: 'salt' },
  ],
  steps: ['Cook the chicken.', 'Build the bowl.'],
  servings: 2,
  prepMinutes: 25,
  tags: ['lunch', 'meal-prep'],
  caloriesPerServing: null,
  proteinPerServing: null,
} as const;

it('the constants', () => {
  expect(MAX_USER_RECIPES).toBe(200);
  expect(USER_RECIPE_LIMITS).toMatchObject({ title: 120, ingredients: 60, steps: 40, servings: 50, prepMinutes: 1_440, tags: 7 });
});

it('parses, trims, defaults steps and tags, and drops unknown keys (per-user rule)', () => {
  const out = UserRecipeInput.parse({ ...recipe, extra: 1, estimate: { status: 'done', at: '2026-12-01T00:00:00Z' } });
  expect(out.title).toBe('Chicken burrito bowl');
  expect(out).not.toHaveProperty('extra');
  expect(out).not.toHaveProperty('estimate');
  const { steps: _s, tags: _t, ...bare } = recipe;
  expect(UserRecipeInput.parse(bare)).toMatchObject({ steps: [], tags: [] });
  expect(UserRecipeInput.parse({ ...recipe, caloriesPerServing: 640, proteinPerServing: 45.5 })).toMatchObject({ caloriesPerServing: 640, proteinPerServing: 45.5 });
});

it.each([
  ['an empty title', { title: '   ' }],
  ['a title over 120', { title: 't'.repeat(121) }],
  ['no ingredients', { ingredients: [] }],
  ['61 ingredients', { ingredients: Array.from({ length: 61 }, () => ({ qty: '1', name: 'x' })) }],
  ['a qty over 40', { ingredients: [{ qty: 'q'.repeat(41), name: 'x' }] }],
  ['an ingredient with no name', { ingredients: [{ qty: '1', name: ' ' }] }],
  ['41 steps', { steps: Array.from({ length: 41 }, () => 'step') }],
  ['an empty step', { steps: [' '] }],
  ['0 servings', { servings: 0 }],
  ['51 servings', { servings: 51 }],
  ['3 decimals of servings', { servings: 1.333 }],
  ['prep over a day', { prepMinutes: 1_441 }],
  ['fractional prep minutes', { prepMinutes: 2.5 }],
  ['an unknown tag', { tags: ['dessert'] }],
  ['a repeated tag', { tags: ['lunch', 'lunch'] }],
  ['0 kcal', { caloriesPerServing: 0 }],
  ['5001 kcal', { caloriesPerServing: 5_001 }],
  ['fractional kcal', { caloriesPerServing: 640.5 }],
  ['protein with 2 decimals', { proteinPerServing: 12.25 }],
])('%s is refused', (_n, over) => {
  expect(UserRecipeInput.safeParse({ ...recipe, ...over }).success).toBe(false);
});

it('the stored recipe carries the server fields and the estimate', () => {
  const stored = UserRecipe.parse({
    ...recipe,
    documentId: 'abcdefghijklmnopqrstuvwx',
    updatedAt: '2026-12-01T12:00:00Z',
    deletedAt: null,
    estimate: { status: 'low', at: '2026-12-01T12:00:00Z' },
  });
  expect(stored.estimate).toEqual({ status: 'low', at: '2026-12-01T12:00:00Z' });
  expect(UserRecipe.safeParse({ ...stored, estimate: { status: 'pending', at: '2026-12-01T12:00:00Z' } }).success).toBe(false);
});
