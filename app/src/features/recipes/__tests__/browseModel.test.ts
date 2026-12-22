/**
 * The Recipes browse model (option B, part A): the matcher, search, the sorts, the applied-filter
 * list, "Remove X" in the empty state, and how many times each recipe was made.
 */
import type { Recipe } from '@nokaru/shared';

import { createMemoryDb } from '@/data/db.memory';
import { deleteMeal } from '@/features/today/logic';
import {
  activeFilters,
  browse,
  defaultSort,
  freesMost,
  matches,
  NO_FILTERS,
  normalize,
  recipeQueryOf,
  sheetCount,
  sortRecipes,
  type BrowseContext,
  type BrowseFilters,
} from '../browse/model';
import { madeCounts } from '../browse/made';
import { madeThis } from '../logic';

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

const ctx = (over: Partial<BrowseContext> = {}): BrowseContext => ({
  left: null,
  favourites: new Set(),
  made: new Map(),
  isMine: () => false,
  ...over,
});

const f = (over: Partial<BrowseFilters>): BrowseFilters => ({ ...NO_FILTERS, ...over });

const ids = (rs: readonly Recipe[]) => rs.map((x) => x.documentId);

describe('search', () => {
  const rice = r({ documentId: 'a', title: 'Chicken and rice', ingredients: [{ qty: '', name: 'Jasmine rice' }] });
  const creme = r({ documentId: 'b', title: 'Crème brûlée oats', ingredients: [{ qty: '', name: 'Rolled oats' }] });
  const bowl = r({ documentId: 'c', title: 'Power bowl', ingredients: [{ qty: '', name: 'Chicken breast' }, { qty: '', name: 'Brown RICE' }] });

  it('ignores case and accents', () => {
    expect(normalize('Crème BRÛLÉE')).toBe('creme brulee');
    expect(matches(creme, f({}), 'creme', ctx())).toBe(true);
    expect(matches(creme, f({}), 'BRULEE', ctx())).toBe(true);
  });

  it('matches titles and ingredient names, and needs every word', () => {
    expect(ids(browse([rice, creme, bowl], f({}), 'chicken rice', 'az', ctx()))).toEqual(['a', 'c']);
    expect(ids(browse([rice, creme, bowl], f({}), 'oats', 'az', ctx()))).toEqual(['b']);
    expect(ids(browse([rice, creme, bowl], f({}), '  ', 'az', ctx()))).toEqual(['a', 'b', 'c']);
    expect(ids(browse([rice, creme, bowl], f({}), 'chicken tuna', 'az', ctx()))).toEqual([]);
  });
});

