/**
 * Ranking by the food profile (food-profile.md §5) on the shared matchers. The word tables and the
 * library checks are Server's (server/tests/lib/food-profile.test.ts); these are the app's rules.
 */
import type { Recipe } from '@nokaru/shared';

import { NO_FILTERS, browse, sortRecipes, type BrowseContext } from '@/features/recipes/browse/model';

import { rankerOf, suitPoints } from '../ranking';
import { EMPTY_PROFILE, type FoodProfile } from '../schema';

const recipe = (documentId: string, lines: string[], over: Partial<Recipe> = {}): Recipe => ({
  documentId,
  title: documentId,
  summary: '',
  ingredients: lines.map((name) => ({ qty: '1', name })),
  steps: ['Cook.'],
  prepMinutes: 20,
  servings: 2,
  caloriesPerServing: 400,
  proteinPerServing: 20,
  tags: [],
  ...over,
});
const profile = (over: Partial<FoodProfile>): FoodProfile => ({ ...EMPTY_PROFILE, ...over });
const suitOf = (p: Partial<FoodProfile>, lines: string[], over?: Partial<Recipe>) => rankerOf(profile(p))!(recipe('r', lines, over));

describe('left out and lower (§5)', () => {
  it('a protein rated avoid: a full match leaves the recipe out, a minor one only lowers it', () => {
    const p = { proteins: [{ item: 'beef', rating: 'avoid' }] };
    expect(suitOf(p, ['500 g sirloin steak'])).toMatchObject({ out: true });
    expect(suitOf(p, ['2 cups low-sodium beef broth', 'Rice'])).toMatchObject({ out: false, lower: true });
    expect(suitOf(p, ['Cauliflower steak'])).toMatchObject({ out: false, lower: false });
  });

  it('dairy rated avoid uses its table: peanut butter is not butter', () => {
    const p = { dairy: [{ item: 'butter', rating: 'avoid' }] };
    expect(suitOf(p, ['2 tbsp peanut butter'])).toMatchObject({ out: false, lower: false });
    expect(suitOf(p, ['1 tbsp ghee'])).toMatchObject({ out: true });
  });

  it('hiddenOnly lowers on any match and never leaves out', () => {
    expect(suitOf({ proteins: [{ item: 'eggs', rating: 'hiddenOnly' }] }, ['2 eggs'])).toMatchObject({ out: false, lower: true });
  });

  it('an avoided item: "any" leaves out, "visible" and "plain" only lower', () => {
    expect(suitOf({ avoid: [{ item: 'Okra', scope: 'any' }] }, ['1 cup sliced okra'])).toMatchObject({ out: true });
    expect(suitOf({ avoid: [{ item: 'okra', scope: 'visible' }] }, ['Okra'])).toMatchObject({ out: false, lower: true });
    expect(suitOf({ avoid: [{ item: 'okra', scope: 'plain' }] }, ['Okra'])).toMatchObject({ out: false, lower: true });
  });

  it('a typed item naming a table row uses the row: "fish" catches trout, a minor match only lowers', () => {
    const p = { avoid: [{ item: 'Fish', scope: 'any' }] };
    expect(suitOf(p, ['2 trout fillets'])).toMatchObject({ out: true });
    expect(suitOf(p, ['1 tbsp fish sauce'])).toMatchObject({ out: false, lower: true });
  });

  it('a full match on any line wins over a minor match on an earlier one', () => {
    const p = { avoid: [{ item: 'Fish', scope: 'any' }] };
    expect(suitOf(p, ['1 tbsp fish sauce', '2 trout fillets'])).toMatchObject({ out: true });
  });

  it('plurals either way, whole words only', () => {
    expect(suitOf({ avoid: [{ item: 'Tomatoes', scope: 'any' }] }, ['1 tomato'])).toMatchObject({ out: true });
    expect(suitOf({ avoid: [{ item: 'pea', scope: 'any' }] }, ['Peanuts'])).toMatchObject({ out: false });
  });

  it('values this app does not know are ignored (§2)', () => {
    const p = profile({
      proteins: [
        { item: 'seitan', rating: 'avoid' },
        { item: 'beef', rating: 'sometimes' },
      ],
      avoid: [{ item: 'beef', scope: 'onTuesdays' }],
    });
    expect(rankerOf(p)).toBeNull();
    // A key on Object.prototype is not a table item
    expect(rankerOf(profile({ proteins: [{ item: 'constructor', rating: 'avoid' }] }))).toBeNull();
  });

  it('a profile with nothing that ranks has no ranker', () => {
    expect(rankerOf(null)).toBeNull();
    expect(rankerOf(profile({ cuisines: ['thai'], spice: 'hot', textures: ['crunchy'], notes: 'Packed lunches' }))).toBeNull();
  });
});

