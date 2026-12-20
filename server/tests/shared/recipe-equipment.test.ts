/**
 * Recipe equipment and keeping (docs/contracts/recipe-equipment.md, #959): the shared helpers by their
 * vectors (the app's tests read the same file), RecipeFilter's keys, the schemas (strict writes,
 * tolerant reads), and the seed library's tags.
 */
import fs from 'node:fs';
import path from 'node:path';

import { RECIPE_STEP_EDITS } from '../../src/bootstrap/seed-recipes';
import { EQUIPMENT } from '../../src/shared/kitchen';
import { equipmentFits, filterRecipes, freezesWell, keepsAtLeast, RecipeFilter } from '../../src/shared/recipe-filter';
import { Recipe, UserRecipe, UserRecipeInput } from '../../src/shared/schemas';

const V = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'recipes', 'equipment-vectors.json'), 'utf8'));

describe('the shared helpers (vectors)', () => {
  it.each(V.equipmentFits as Array<{ name: string; needs: string[] | null; have: string[]; fits: boolean }>)('equipmentFits: $name', ({ needs, have, fits }) => {
    expect(equipmentFits(needs, have)).toBe(fits);
  });
  it('keepsAtLeast and freezesWell', () => {
    for (const v of V.keepsAtLeast) expect([v, keepsAtLeast({ keepsDays: v.keepsDays }, v.days)]).toEqual([v, v.ok]);
    for (const v of V.freezesWell) expect([v, freezesWell({ freezes: v.freezes })]).toEqual([v, v.ok]);
  });
});

describe('RecipeFilter', () => {
  const recipes = [
    { title: 'A soup', equipment: ['stovetop'], keepsDays: 4, freezes: true },
    { title: 'B salad', equipment: [], keepsDays: 3, freezes: null },
    { title: 'C bake', equipment: ['oven', 'sheetPan'], keepsDays: null, freezes: null },
    { title: 'D unknown', equipment: null, keepsDays: null, freezes: null },
  ];
  const titles = (f: object) => filterRecipes(recipes, RecipeFilter.parse(f)).map((r) => r.title);
  it('equipment is the subset rule; an empty list is no filter', () => {
    expect(titles({ equipment: ['stovetop'] })).toEqual(['A soup', 'B salad']);
    expect(titles({ equipment: ['oven', 'sheetPan', 'stovetop'] })).toEqual(['A soup', 'B salad', 'C bake']);
    expect(titles({ equipment: [] })).toEqual(['A soup', 'B salad', 'C bake', 'D unknown']);
  });
  it('minKeepsDays and freezes need a known value', () => {
    expect(titles({ minKeepsDays: 3 })).toEqual(['A soup', 'B salad']);
    expect(titles({ minKeepsDays: 4 })).toEqual(['A soup']);
    expect(titles({ freezes: true })).toEqual(['A soup']);
  });
  it('refuses values off the list and out of range', () => {
    for (const bad of [{ equipment: ['sousVide'] }, { minKeepsDays: 8 }, { freezes: false }]) expect(RecipeFilter.safeParse(bad).success).toBe(false);
  });
});

describe('the schemas', () => {
  const base = { clientId: '8f14e45f-ceea-4e7a-9e0f-1c2b3d4e5f60', title: 'Test stew', ingredients: [{ qty: '1', name: 'beans' }], servings: 2, prepMinutes: 30 };
  it('writes take the list, each once, and 0–7 days; all three are optional', () => {
    expect(UserRecipeInput.safeParse(base).success).toBe(true);
    expect(UserRecipeInput.safeParse({ ...base, equipment: ['oven'], keepsDays: 4, freezes: true }).success).toBe(true);
    expect(UserRecipeInput.safeParse({ ...base, equipment: null, keepsDays: null, freezes: null }).success).toBe(true);
    for (const bad of [{ equipment: ['sousVide'] }, { equipment: ['oven', 'oven'] }, { keepsDays: 8 }, { keepsDays: -1 }, { keepsDays: 2.5 }]) {
      expect([bad, UserRecipeInput.safeParse({ ...base, ...bad }).success]).toEqual([bad, false]);
    }
  });
  it('reads are tolerant: an unknown value or a row cached before the fields still parses', () => {
    const lib = { documentId: 'abc123', title: 'T', summary: '', ingredients: [], steps: [], prepMinutes: 1, servings: 1, caloriesPerServing: 100, proteinPerServing: 5, tags: [] };
    expect(Recipe.safeParse(lib).success).toBe(true);
    expect(Recipe.parse({ ...lib, equipment: ['sousVide'] }).equipment).toEqual(['sousVide']);
    // A full synced row (QA 3 on #1050): the unknown value comes back as it was
    const synced = { ...base, documentId: 'abc123', updatedAt: '2026-12-20T10:00:00.000Z', deletedAt: null };
    expect(UserRecipe.parse({ ...synced, equipment: ['sousVide'] }).equipment).toEqual(['sousVide']);
    expect(UserRecipe.safeParse(synced).success).toBe(true);
  });
});

describe('the seed library (§3)', () => {
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'recipes.json'), 'utf8')) as Array<Record<string, unknown>>;
  const listed = fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'recipes.keeping.md'), 'utf8');
  it('every recipe has the three keys, valid values, and a line on the review list', () => {
    for (const r of seed) {
      expect(['equipment', 'keepsDays', 'freezes'].every((k) => k in r)).toBe(true);
      if (r.equipment !== null) expect((r.equipment as string[]).every((e) => (EQUIPMENT as readonly string[]).includes(e))).toBe(true);
      if (r.keepsDays !== null) expect(Number.isInteger(r.keepsDays) && (r.keepsDays as number) >= 0 && (r.keepsDays as number) <= 7).toBe(true);
      expect(r.freezes === null || typeof r.freezes === 'boolean').toBe(true);
      expect(listed).toContain(`| ${r.title} |`);
    }
  });

  it('no recipe keeps longer than its own steps say (Research on #959: err short)', () => {
    for (const r of seed) {
      const said = (r.steps as string[]).join(' ').match(/keeps (?:chilled )?(?:for )?(\d+) days/i);
      if (said && r.keepsDays !== null) expect([r.title, (r.keepsDays as number) <= Number(said[1])]).toEqual([r.title, true]);
    }
  });

  it('each step edit names a recipe in the file, whose steps now hold the new wording', () => {
    for (const e of RECIPE_STEP_EDITS) {
      const r = seed.find((x) => x.title === e.title);
      expect([e.title, (r?.steps as string[] | undefined)?.includes(e.to), (r?.steps as string[] | undefined)?.includes(e.from)]).toEqual([e.title, true, false]);
    }
  });
});
