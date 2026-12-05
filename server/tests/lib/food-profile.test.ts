/** The food profile's shared pieces (food-profile.md §2, §5): the PATCH schema, the word tables and the matcher. */
import recipes from '../../data/recipes.json';
import { DAIRY, DAIRY_WORDS, FoodProfilePatch, FoodProfileRead, PROTEINS, PROTEIN_WORDS, matchAvoidItem, matchLine, matchLines, type WordRow } from '../../src/shared/food-profile';

type LibraryRecipe = { title: string; ingredients: Array<{ qty: string; name: string }> };
const library = recipes as unknown as LibraryRecipe[];

describe('matching order: exclude, then minor, then include (QA 3 on #669)', () => {
  const t: WordRow = { include: ['egg'], exclude: ['egg replacer'], minor: ['egg noodles'] };

  it('a minor phrase is removed before include runs, although its words are include words', () => {
    expect(matchLine('dry egg noodles', t)).toBe('minor');
    expect(matchLine('beef broth, low sodium', PROTEIN_WORDS.beef)).toBe('minor');
  });

  it('an include word left after the minor phrase is removed is still a full match', () => {
    expect(matchLine('egg noodles tossed with a fried egg', t)).toBe('full');
    expect(matchLine('beef chuck and beef broth', PROTEIN_WORDS.beef)).toBe('full');
  });

  it('an exclude phrase is removed first, so neither minor nor include sees it', () => {
    expect(matchLine('egg replacer', t)).toBeNull();
    expect(matchLine('egg replacer and egg noodles', t)).toBe('minor');
  });

  it('read the other way (include before minor), "egg noodles" would be full: the order is what makes it minor', () => {
    const includeFirst = (line: string) => (t.include.some((w) => line.includes(w)) ? 'full' : null);
    expect(includeFirst('dry egg noodles')).toBe('full');
    expect(matchLine('dry egg noodles', t)).toBe('minor');
  });
});

describe('QA 3’s cases (food-profile.md §5)', () => {
  it('peanut butter matches no butter; butter and ghee do', () => {
    expect(matchLine('2 tbsp peanut butter', DAIRY_WORDS.butter)).toBeNull();
    expect(matchLine('1 tsp butter', DAIRY_WORDS.butter)).toBe('full');
    expect(matchLine('ghee', DAIRY_WORDS.butter)).toBe('full');
  });

  it('2% cottage cheese is cottageCheese, not cheese', () => {
    expect(matchLine('2% cottage cheese', DAIRY_WORDS.cottageCheese)).toBe('full');
    expect(matchLine('2% cottage cheese', DAIRY_WORDS.cheese)).toBeNull();
  });

  it('nonfat Greek yogurt is greekYogurt, not yogurt', () => {
    expect(matchLine('nonfat Greek yogurt', DAIRY_WORDS.greekYogurt)).toBe('full');
    expect(matchLine('nonfat Greek yogurt', DAIRY_WORDS.yogurt)).toBeNull();
  });

  it('tuna and salmon lines match fish; fish sauce is minor; shellfish is not fish', () => {
    expect(matchLine('light tuna in water', PROTEIN_WORDS.fish)).toBe('full');
    expect(matchLine('salmon fillets', PROTEIN_WORDS.fish)).toBe('full');
    expect(matchLine('fish sauce', PROTEIN_WORDS.fish)).toBe('minor');
    expect(matchLine('frozen shellfish mix', PROTEIN_WORDS.fish)).toBeNull();
  });

  it('whole words with an optional plural, ignoring case', () => {
    expect(matchLine('3 large EGGS', PROTEIN_WORDS.eggs)).toBe('full');
    expect(matchLine('eggplant', PROTEIN_WORDS.eggs)).toBeNull();
    expect(matchLine('hamburger buns', PROTEIN_WORDS.pork)).toBeNull();
    expect(matchLine('green beans', PROTEIN_WORDS.beans)).toBeNull();
    expect(matchLine('canned chickpeas', PROTEIN_WORDS.beans)).toBe('full');
  });

  it('the strongest match over a recipe’s lines', () => {
    expect(matchLines(['egg noodles', 'soy sauce'], PROTEIN_WORDS.eggs)).toBe('minor');
    expect(matchLines(['egg noodles', '2 eggs'], PROTEIN_WORDS.eggs)).toBe('full');
    expect(matchLines(['rice'], PROTEIN_WORDS.eggs)).toBeNull();
  });
});