describe('higher (§5)', () => {
  it('a protein rated love or like, fully matched; not dairy, not a minor match', () => {
    expect(suitOf({ proteins: [{ item: 'chicken', rating: 'love' }] }, ['Chicken thighs'])).toMatchObject({ liked: true });
    expect(suitOf({ proteins: [{ item: 'chicken', rating: 'like' }] }, ['Chicken stock'])).toMatchObject({ liked: false });
    expect(rankerOf(profile({ proteins: [{ item: 'chicken', rating: 'limited' }] }))).toBeNull();
    // Dairy has no "higher" in §5: a loved cheese alone ranks nothing
    expect(rankerOf(profile({ dairy: [{ item: 'cheese', rating: 'love' }] }))).toBeNull();
  });

  it('prep minutes within the weeknight answer; 0 (unknown) never counts', () => {
    expect(suitOf({ weeknightMinutes: 30 }, ['Rice'], { prepMinutes: 30 })).toMatchObject({ quick: true });
    expect(suitOf({ weeknightMinutes: 30 }, ['Rice'], { prepMinutes: 31 })).toMatchObject({ quick: false });
    expect(suitOf({ weeknightMinutes: 30 }, ['Rice'], { prepMinutes: 0 })).toMatchObject({ quick: false });
  });

  it('lower always sorts after the rest, whatever it likes', () => {
    const lowerLiked = { out: false, lower: true, liked: true, quick: true };
    const plain = { out: false, lower: false, liked: false, quick: false };
    expect(suitPoints(lowerLiked)).toBeLessThan(suitPoints(plain));
  });
});

describe('the "Suits you" sort', () => {
  const p = profile({ proteins: [{ item: 'chicken', rating: 'love' }, { item: 'turkey', rating: 'avoid' }], avoid: [{ item: 'okra', scope: 'visible' }], weeknightMinutes: 30 });
  const LIKED = recipe('liked', ['Chicken thighs'], { prepMinutes: 40, proteinPerServing: 10 });
  const QUICK = recipe('quick', ['Rice'], { prepMinutes: 15, proteinPerServing: 10 });
  const BOTH = recipe('both', ['Chicken breast'], { prepMinutes: 20, proteinPerServing: 10 });
  const PLAIN_DENSE = recipe('dense', ['Tofu'], { prepMinutes: 45, proteinPerServing: 40 });
  const PLAIN_LIGHT = recipe('light', ['Tofu'], { prepMinutes: 45, proteinPerServing: 15 });
  const LOWER = recipe('lower', ['Chicken thighs', 'Okra'], { prepMinutes: 15, proteinPerServing: 50 });
  const OUT = recipe('out', ['Turkey breast'], { proteinPerServing: 60 });
  const all = [OUT, LOWER, PLAIN_LIGHT, PLAIN_DENSE, QUICK, LIKED, BOTH];
  const ctx = (suit: BrowseContext['suit']): BrowseContext => ({ left: null, favourites: new Set(), made: new Map(), isMine: () => false, suit });

  it('leaves out, puts higher first and lower last; within each, protein per 100 kcal', () => {
    const ids = browse(all, NO_FILTERS, '', 'suits', ctx(rankerOf(p))).map((r) => r.documentId);
    expect(ids).toEqual(['both', 'liked', 'quick', 'dense', 'light', 'lower']);
  });

  it('a liked protein outranks a weeknight time, even against more protein per 100 kcal', () => {
    const liked = recipe('liked', ['Chicken thighs'], { prepMinutes: 40, proteinPerServing: 10 });
    const quick = recipe('quick', ['Rice'], { prepMinutes: 15, proteinPerServing: 30 });
    expect(browse([quick, liked], NO_FILTERS, '', 'suits', ctx(rankerOf(p))).map((r) => r.documentId)).toEqual(['liked', 'quick']);
  });

  it('other sorts and no profile leave nothing out', () => {
    expect(browse(all, NO_FILTERS, '', 'az', ctx(null))).toHaveLength(7);
    expect(sortRecipes(all, 'suits', ctx(null)).map((r) => r.documentId)).toEqual(sortRecipes(all, 'protein', ctx(null)).map((r) => r.documentId));
  });
});
