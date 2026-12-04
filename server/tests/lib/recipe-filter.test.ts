/** The shared recipe filters (@nokaru/shared recipe-filter): what the app and find_recipes both run. */
import { HIGH_PROTEIN_PER_100_KCAL, RecipeFilter, filterRecipes, proteinPer100Kcal, recipeMatches, type FilterableRecipe } from '../../src/shared/recipe-filter';

const r = (title: string, over: Partial<FilterableRecipe> = {}): FilterableRecipe => ({
  title,
  tags: [],
  prepMinutes: 20,
  caloriesPerServing: 400,
  proteinPerServing: 30,
  ingredients: [{ name: 'rice' }],
  ...over,
});

const OATS = r('Overnight oats', { tags: ['breakfast', 'meal-prep'], prepMinutes: 5, caloriesPerServing: 350, proteinPerServing: 32, ingredients: [{ name: 'rolled oats' }, { name: 'Greek yogurt' }] });
const STEAK = r('Steak and eggs', { tags: ['breakfast', 'dinner'], prepMinutes: 15, caloriesPerServing: 470, proteinPerServing: 56, ingredients: [{ name: 'sirloin steak (raw weight)' }, { name: 'eggs' }] });
const TACOS = r('Chicken tacos', { tags: ['dinner', 'quick'], prepMinutes: 25, caloriesPerServing: 620, proteinPerServing: 45, ingredients: [{ name: 'chicken thighs' }, { name: 'corn tortillas' }] });
const MINE = r('My soup', { tags: ['lunch'], prepMinutes: null, caloriesPerServing: null, proteinPerServing: null, ingredients: [{ name: 'lentils' }] });
const ALL = [TACOS, STEAK, OATS, MINE];
const titles = (f: RecipeFilter) => filterRecipes(ALL, f).map((x) => x.title);

describe('protein per 100 kcal', () => {
  it('is protein ÷ kcal × 100 to 0.1 g, and null when unknown or kcal is 0', () => {
    expect(proteinPer100Kcal({ caloriesPerServing: 470, proteinPerServing: 56 })).toBe(11.9);
    expect(proteinPer100Kcal({ caloriesPerServing: null, proteinPerServing: 10 })).toBeNull();
    expect(proteinPer100Kcal({ caloriesPerServing: 0, proteinPerServing: 10 })).toBeNull();
    expect(HIGH_PROTEIN_PER_100_KCAL).toBe(8);
  });
});

describe('filters', () => {
  it('no filter: everything, by title', () => {
    expect(titles({})).toEqual(['Chicken tacos', 'My soup', 'Overnight oats', 'Steak and eggs']);
  });

  it('meal types match any; tags must all match', () => {
    expect(titles({ meal: ['lunch', 'dinner'] })).toEqual(['Chicken tacos', 'My soup', 'Steak and eggs']);
    expect(titles({ tags: ['breakfast', 'meal-prep'] })).toEqual(['Overnight oats']);
  });

  it('numbers per serving; an unknown number never passes a filter on it', () => {
    expect(titles({ maxPrepMinutes: 15 })).toEqual(['Overnight oats', 'Steak and eggs']);
    expect(titles({ maxKcal: 500 })).toEqual(['Overnight oats', 'Steak and eggs']);
    expect(titles({ minKcal: 500 })).toEqual(['Chicken tacos']);
    expect(titles({ minProteinG: 40 })).toEqual(['Chicken tacos', 'Steak and eggs']);
    // 32/350 = 9.1, 56/470 = 11.9, 45/620 = 7.3
    expect(titles({ highProtein: true })).toEqual(['Overnight oats', 'Steak and eggs']);
  });

  it('search finds every word in the title or an ingredient, any case', () => {
    expect(titles({ search: 'YOGURT' })).toEqual(['Overnight oats']);
    expect(titles({ search: 'steak eggs' })).toEqual(['Steak and eggs']);
    expect(titles({ search: 'steak yogurt' })).toEqual([]);
    expect(titles({ search: 'lentil' })).toEqual(['My soup']);
  });

  it('includes needs every term in some ingredient; leaveOut drops any match', () => {
    expect(titles({ includes: ['chicken', 'tortilla'] })).toEqual(['Chicken tacos']);
    expect(titles({ leaveOut: ['egg', 'chicken'] })).toEqual(['My soup', 'Overnight oats']);
  });

  it('filters combine', () => {
    expect(titles({ meal: ['breakfast'], highProtein: true, maxPrepMinutes: 10 })).toEqual(['Overnight oats']);
  });

  it('sorts; unknown numbers last whichever way', () => {
    expect(titles({ sort: 'most_protein' })).toEqual(['Steak and eggs', 'Chicken tacos', 'Overnight oats', 'My soup']);
    expect(titles({ sort: 'protein_per_100_kcal' })).toEqual(['Steak and eggs', 'Overnight oats', 'Chicken tacos', 'My soup']);
    expect(titles({ sort: 'quickest' })).toEqual(['Overnight oats', 'Steak and eggs', 'Chicken tacos', 'My soup']);
    expect(titles({ sort: 'fewest_kcal' })).toEqual(['Overnight oats', 'Steak and eggs', 'Chicken tacos', 'My soup']);
  });

  it('a recipe with odd data never throws', () => {
    const odd = { title: 'Odd', tags: null, ingredients: [null, { name: 3 }] } as unknown as FilterableRecipe;
    expect(recipeMatches(odd, { search: 'odd', includes: ['x'] })).toBe(false);
    expect(recipeMatches(odd, { search: 'odd' })).toBe(true);
  });

  it('the input is bounded and strict', () => {
    expect(RecipeFilter.safeParse({ search: 'x'.repeat(81) }).success).toBe(false);
    expect(RecipeFilter.safeParse({ includes: ['a', 'b', 'c', 'd', 'e', 'f'] }).success).toBe(false);
    expect(RecipeFilter.safeParse({ tags: ['vegan'] }).success).toBe(false);
    expect(RecipeFilter.safeParse({ whatever: 1 }).success).toBe(false);
    expect(RecipeFilter.safeParse({ meal: ['lunch'], sort: 'quickest' }).success).toBe(true);
  });
});