describe('free-text avoid items (§5, §8a)', () => {
  it('an item naming a table row uses the row', () => {
    expect(matchAvoidItem('light tuna in water', 'Fish')).toBe('full');
    expect(matchAvoidItem('peanut butter', 'butter')).toBeNull();
    expect(matchAvoidItem('nonfat greek yogurt', 'Greek yogurt')).toBe('full');
  });

  it('a plural typed item catches the singular line, and the other way round (QA 3 on #673)', () => {
    expect(matchAvoidItem('1 large tomato, diced', 'Tomatoes')).toBe('full');
    expect(matchAvoidItem('2 tomatoes', 'tomato')).toBe('full');
    expect(matchAvoidItem('1 medium potato', 'Potatoes')).toBe('full');
    expect(matchAvoidItem('kalamata olive', 'Olives')).toBe('full');
    expect(matchAvoidItem('garlic powder', 'garlic')).toBe('full');
    expect(matchAvoidItem('tomatosauce', 'tomatoes')).toBeNull();
    // Table rows too: a singular line meets a plural phrase word
    expect(matchLine('1 green bean', PROTEIN_WORDS.beans)).toBeNull();
    expect(matchLine('1 cup black bean', PROTEIN_WORDS.beans)).toBe('full');
  });

  it('library check: a plural typed item catches as many recipes as its singular', () => {
    const lines = (library as LibraryRecipe[]).map((r) => r.ingredients.map((i) => i.name));
    const caught = (item: string) => lines.filter((ls) => ls.some((l) => matchAvoidItem(l, item) === 'full')).length;
    for (const [plural, singular] of [['Tomatoes', 'tomato'], ['Olives', 'olive'], ['Apples', 'apple'], ['Bananas', 'banana'], ['Potatoes', 'potato']]) {
      expect([plural, caught(plural)]).toEqual([plural, caught(singular)]);
      expect(caught(singular)).toBeGreaterThan(0);
    }
  });

  it('any other item matches as whole words with an optional plural, never as a pattern', () => {
    expect(matchAvoidItem('2 ribs celery, sliced', 'Celery')).toBe('full');
    expect(matchAvoidItem('fresh okra pods', 'okra')).toBe('full');
    expect(matchAvoidItem('celeriac', 'celery')).toBeNull();
    expect(matchAvoidItem('red bell peppers', 'bell pepper')).toBe('full');
    expect(matchAvoidItem('a.b.c', '.*')).toBeNull();
    expect(matchAvoidItem('anything at all', '(a+)+$')).toBeNull();
    expect(matchAvoidItem('1 cup rice', '   ')).toBeNull();
  });
});

describe('the library (server/data/recipes.json)', () => {
  const names = (r: LibraryRecipe) => r.ingredients.map((i) => i.name);
  const tables: WordRow[] = [...PROTEINS.map((p) => PROTEIN_WORDS[p]), ...DAIRY.map((d) => DAIRY_WORDS[d])];

  it('every recipe has a full match for some Protein or Dairy item', () => {
    const unmatched = library.filter((r) => !tables.some((t) => matchLines(names(r), t) === 'full')).map((r) => r.title);
    expect(unmatched).toEqual([]);
  });

  it('watch-list: no recipe uses a protein the tables don’t cover yet (tell Recipes when this fails)', () => {
    const WATCH = ['lamb', 'bison', 'venison', 'duck', 'goat', 'seitan', 'tempeh'];
    const hits = library.flatMap((r) => WATCH.filter((w) => names(r).some((n) => matchAvoidItem(n, w) === 'full')).map((w) => `${r.title}: ${w}`));
    expect(hits).toEqual([]);
  });
});

