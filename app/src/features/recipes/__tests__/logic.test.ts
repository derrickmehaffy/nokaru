import type { Recipe } from '@nokaru/shared';

import { fitOf, fitText, recipeAt, servingsText, shownRecipes, slotForRecipe } from '../logic';

const r = (over: Partial<Recipe>): Recipe => ({
  documentId: 'r1',
  title: 'Recipe',
  summary: '',
  ingredients: [],
  steps: [],
  prepMinutes: 10,
  servings: 2,
  caloriesPerServing: 400,
  proteinPerServing: 30,
  tags: [],
  ...over,
});

describe('recipe logic', () => {
  it('scales the numbers by servings', () => {
    expect(recipeAt(r({ caloriesPerServing: 415, proteinPerServing: 32.5 }), 1.5)).toEqual({ calories: 623, proteinG: 48.8 });
    expect(servingsText(0.5)).toBe('0.5');
    expect(servingsText(2)).toBe('2');
  });

  it('says whether it fits what is left', () => {
    expect(fitOf(r({ caloriesPerServing: 400 }), { calories: 400, proteinG: 10 })).toEqual({ fits: true });
    const over = fitOf(r({ caloriesPerServing: 1500 }), { calories: 250, proteinG: 10 });
    expect(fitText(over)).toBe('Over by 1,250 kcal');
    // Nothing left: the whole serving is over.
    expect(fitOf(r({ caloriesPerServing: 300 }), { calories: -100, proteinG: 0 })).toEqual({ fits: false, overBy: 300 });
    expect(fitOf(r({ caloriesPerServing: 300 }), { calories: 500, proteinG: 0 }, 2)).toEqual({ fits: false, overBy: 100 });
  });

  it('filters by every chosen tag, and sorts what fits by protein', () => {
    const list = [
      r({ documentId: 'a', title: 'Bowl', tags: ['lunch', 'quick'], proteinPerServing: 20 }),
      r({ documentId: 'b', title: 'Apple oats', tags: ['breakfast', 'quick'], proteinPerServing: 40 }),
      r({ documentId: 'c', title: 'Chili', tags: ['dinner'], caloriesPerServing: 900, proteinPerServing: 60 }),
    ];
    const none = new Set<never>();
    expect(shownRecipes(list, { tags: none, fitsToday: false, left: null }).map((x) => x.documentId)).toEqual(['b', 'a', 'c']);
    expect(shownRecipes(list, { tags: new Set(['quick', 'lunch'] as const), fitsToday: false, left: null }).map((x) => x.documentId)).toEqual(['a']);
    expect(shownRecipes(list, { tags: none, fitsToday: true, left: { calories: 500, proteinG: 50 } }).map((x) => x.documentId)).toEqual(['b', 'a']);
    // Without targets "Fits today" can't filter.
    expect(shownRecipes(list, { tags: none, fitsToday: true, left: null })).toHaveLength(3);
  });

  it('picks the slot: the time of day when tagged, else the first meal tag', () => {
    // Several meal tags: the one for now wins (QA on #346: tacos at 11:23 went to dinner).
    expect(slotForRecipe(r({ tags: ['dinner', 'lunch'] }), 'lunch')).toBe('lunch');
    expect(slotForRecipe(r({ tags: ['quick', 'dinner', 'lunch'] }), 'dinner')).toBe('dinner');
    // Not tagged for now: the first meal tag.
    expect(slotForRecipe(r({ tags: ['quick', 'dinner', 'lunch'] }), 'snack')).toBe('dinner');
    expect(slotForRecipe(r({ tags: ['breakfast'] }), 'dinner')).toBe('breakfast');
    // No meal tag: the time of day.
    expect(slotForRecipe(r({ tags: ['meal-prep'] }), 'lunch')).toBe('lunch');
  });
});