describe('the matcher', () => {
  const dinner = r({ documentId: 'd', title: 'D', tags: ['dinner'] });
  const lunch = r({ documentId: 'l', title: 'L', tags: ['lunch', 'meal-prep'] });
  const snack = r({ documentId: 's', title: 'S', tags: ['snack', 'protein-powder'] });

  it('matches any of the choices within a group', () => {
    expect(ids(browse([dinner, lunch, snack], f({ meals: ['dinner', 'lunch'] }), '', 'az', ctx()))).toEqual(['d', 'l']);
    expect(ids(browse([dinner, lunch, snack], f({ goodFor: ['meal-prep', 'protein-powder'] }), '', 'az', ctx()))).toEqual(['l', 's']);
  });

  it('needs every group to match', () => {
    expect(ids(browse([dinner, lunch, snack], f({ meals: ['dinner', 'lunch'], goodFor: ['meal-prep'] }), '', 'az', ctx()))).toEqual(['l']);
  });

  it('time comes from prep minutes only; the quick tag is ignored', () => {
    const quickTagSlow = r({ documentId: 'q', prepMinutes: 50, tags: ['quick'] });
    const fast = r({ documentId: 'f', prepMinutes: 15 });
    const thirty = r({ documentId: 't', prepMinutes: 30 });
    // A recipe of yours with no minutes is saved as 0: it matches only "Any".
    const unknown = r({ documentId: 'u', prepMinutes: 0 });
    const all = [quickTagSlow, fast, thirty, unknown];
    expect(ids(browse(all, f({ time: 15 }), '', 'az', ctx())).sort()).toEqual(['f']);
    expect(ids(browse(all, f({ time: 30 }), '', 'az', ctx())).sort()).toEqual(['f', 't']);
    expect(ids(browse(all, f({ time: null }), '', 'az', ctx())).sort()).toEqual(['f', 'q', 't', 'u']);
  });

  it('calorie bands are any of, with the edges in the lower band', () => {
    const k = (id: string, kcal: number) => r({ documentId: id, title: id, caloriesPerServing: kcal });
    const all = [k('300', 300), k('301', 301), k('500', 500), k('700', 700), k('701', 701)];
    expect(ids(browse(all, f({ kcal: ['le300'] }), '', 'az', ctx()))).toEqual(['300']);
    expect(ids(browse(all, f({ kcal: ['300to500', '700plus'] }), '', 'az', ctx()))).toEqual(['301', '500', '701']);
    expect(ids(browse(all, f({ kcal: ['500to700'] }), '', 'az', ctx()))).toEqual(['700']);
  });

  it('protein per serving is at least the chosen grams', () => {
    const p = (id: string, g: number) => r({ documentId: id, title: id, proteinPerServing: g });
    expect(ids(browse([p('19', 19.9), p('20', 20), p('41', 41)], f({ protein: 20 }), '', 'az', ctx()))).toEqual(['20', '41']);
  });

  it('High protein is at least 8 g per 100 kcal, the boundary included', () => {
    const on = f({ highProtein: true });
    expect(matches(r({ caloriesPerServing: 300, proteinPerServing: 24 }), on, '', ctx())).toBe(true);
    expect(matches(r({ caloriesPerServing: 300, proteinPerServing: 23.9 }), on, '', ctx())).toBe(false);
    expect(matches(r({ caloriesPerServing: 610, proteinPerServing: 56 }), on, '', ctx())).toBe(true);
  });

  it('includes needs every word in some ingredient; leave out drops any', () => {
    const tuna = r({ documentId: 't', title: 'T', ingredients: [{ qty: '', name: 'Tuna' }, { qty: '', name: 'Mayo' }] });
    const egg = r({ documentId: 'e', title: 'E', ingredients: [{ qty: '', name: 'Eggs' }, { qty: '', name: 'Mayonnaise' }] });
    // The title is not an ingredient: "T" never matches "t" as an ingredient word.
    expect(ids(browse([tuna, egg], f({ includes: ['mayo'] }), '', 'az', ctx()))).toEqual(['e', 't']);
    expect(ids(browse([tuna, egg], f({ includes: ['mayo', 'egg'] }), '', 'az', ctx()))).toEqual(['e']);
    expect(ids(browse([tuna, egg], f({ leaveOut: ['TUNA'] }), '', 'az', ctx()))).toEqual(['e']);
    expect(ids(browse([tuna, egg], f({ leaveOut: ['tuna', 'eggs'] }), '', 'az', ctx()))).toEqual([]);
  });

  it('Fits today needs targets', () => {
    const big = r({ documentId: 'b', caloriesPerServing: 900 });
    const small = r({ documentId: 's', caloriesPerServing: 300 });
    expect(ids(browse([big, small], f({ fitsToday: true }), '', 'az', ctx({ left: { calories: 500, proteinG: 40 } })))).toEqual(['s']);
    // Without targets the chip isn't shown, and a stale "on" hides nothing.
    expect(ids(browse([big, small], f({ fitsToday: true }), '', 'az', ctx())).sort()).toEqual(['b', 's']);
  });

  it('a recipe of yours without numbers yet is left out of number filters and sorted last', () => {
    const waiting = r({ documentId: 'w', title: 'Aaa', caloriesPerServing: 0, proteinPerServing: 0, prepMinutes: 5 });
    const normal = r({ documentId: 'n', title: 'Zzz', caloriesPerServing: 400, proteinPerServing: 10, prepMinutes: 20 });
    const left = { calories: 900, proteinG: 50 };
    expect(ids(browse([waiting, normal], f({ kcal: ['le300', '300to500'] }), '', 'az', ctx()))).toEqual(['n']);
    expect(ids(browse([waiting, normal], f({ fitsToday: true }), '', 'az', ctx({ left })))).toEqual(['n']);
    expect(ids(browse([waiting, normal], f({ time: 15 }), '', 'az', ctx()))).toEqual(['w']);
    expect(ids(sortRecipes([waiting, normal], 'protein', ctx()))).toEqual(['n', 'w']);
    expect(ids(sortRecipes([waiting, normal], 'bestFit', ctx({ left })))).toEqual(['n', 'w']);
  });

  it('mine is any of favourites, made before and my recipes', () => {
    const fav = r({ documentId: 'f', title: 'F' });
    const made = r({ documentId: 'm', title: 'M' });
    const own = r({ documentId: 'o', title: 'O' });
    const other = r({ documentId: 'x', title: 'X' });
    const c = ctx({ favourites: new Set(['f']), made: new Map([['m', { count: 2, last: '2026-12-01' }]]), isMine: (x) => x.documentId === 'o' });
    const all = [fav, made, own, other];
    expect(ids(browse(all, f({ mine: ['favourites'] }), '', 'az', c))).toEqual(['f']);
    expect(ids(browse(all, f({ mine: ['favourites', 'madeBefore'] }), '', 'az', c))).toEqual(['f', 'm']);
    expect(ids(browse(all, f({ mine: ['mine'] }), '', 'az', c))).toEqual(['o']);
  });
});

