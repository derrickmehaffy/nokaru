/** A food as a meal item (docs/contracts/my-foods.md §3). Generic example foods only. */
import { foodItem, itemDraftOf } from '@/features/foods/use';

const bar = {
  documentId: 'food-doc-1',
  name: 'Granola bar',
  servingSize: '1 bar (40 g)',
  kcalPerServing: 190,
  proteinPerServing: 10,
  nutrients: { fatG: 7, sodiumMg: 150 },
  source: 'label' as const,
};

it('a label food: a label row, servings as the amount, nutrients scaled, the food referenced', () => {
  expect(foodItem(bar, 1.5)).toEqual({
    name: 'Granola bar',
    portion: '1.5 × 1 bar (40 g)',
    calories: 285,
    proteinG: 15,
    quantity: 1.5,
    unit: 'serving',
    fixed: 'label',
    food: 'food-doc-1',
    nutrients: { fatG: 10.5, sodiumMg: 225 },
    perServing: { kcal: 190, proteinG: 10, nutrients: { fatG: 7, sodiumMg: 150 } },
  });
});

it('a manual food: a hand row, no nutrients even if any were stored', () => {
  const item = foodItem({ ...bar, source: 'manual' }, 2);
  expect(item).toMatchObject({ fixed: 'hand', calories: 380, proteinG: 20, food: 'food-doc-1' });
  expect(item).not.toHaveProperty('nutrients');
  expect(item.perServing).toEqual({ kcal: 190, proteinG: 10 });
});

it('a food not on the server yet adds a row without a reference; no nutrients is no key', () => {
  const item = foodItem({ ...bar, documentId: null, nutrients: null }, 1);
  expect(item.food).toBeNull();
  expect(item).not.toHaveProperty('nutrients');
});

it('rounds as the server does: kcal whole, protein to 0.1', () => {
  expect(foodItem({ ...bar, kcalPerServing: 125, proteinPerServing: 3.3 }, 0.5)).toMatchObject({ calories: 63, proteinG: 1.7 });
});

it('as an editor row', () => {
  expect(itemDraftOf(foodItem(bar, 1))).toMatchObject({ calories: '190', proteinG: '10', fixed: 'label', food: 'food-doc-1', nutrients: { fatG: 7, sodiumMg: 150 } });
});
