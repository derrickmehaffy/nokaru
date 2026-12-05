/** My foods form (docs/contracts/my-foods.md §1–2): what a draft becomes. Generic example foods only. */
import { blankFood, draftFromFood, draftFromRead, foodNumbers, nutrientInput, nutrientsText, parseFood, type FoodDraft } from '@/features/foods/draft';

const bar = (patch: Partial<FoodDraft> = {}): FoodDraft => ({
  ...blankFood('label'),
  name: 'Granola bar',
  brand: 'Example Co',
  servingSize: '1 bar (40 g)',
  kcal: '190',
  protein: '10',
  ...patch,
});

describe('parseFood', () => {
  it('a label food with some nutrients: only the known ones, rounded as stored', () => {
    const d = bar();
    d.nutrients = { fatG: '7.04', carbsG: '27', sugarG: '', fibreG: '3.25', sodiumMg: '150.6' };
    expect(parseFood(d)).toEqual({
      ok: true,
      food: {
        name: 'Granola bar',
        brand: 'Example Co',
        servingSize: '1 bar (40 g)',
        kcalPerServing: 190,
        proteinPerServing: 10,
        nutrients: { fatG: 7, carbsG: 27, fibreG: 3.3, sodiumMg: 151 },
        source: 'label',
      },
    });
  });

  it('no nutrients typed is none (null), never an empty object or zeros', () => {
    const r = parseFood(bar());
    expect(r.ok && r.food.nutrients).toBeNull();
  });

  it('a manual food never carries nutrients, even if some were typed before switching', () => {
    const d = bar({ source: 'manual', brand: '  ' });
    d.nutrients.fatG = '9';
    const r = parseFood(d);
    expect(r).toMatchObject({ ok: true, food: { source: 'manual', nutrients: null, brand: null } });
  });

  it.each([
    [{ name: '  ' }, 'name', 'Add a name.'],
    [{ servingSize: '' }, 'servingSize', /Add the serving/],
    [{ kcal: '' }, 'kcal', 'Add the calories per serving.'],
    [{ kcal: '6000' }, 'kcal', /5,000 kcal/],
    [{ protein: '' }, 'protein', /Add the protein/],
    [{ protein: '501' }, 'protein', /500 g protein/],
    [{ name: 'x'.repeat(201) }, 'name', /200 characters/],
  ])('%j → %s', (patch, field, message) => {
    const r = parseFood(bar(patch as Partial<FoodDraft>));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.field).toBe(field);
    expect(!r.ok && r.message).toMatch(message);
  });

  it('a nutrient over its per-serving bound is refused with its own message', () => {
    const d = bar();
    d.nutrients.fibreG = '250';
    expect(parseFood(d)).toEqual({ ok: false, field: 'fibreG', message: 'Fibre: up to 200 g a serving.' });
    d.nutrients.fibreG = '';
    d.nutrients.sodiumMg = '60000';
    expect(parseFood(d)).toMatchObject({ ok: false, field: 'sodiumMg', message: 'Sodium: up to 50,000 mg a serving.' });
  });
});

it('a stored food comes back into the form as it was', () => {
  const d = draftFromFood({
    name: 'Granola bar',
    brand: null,
    servingSize: '1 bar (40 g)',
    kcalPerServing: 190,
    proteinPerServing: 10,
    source: 'label',
    nutrients: { fatG: 7, sodiumMg: 150 },
  });
  expect(d).toMatchObject({ brand: '', kcal: '190', protein: '10', nutrients: { fatG: '7', carbsG: '', sodiumMg: '150' } });
  expect(parseFood(d)).toMatchObject({ ok: true, food: { nutrients: { fatG: 7, sodiumMg: 150 } } });
});

it('nutrient fields: grams to 0.1, sodium in whole mg', () => {
  expect(nutrientInput('fatG', '7,25g')).toBe('7.2');
  expect(nutrientInput('sodiumMg', '150.6 mg')).toBe('150');
  expect(nutrientInput('sodiumMg', '1,500')).toBe('1500');
});

it('the list lines', () => {
  expect(foodNumbers({ kcalPerServing: 1190, proteinPerServing: 10.04, servingSize: '1 bar (40 g)' })).toBe('1,190 kcal · 10 g protein per 1 bar (40 g)');
  expect(nutrientsText({ sodiumMg: 1500, fatG: 7 })).toBe('Fat 7 g · Sodium 1,500 mg');
  expect(nutrientsText(null)).toBe('');
});

it('a label read fills the serving, numbers and the nutrients it printed; keeps the name and others typed', () => {
  const d = bar({ source: 'manual', servingSize: '', kcal: '', protein: '' });
  d.nutrients.fibreG = '3';
  const out = draftFromRead(d, { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 9.96, nutrients: { fatG: 7, sodiumMg: 150 } });
  expect(out).toMatchObject({
    name: 'Granola bar',
    source: 'label',
    servingSize: '1 bar (40 g)',
    kcal: '190',
    protein: '10',
    nutrients: { fatG: '7', carbsG: '', fibreG: '3', sodiumMg: '150' },
  });
});