describe('equipment and keeping (recipe-equipment.md §2, #959)', () => {
  const NO_COOK = r({ documentId: 'nocook', equipment: [] });
  const OVEN = r({ documentId: 'oven', equipment: ['oven'], keepsDays: 4, freezes: true });
  const OVEN_STOVE = r({ documentId: 'both', equipment: ['oven', 'stovetop'], keepsDays: 7, freezes: false });
  const UNKNOWN = r({ documentId: 'unknown', equipment: null, keepsDays: null, freezes: null });
  const OLD_CACHE = r({ documentId: 'old' }); // a library row cached before the fields
  const NEWER = r({ documentId: 'newer', equipment: ['sousVide'] as never });
  const ALL = [NO_COOK, OVEN, OVEN_STOVE, UNKNOWN, OLD_CACHE, NEWER];
  const pick = (x: Partial<BrowseFilters>) => ids(ALL.filter((y) => matches(y, f(x), '', ctx())));

  it('off by default, and an empty "Equipment I have" is off: every recipe shows', () => {
    expect(pick({})).toEqual(ids(ALL));
    expect(pick({ equipment: [] })).toEqual(ids(ALL));
  });

  it('only recipes whose needs are all owned; no-cook always fits; not known and an unknown need never do', () => {
    expect(pick({ equipment: ['oven'] })).toEqual(['nocook', 'oven']);
    expect(pick({ equipment: ['oven', 'stovetop'] })).toEqual(['nocook', 'oven', 'both']);
  });

  it('keeps N+ days and freezes well count only what is known: null is never a match, never a "no"', () => {
    expect(pick({ keeps: 3 })).toEqual(['oven', 'both']);
    expect(pick({ keeps: 5 })).toEqual(['both']);
    expect(pick({ keeps: 7 })).toEqual(['both']);
    expect(pick({ freezes: true })).toEqual(['oven']);
  });

  it('each shows as an applied filter that removes on its own, and counts on the Filters button', () => {
    const on = f({ equipment: ['airFryer'], keeps: 7, freezes: true });
    const list = activeFilters(on, '');
    expect(list.map((a) => a.label)).toEqual(['Have: Air fryer', 'Keeps a week or more', 'Freezes well']);
    expect(sheetCount(on)).toBe(3);
    expect(list[0]!.remove(on).equipment).toEqual([]);
    expect(list[1]!.remove(on).keeps).toBeNull();
    expect(list[2]!.remove(on).freezes).toBe(false);
  });
});

