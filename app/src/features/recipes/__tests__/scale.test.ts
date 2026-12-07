import { cookFactor, cookingForLine, factorText, formatQty, ingredientsHeader, parseQty, scaleQty } from '../scale';

describe('cooking for 2: the factor', () => {
  it('is 1 when cooking for one, whatever the servings', () => {
    expect(cookFactor(1, 3, 4)).toBe(1);
    expect(cookFactor(1, 1, 1)).toBe(1);
  });

  it('is servings × 2 over the recipe servings when cooking for two', () => {
    expect(cookFactor(2, 1, 1)).toBe(2);
    expect(cookFactor(2, 1, 4)).toBe(0.5);
    expect(cookFactor(2, 1.5, 1)).toBe(3);
    expect(cookFactor(2, 2, 4)).toBe(1);
  });

  it('treats a recipe with no servings as one serving', () => {
    expect(cookFactor(2, 1, 0)).toBe(2);
  });
});

describe('parseQty', () => {
  it('reads whole numbers and decimals, keeping the rest as written', () => {
    expect(parseQty('7 oz')).toEqual({ value: 7, fraction: false, rest: ' oz' });
    expect(parseQty('2')).toEqual({ value: 2, fraction: false, rest: '' });
    expect(parseQty('6.5 oz')).toEqual({ value: 6.5, fraction: false, rest: ' oz' });
    expect(parseQty('.5 tsp')).toEqual({ value: 0.5, fraction: false, rest: ' tsp' });
    expect(parseQty('1.5kg')).toEqual({ value: 1.5, fraction: false, rest: 'kg' });
    expect(parseQty('1,000 g')).toEqual({ value: 1000, fraction: false, rest: ' g' });
    expect(parseQty('  3 cloves')).toEqual({ value: 3, fraction: false, rest: ' cloves' });
  });

  it('reads fraction glyphs', () => {
    expect(parseQty('½ cup')).toEqual({ value: 0.5, fraction: true, rest: ' cup' });
    expect(parseQty('¼ cup')).toEqual({ value: 0.25, fraction: true, rest: ' cup' });
    expect(parseQty('¾ cup')).toEqual({ value: 0.75, fraction: true, rest: ' cup' });
    expect(parseQty('⅓ cup')?.value).toBeCloseTo(1 / 3);
    expect(parseQty('⅔ cup')?.value).toBeCloseTo(2 / 3);
    expect(parseQty('⅔ cup')?.fraction).toBe(true);
  });

  it('reads slash fractions and mixed numbers', () => {
    expect(parseQty('1/2 cup')).toEqual({ value: 0.5, fraction: true, rest: ' cup' });
    expect(parseQty('1/2')).toEqual({ value: 0.5, fraction: true, rest: '' });
    expect(parseQty('1 1/2 cups')).toEqual({ value: 1.5, fraction: true, rest: ' cups' });
    expect(parseQty('2 3/4 cups')).toEqual({ value: 2.75, fraction: true, rest: ' cups' });
    expect(parseQty('1½ cups')).toEqual({ value: 1.5, fraction: true, rest: ' cups' });
    expect(parseQty('1 ½ cups')).toEqual({ value: 1.5, fraction: true, rest: ' cups' });
  });

  it('keeps a note in brackets as written', () => {
    expect(parseQty('1 can (14 oz)')).toEqual({ value: 1, fraction: false, rest: ' can (14 oz)' });
    expect(parseQty('1-inch piece')).toEqual({ value: 1, fraction: false, rest: '-inch piece' });
    expect(parseQty('2, diced')).toEqual({ value: 2, fraction: false, rest: ', diced' });
  });

  it('has nothing to read in words, empty text, ranges or a zero denominator', () => {
    expect(parseQty('a pinch')).toBeNull();
    expect(parseQty('to taste')).toBeNull();
    expect(parseQty('')).toBeNull();
    expect(parseQty('   ')).toBeNull();
    expect(parseQty('2-3 cloves')).toBeNull();
    expect(parseQty('2 – 3 cloves')).toBeNull();
    expect(parseQty('2 to 3 cloves')).toBeNull();
    expect(parseQty('1/0 cup')).toBeNull();
    expect(parseQty('1 1/0 cup')).toBeNull();
    expect(parseQty('1/2/3')).toBeNull();
    expect(parseQty('1.5.2')).toBeNull();
  });
});

