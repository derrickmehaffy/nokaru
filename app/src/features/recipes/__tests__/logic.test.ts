import type { Recipe } from '@nokaru/shared';

import { fitOf, fitText, FORM_TAG_CHIPS, quickFromMinutes, recipeAt, servingsText } from '../logic';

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

  it('works out quick from the prep minutes', () => {
    expect(quickFromMinutes(['dinner'], 30)).toEqual(['dinner', 'quick']);
    expect(quickFromMinutes(['quick', 'dinner'], 31)).toEqual(['dinner']);
    // No minutes (0) is not quick
    expect(quickFromMinutes(['quick'], 0)).toEqual([]);
    expect(FORM_TAG_CHIPS.map((c) => c.tag)).not.toContain('quick');
  });
});