describe('sorts', () => {
  const a = r({ documentId: 'a', title: 'Apple oats', caloriesPerServing: 400, proteinPerServing: 20, prepMinutes: 5 });
  const b = r({ documentId: 'b', title: 'Beef bowl', caloriesPerServing: 600, proteinPerServing: 50, prepMinutes: 30 });
  const c = r({ documentId: 'c', title: 'Chicken wrap', caloriesPerServing: 500, proteinPerServing: 45, prepMinutes: 30 });
  const d = r({ documentId: 'd', title: 'Duck', caloriesPerServing: 900, proteinPerServing: 60, prepMinutes: 0 });
  const all = [d, c, b, a];

  it('A–Z by title', () => {
    expect(ids(sortRecipes(all, 'az', ctx()))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('most protein per 100 kcal, ties A–Z', () => {
    const tie = r({ documentId: 'e', title: 'Aardvark', caloriesPerServing: 1000, proteinPerServing: 90 }); // 9.0, like c
    expect(ids(sortRecipes([...all, tie], 'protein', ctx()))).toEqual(['e', 'c', 'b', 'd', 'a']);
  });

  it('quickest: minutes, then protein, with unknown minutes last', () => {
    expect(ids(sortRecipes(all, 'quickest', ctx()))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('best fit: what fits first by most protein, then the least over', () => {
    const left = { calories: 550, proteinG: 80 };
    expect(ids(sortRecipes(all, 'bestFit', ctx({ left })))).toEqual(['c', 'a', 'b', 'd']);
    // Without targets it falls back to protein per 100 kcal.
    expect(ids(sortRecipes(all, 'bestFit', ctx()))).toEqual(ids(sortRecipes(all, 'protein', ctx())));
  });

  it('made most: the count, then the latest, then A–Z', () => {
    const made = new Map([
      ['d', { count: 3, last: '2026-11-01' }],
      ['b', { count: 1, last: '2026-12-02' }],
      ['c', { count: 1, last: '2026-12-03' }],
    ]);
    expect(ids(sortRecipes(all, 'madeMost', ctx({ made })))).toEqual(['d', 'c', 'b', 'a']);
  });

  it('the default is best fit with targets, else protein per 100 kcal', () => {
    expect(defaultSort(true)).toBe('bestFit');
    expect(defaultSort(false)).toBe('protein');
  });
});

describe('applied filters and the empty state', () => {
  it('lists what is on, marks what a quick chip already shows, and counts the sheet', () => {
    const on = f({ highProtein: true, meals: ['dinner'], time: 15, leaveOut: ['tuna'], kcal: ['le300'] });
    const list = activeFilters(on, '');
    expect(list.map((x) => x.label)).toEqual(['High protein', 'Dinner', '15 min or less', 'Up to 300 kcal', 'Leave out: tuna']);
    expect(list.filter((x) => !x.quick).map((x) => x.label)).toEqual(['15 min or less', 'Up to 300 kcal', 'Leave out: tuna']);
    expect(sheetCount(on)).toBe(5);
    // 30 or less has its own chip
    expect(activeFilters(f({ time: 30 }), '')[0]).toMatchObject({ label: '30 min or less', quick: true });
    // Search shows in the empty-state sentence, but isn't a sheet filter
    expect(activeFilters(f({}), ' rice ').map((x) => x.label)).toEqual(['“rice”']);
    expect(sheetCount(f({ fitsToday: true }))).toBe(0);
  });

  it('each item removes only itself', () => {
    const on = f({ meals: ['dinner', 'lunch'], includes: ['rice', 'egg'] });
    const lunch = activeFilters(on, '').find((x) => x.label === 'Lunch')!;
    expect(lunch.remove(on).meals).toEqual(['dinner']);
    const egg = activeFilters(on, '').find((x) => x.label === 'Includes: egg')!;
    expect(egg.remove(on).includes).toEqual(['rice']);
  });

  it('"Remove X" picks the filter that frees the most recipes', () => {
    const recipes = [
      r({ documentId: '1', title: '1', tags: ['snack'], prepMinutes: 40, caloriesPerServing: 200, proteinPerServing: 20 }),
      r({ documentId: '2', title: '2', tags: ['snack'], prepMinutes: 50, caloriesPerServing: 200, proteinPerServing: 20 }),
      r({ documentId: '3', title: '3', tags: ['dinner'], prepMinutes: 10, caloriesPerServing: 200, proteinPerServing: 20 }),
    ];
    const on = f({ highProtein: true, meals: ['snack'], time: 15 });
    expect(browse(recipes, on, '', 'az', ctx())).toEqual([]);
    expect(freesMost(recipes, on, '', ctx())?.label).toBe('15 min or less');
    expect(freesMost(recipes, f({}), '', ctx())).toBeNull();
  });
});

describe('the query shape', () => {
  it('maps the fixed public fields to a RecipeQuery (not sent today)', () => {
    expect(recipeQueryOf(f({ time: 30, protein: 20, kcal: ['le300', '700plus'] }), 'quickest')).toEqual({
      filters: {
        prepMinutes: { $gt: 0, $lte: 30 },
        proteinPerServing: { $gte: 20 },
        $or: [{ caloriesPerServing: { $lte: 300 } }, { caloriesPerServing: { $gt: 700 } }],
      },
      sort: ['prepMinutes:asc', 'title:asc'],
    });
    expect(recipeQueryOf(NO_FILTERS, 'az')).toEqual({ filters: {}, sort: ['title:asc'] });
  });
});

describe('made before', () => {
  it('counts each recipe’s logged meals and leaves out deleted ones', async () => {
    const db = createMemoryDb();
    const at = Date.parse('2026-12-03T18:00:00Z');
    const p = { slot: 'dinner' as const, tz: 'UTC', at };
    const steak = r({ documentId: 'steak', title: 'Steak' });
    const oats = r({ documentId: 'oats', title: 'Oats' });
    await madeThis(db, steak, 1, p);
    await madeThis(db, steak, 1, { ...p, at: at + 86_400_000 });
    const gone = await madeThis(db, oats, 1, p);
    await deleteMeal(db, gone);
    const made = madeCounts(db);
    expect(made.get('steak')).toEqual({ count: 2, last: '2026-12-04' });
    expect(made.has('oats')).toBe(false);
  });
});
