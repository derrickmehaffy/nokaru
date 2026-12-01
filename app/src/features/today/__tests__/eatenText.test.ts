import { eatenText } from '../logic';

describe('eatenText (the meal row, meal-finetune §H)', () => {
  it.each([
    [1, null],
    [null, null],
    [0.25, '¼ eaten'],
    [0.5, '½ eaten'],
    [0.75, '¾ eaten'],
    [0.6, '60% eaten'],
    [1.5, '1½×'],
    [2, '2×'],
    [1.25, '1.25×'],
    [10, '10×'],
  ])('%p → %p', (servings, text) => {
    expect(eatenText(servings)).toBe(text);
  });
});