describe('formatQty', () => {
  it('prints halves, quarters and thirds as glyphs when the input used fractions', () => {
    expect(formatQty(0.5, true)).toBe('½');
    expect(formatQty(0.25, true)).toBe('¼');
    expect(formatQty(0.75, true)).toBe('¾');
    expect(formatQty(1 / 3, true)).toBe('⅓');
    expect(formatQty(2 / 3, true)).toBe('⅔');
    expect(formatQty(1.5, true)).toBe('1½');
    expect(formatQty(2.25, true)).toBe('2¼');
    expect(formatQty(3, true)).toBe('3');
    expect(formatQty(1, true)).toBe('1');
  });

  it('falls back to one decimal for a fraction off the grid', () => {
    expect(formatQty(0.375, true)).toBe('0.4');
    expect(formatQty(1.2, true)).toBe('1.2');
  });

  it('prints decimals to at most one place', () => {
    expect(formatQty(0.5, false)).toBe('0.5');
    expect(formatQty(13, false)).toBe('13');
    expect(formatQty(1.25, false)).toBe('1.3');
    expect(formatQty(3.25, false)).toBe('3.3');
    expect(formatQty(2.04, false)).toBe('2');
  });

  it('keeps a second decimal for an amount that would round to 0', () => {
    expect(formatQty(0.04, false)).toBe('0.04');
    expect(formatQty(0, false)).toBe('0');
  });
});

describe('scaleQty', () => {
  it('returns the written text at 1', () => {
    expect(scaleQty('1/2 cup', 1)).toBe('1/2 cup');
    expect(scaleQty('a pinch', 1)).toBe('a pinch');
    expect(scaleQty('', 1)).toBe('');
  });

  it('scales the leading amount and keeps the unit text as written', () => {
    expect(scaleQty('7 oz', 2)).toBe('14 oz');
    expect(scaleQty('1 cup', 2)).toBe('2 cup');
    expect(scaleQty('6.5 oz', 2)).toBe('13 oz');
    expect(scaleQty('1.25 lb', 2)).toBe('2.5 lb');
    expect(scaleQty('1 can (14 oz)', 2)).toBe('2 can (14 oz)');
    expect(scaleQty('150 g', 0.5)).toBe('75 g');
    expect(scaleQty('1 egg', 0.5)).toBe('0.5 egg');
  });

  it('keeps fractions as fractions', () => {
    expect(scaleQty('1/2 cup', 2)).toBe('1 cup');
    expect(scaleQty('1/4 cup', 2)).toBe('½ cup');
    expect(scaleQty('¾ cup', 2)).toBe('1½ cup');
    expect(scaleQty('1 1/2 cups', 2)).toBe('3 cups');
    expect(scaleQty('1 1/2 cups', 0.5)).toBe('¾ cups');
    expect(scaleQty('⅓ cup', 2)).toBe('⅔ cup');
    expect(scaleQty('1½ cups', 3)).toBe('4½ cups');
  });

  it('shows what it cannot read unchanged, with the multiplier after it', () => {
    expect(scaleQty('a pinch', 2)).toBe('a pinch × 2');
    expect(scaleQty('to taste', 2)).toBe('to taste × 2');
    expect(scaleQty('', 2)).toBe('× 2');
    expect(scaleQty('2-3 cloves', 2)).toBe('2-3 cloves × 2');
    expect(scaleQty('a pinch', 0.5)).toBe('a pinch × ½');
    expect(scaleQty('a pinch', 1.5)).toBe('a pinch × 1½');
  });

  it('prints the multiplier', () => {
    expect(factorText(2)).toBe('× 2');
    expect(factorText(0.5)).toBe('× ½');
  });
});

describe('words', () => {
  it('heads the ingredients for one as written, and for two per person', () => {
    expect(ingredientsHeader(1, 3, 4)).toBe('Ingredients · makes 4 servings');
    expect(ingredientsHeader(1, 1, 1)).toBe('Ingredients · makes 1 serving');
    expect(ingredientsHeader(2, 1, 4)).toBe('Ingredients · for 2 people, 1 serving each');
    expect(ingredientsHeader(2, 1.5, 4)).toBe('Ingredients · for 2 people, 1.5 servings each');
  });

  it('says logging still counts only your servings', () => {
    expect(cookingForLine(2, 1)).toBe('Cooking for 2 · you log 1 serving');
    expect(cookingForLine(2, 2.5)).toBe('Cooking for 2 · you log 2.5 servings');
  });
});