describe('the PATCH schema (§2, §4)', () => {
  const ok = (body: unknown) => FoodProfilePatch.safeParse(body).success;

  it('takes any subset of fields, null to clear, and finished only as true', () => {
    expect(ok({})).toBe(true);
    expect(ok({ finished: true })).toBe(true);
    expect(ok({ cuisines: ['korean'], spice: null, weeknightMinutes: 45 })).toBe(true);
    expect(ok({ finished: false })).toBe(false);
    expect(ok({ weeknightMinutes: 20 })).toBe(false);
  });

  it('refuses unknown keys and the server-set fields', () => {
    expect(ok({ answeredAt: '2026-12-10T09:00:00.000Z' })).toBe(false);
    expect(ok({ updatedAt: '2026-12-10T09:00:00.000Z' })).toBe(false);
    expect(ok({ allergies: ['x'] })).toBe(false);
  });

  it('refuses duplicates, over-long lists and values outside the closed sets', () => {
    expect(ok({ cuisines: ['thai', 'thai'] })).toBe(false);
    expect(ok({ proteins: [{ item: 'tofu', rating: 'love' }, { item: 'tofu', rating: 'like' }] })).toBe(false);
    expect(ok({ proteins: [{ item: 'lamb', rating: 'love' }] })).toBe(false);
    expect(ok({ avoid: [{ item: 'Okra', scope: 'any' }, { item: ' okra ', scope: 'plain' }] })).toBe(false);
    expect(ok({ avoid: Array.from({ length: 21 }, (_, i) => ({ item: `item ${i}`, scope: 'any' })) })).toBe(false);
  });

  it('plain text: trimmed, capped after trimming, no control characters, bidi overrides or line breaks', () => {
    const parsed = FoodProfilePatch.parse({ notes: '  Packed lunches.  ', avoid: [{ item: ` ${'x'.repeat(40)} `, scope: 'any' }] });
    expect(parsed.notes).toBe('Packed lunches.');
    expect(ok({ notes: 'x'.repeat(301) })).toBe(false);
    expect(ok({ notes: 'line one\nline two' })).toBe(false);
    expect(ok({ notes: 'evil‮text' })).toBe(false);
    expect(ok({ avoid: [{ item: 'a\u0000b', scope: 'any' }] })).toBe(false);
    expect(ok({ avoid: [{ item: '   ', scope: 'any' }] })).toBe(false);
  });
});

describe('the app’s lenient read (§2: a newer value is kept, never an error)', () => {
  it('keeps closed-set values it doesn’t know, and drops unknown top-level keys', () => {
    const read = FoodProfileRead.parse({
      cuisines: ['korean', 'ethiopian'],
      proteins: [{ item: 'lamb', rating: 'love' }],
      dairy: null,
      avoid: [{ item: 'Okra', scope: 'sometimes' }],
      textures: [],
      spice: 'extraHot',
      weeknightMinutes: 90,
      equipment: ['sousVide'],
      batchStyle: null,
      lunchRepeat: 'same',
      notes: null,
      answeredAt: null,
      updatedAt: '2026-12-10T09:00:00.000Z',
      futureField: true,
    });
    expect(read).toMatchObject({ cuisines: ['korean', 'ethiopian'], proteins: [{ item: 'lamb', rating: 'love' }], spice: 'extraHot', equipment: ['sousVide'] });
    expect(read).not.toHaveProperty('futureField');
    expect(FoodProfilePatch.safeParse({ cuisines: ['ethiopian'] }).success).toBe(false);
  });
});
