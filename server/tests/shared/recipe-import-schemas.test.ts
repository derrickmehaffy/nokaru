/** Recipe import's shared schemas (docs/contracts/recipe-import.md §1–§2). */
import { PhotoMode, RecipeImportInput, RecipeImportResult, RecipePhotoEstimate, USER_RECIPE_LIMITS, UserRecipe, UserRecipeInput } from '../../src/shared/schemas';

const recipe = {
  kind: 'recipe',
  title: 'Chicken burrito bowl',
  servings: 4,
  prepMinutes: 25,
  ingredients: [{ qty: '300 g', name: 'chicken breast' }],
  steps: ['Cook the rice.'],
  tags: ['lunch'],
  perServing: { kcal: 520, proteinG: 38 },
  truncated: { ingredients: 0, steps: 0 },
} as const;
const mine = { clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f', title: 'Bowl', ingredients: [{ qty: '', name: 'rice' }], servings: 2, prepMinutes: 10 };

describe('mode=recipe', () => {
  it('is a photo mode', () => {
    expect(PhotoMode.safeParse('recipe').success).toBe(true);
  });
});

describe('RecipePhotoEstimate', () => {
  it('a recipe, with or without printed numbers or servings, and unknown with wanted recipe, parse', () => {
    expect(RecipePhotoEstimate.parse(recipe)).toEqual(recipe);
    expect(RecipePhotoEstimate.safeParse({ ...recipe, perServing: null, servings: null, prepMinutes: null, steps: [], tags: [] }).success).toBe(true);
    expect(RecipePhotoEstimate.safeParse({ kind: 'unknown', wanted: 'recipe' }).success).toBe(true);
    expect(RecipePhotoEstimate.safeParse({ kind: 'unknown', wanted: 'recipe', reason: 'A menu' }).success).toBe(true);
  });

  it.each([
    ['61 ingredients', { ingredients: Array.from({ length: 61 }, () => ({ qty: '', name: 'x' })) }],
    ['41 steps', { steps: Array.from({ length: 41 }, () => 'x') }],
    ['a tag outside the set', { tags: ['dessert'] }],
    ['a repeated tag', { tags: ['lunch', 'lunch'] }],
    ['a title over 120', { title: 'x'.repeat(121) }],
    ['servings over 50', { servings: 51 }],
    ['kcal per serving over 5,000', { perServing: { kcal: 5_001, proteinG: 1 } }],
    ['no truncated counts', { truncated: undefined }],
  ])('%s is refused (the server trims first)', (_n, over) => {
    expect(RecipePhotoEstimate.safeParse({ ...recipe, ...over }).success).toBe(false);
  });

  it('unknown names what was asked for', () => {
    expect(RecipePhotoEstimate.safeParse({ kind: 'unknown', wanted: 'receipt' }).success).toBe(false);
    expect(RecipePhotoEstimate.safeParse({ kind: 'unknown' }).success).toBe(false);
  });
});

describe('source on a user recipe', () => {
  it('optional, trimmed, at most 120, empty becomes null', () => {
    expect(USER_RECIPE_LIMITS.source).toBe(120);
    expect(UserRecipeInput.parse(mine)).not.toHaveProperty('source');
    expect(UserRecipeInput.parse({ ...mine, source: '  Imported from a photo  ' }).source).toBe('Imported from a photo');
    expect(UserRecipeInput.parse({ ...mine, source: '   ' }).source).toBeNull();
    expect(UserRecipeInput.parse({ ...mine, source: null }).source).toBeNull();
    expect(UserRecipeInput.safeParse({ ...mine, source: 'x'.repeat(121) }).success).toBe(false);
  });

  it('a pulled recipe parses with and without it', () => {
    const row = { ...mine, steps: [], tags: [], documentId: 'd1', updatedAt: '2026-12-02T10:00:00.000Z', deletedAt: null };
    expect(UserRecipe.parse({ ...row, source: 'Grandma' }).source).toBe('Grandma');
    expect(UserRecipe.parse(row).source).toBeUndefined();
  });
});

describe('RecipeImportInput and RecipeImportResult (§5.1)', () => {
  it('the url only, at most 2,048; no other key', () => {
    expect(RecipeImportInput.safeParse({ url: 'https://example.com/r/1' }).success).toBe(true);
    for (const body of [{ url: '' }, { url: 'x'.repeat(2_049) }, { url: 'https://example.com', other: 1 }, {}]) expect(RecipeImportInput.safeParse(body).success).toBe(false);
  });

  it('a recipe or unknown, each with site: a plain lowercase host up to 100, or null', () => {
    expect(RecipeImportResult.safeParse({ ...recipe, site: 'example.com' }).success).toBe(true);
    expect(RecipeImportResult.safeParse({ ...recipe, site: null }).success).toBe(true);
    expect(RecipeImportResult.safeParse({ kind: 'unknown', wanted: 'recipe', site: 'example.com' }).success).toBe(true);
    for (const site of ['Example.com', 'example.com:443', 'example.com/path', 'x'.repeat(101)]) expect(RecipeImportResult.safeParse({ ...recipe, site }).success).toBe(false);
    expect(RecipeImportResult.safeParse(recipe).success).toBe(false);
  });
});
