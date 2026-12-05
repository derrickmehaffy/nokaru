/**
 * My recipes, the data side (docs/contracts/user-recipes.md): the form's rules, the outbox writes,
 * the cap, and how a recipe of yours looks to the library code (numbers or not, synced or not).
 */
import type { Profile } from '@nokaru/shared';

import { createMemoryDb } from '@/data/db.memory';
import { outbox } from '@/data/schema';
import { validateInput } from '@/data/inputValidators';
import { clearProfile, setProfile, useProfile } from '@/state/profile';
import { clearProfilePatch } from '@/state/profilePatch';
import { MAX_USER_RECIPES } from '@nokaru/shared';
import { createMyRecipe, deleteMyRecipe, myRecipeById, myRecipes, reestimateMyRecipe, rescaledPerServing, toRecipe, TooManyRecipesError, updateMyRecipe } from '../mine/data';
import { editPatch, EMPTY_FIELDS, recipeDraft, RECIPE_FORM_COPY, type RecipeFields } from '../mine/form';
import { userRecipes } from '../mine/schema';
import { browse, NO_FILTERS } from '../browse/model';

const fields = (f: Partial<RecipeFields> = {}): RecipeFields => ({
  ...EMPTY_FIELDS,
  title: 'Chicken chili',
  servings: '4',
  prepMinutes: '40',
  ingredients: [
    { qty: '1 lb', name: 'Chicken thighs' },
    { qty: '', name: 'Salt' },
    { qty: '2 cups', name: '' },
  ],
  steps: ['Brown the chicken.', '  ', 'Simmer.'],
  tags: ['dinner', 'meal-prep'],
  ...f,
});

describe('the form’s rules', () => {
  it('a recipe from the fields: blank rows dropped, numbers left for the estimator', () => {
    const r = recipeDraft(fields());
    expect(r).toEqual({
      draft: {
        title: 'Chicken chili',
        summary: null,
        ingredients: [
          { qty: '1 lb', name: 'Chicken thighs' },
          { qty: '', name: 'Salt' },
        ],
        steps: ['Brown the chicken.', 'Simmer.'],
        servings: 4,
        prepMinutes: 40,
        tags: ['dinner', 'meal-prep'],
        caloriesPerServing: null,
        proteinPerServing: null,
        source: null,
      },
    });
    // And what it makes passes the outbox (the server's) rules
    expect(validateInput('user_recipes', { clientId: '7f0b6c1e-3a2d-4c5e-8f9a-0b1c2d3e4f50', ...('draft' in r ? r.draft : {}) }, 'create')).toBeNull();
  });

  it('typed numbers need both; one alone is an error, never silently dropped (QA 1)', () => {
    expect(recipeDraft(fields({ calories: '520', protein: '41.26' }))).toMatchObject({ draft: { caloriesPerServing: 520, proteinPerServing: 41.3 } });
    expect(recipeDraft(fields({ calories: '520', protein: '' }))).toEqual({ errors: { protein: RECIPE_FORM_COPY.both } });
    expect(recipeDraft(fields({ calories: '', protein: '30' }))).toEqual({ errors: { calories: RECIPE_FORM_COPY.both } });
  });

  it('an edit never re-sends estimated numbers as typed ones; a changed number goes up (QA 1)', () => {
    const d = recipeDraft(fields({ calories: '520', protein: '41' }));
    if (!('draft' in d)) throw new Error('draft');
    expect(editPatch(d.draft, { caloriesPerServing: 520, proteinPerServing: 41, source: null })).not.toHaveProperty('caloriesPerServing');
    expect(editPatch(d.draft, { caloriesPerServing: 500, proteinPerServing: 41, source: null })).toMatchObject({ caloriesPerServing: 520, proteinPerServing: 41 });
  });

  it('an edit sends source only when the user changed it, so one this phone hasn’t pulled yet stays (recipe-import.md §1)', () => {
    const same = recipeDraft(fields({ source: '' }));
    if (!('draft' in same)) throw new Error('draft');
    expect(editPatch(same.draft, { caloriesPerServing: null, proteinPerServing: null, source: null })).not.toHaveProperty('source');
    const typed = recipeDraft(fields({ source: '  Grandma’s card ' }));
    if (!('draft' in typed)) throw new Error('draft');
    expect(editPatch(typed.draft, { caloriesPerServing: null, proteinPerServing: null, source: 'Imported from a photo' })).toMatchObject({ source: 'Grandma’s card' });
    expect(editPatch(typed.draft, { caloriesPerServing: null, proteinPerServing: null, source: 'Grandma’s card' })).not.toHaveProperty('source');
    // Cleared by the user: null goes up, and the server clears it
    expect(editPatch(same.draft, { caloriesPerServing: null, proteinPerServing: null, source: 'Imported from a photo' })).toEqual(expect.objectContaining({ source: null }));
  });

  it('servings are checked as stored: 0.001 rounds to 0 and says so, not "Give it a name" (QA 1)', () => {
    expect(recipeDraft(fields({ servings: '0.001' }))).toEqual({ errors: { servings: RECIPE_FORM_COPY.servings } });
    expect(recipeDraft(fields({ servings: '2.005' }))).toMatchObject({ draft: { servings: 2.01 } });
  });

  it('says what’s wrong, field by field', () => {
    const r = recipeDraft(fields({ title: ' ', servings: '0', prepMinutes: '2.5', ingredients: [{ qty: '1', name: ' ' }], calories: '9000', protein: '-1' }));
    expect(r).toEqual({
      errors: {
        title: RECIPE_FORM_COPY.title,
        servings: RECIPE_FORM_COPY.servings,
        prepMinutes: RECIPE_FORM_COPY.prepMinutes,
        ingredients: RECIPE_FORM_COPY.ingredients,
        calories: RECIPE_FORM_COPY.calories,
        protein: RECIPE_FORM_COPY.protein,
      },
    });
  });
});

describe('writes', () => {
  const base = { updatedAt: '2026-12-01T18:00:00.000Z', summary: null, steps: [], servings: 2, prepMinutes: 10, tags: [], ingredients: [{ qty: '', name: 'Eggs' }] };

  it('create, edit, estimate again and delete go through the outbox', async () => {
    const db = createMemoryDb();
    const d = recipeDraft(fields());
    if (!('draft' in d)) throw new Error('draft');
    const clientId = await createMyRecipe(db, d.draft);
    await updateMyRecipe(db, clientId, { title: 'Chili' });
    const ops = db.select().from(outbox).all();
    expect(ops.map((o) => [o.entity, o.op])).toEqual([['user_recipes', 'create']]); // the edit folds into the create
    expect(ops[0].payload).toMatchObject({ title: 'Chili', caloriesPerServing: null });
    expect(myRecipes(db).map((r) => [r.title, r.mine.synced, r.mine.numbers])).toEqual([['Chili', false, false]]);
    // "Estimate again" is update-only: never folded into a create
    await reestimateMyRecipe(db, clientId);
    expect(db.select().from(outbox).all().map((o) => o.op)).toEqual(['create', 'update']);
  });

  it('values are per serving: a new count rescales them, rounded as stored, so the total stays (§2)', () => {
    expect(rescaledPerServing({ caloriesPerServing: 500, proteinPerServing: 41 }, 2, 4)).toEqual({ caloriesPerServing: 250, proteinPerServing: 20.5 });
    expect(rescaledPerServing({ caloriesPerServing: 333, proteinPerServing: 10 }, 1, 3)).toEqual({ caloriesPerServing: 111, proteinPerServing: 3.3 });
    expect(rescaledPerServing({ caloriesPerServing: 1, proteinPerServing: 0.1 }, 1, 4)).toEqual({ caloriesPerServing: 1, proteinPerServing: 0 });
    expect(rescaledPerServing({ caloriesPerServing: 4000, proteinPerServing: 400 }, 4, 2)).toEqual({ caloriesPerServing: 5000, proteinPerServing: 500 });
    expect(rescaledPerServing({ caloriesPerServing: null, proteinPerServing: null }, 2, 4)).toEqual({ caloriesPerServing: null, proteinPerServing: null });
  });

  it('a synced recipe: servings go up alone (the server rescales), and the local row is rescaled meanwhile', async () => {
    const db = createMemoryDb();
    db.insert(userRecipes).values({ ...base, clientId: 'c1', documentId: 'ur1', title: 'Eggs', caloriesPerServing: 500, proteinPerServing: 41 }).run();
    await updateMyRecipe(db, 'c1', { servings: 4 });
    expect(db.select().from(outbox).all().map((o) => o.payload)).toEqual([{ servings: 4 }]);
    expect(myRecipeById(db, 'ur1')).toMatchObject({ caloriesPerServing: 250, proteinPerServing: 20.5 });
  });

  it('an edit that sets the values is the user’s: nothing rescaled', async () => {
    const db = createMemoryDb();
    db.insert(userRecipes).values({ ...base, clientId: 'c1', documentId: 'ur1', title: 'Eggs', caloriesPerServing: 500, proteinPerServing: 41 }).run();
    await updateMyRecipe(db, 'c1', { servings: 4, caloriesPerServing: 480, proteinPerServing: 40 });
    expect(db.select().from(outbox).all()[0].payload).toMatchObject({ servings: 4, caloriesPerServing: 480, proteinPerServing: 40 });
    expect(myRecipeById(db, 'ur1')).toMatchObject({ caloriesPerServing: 480, proteinPerServing: 40 });
  });

  it('a create not sent yet carries the values: the new count goes up with them rescaled', async () => {
    const db = createMemoryDb();
    const d = recipeDraft(fields({ servings: '2', calories: '500', protein: '41' }));
    if (!('draft' in d)) throw new Error('draft');
    const clientId = await createMyRecipe(db, d.draft);
    await updateMyRecipe(db, clientId, { servings: 4 });
    const ops = db.select().from(outbox).all();
    expect(ops.map((o) => o.op)).toEqual(['create']);
    expect(ops[0].payload).toMatchObject({ servings: 4, caloriesPerServing: 250, proteinPerServing: 20.5 });
  });

  it('the 201st recipe is refused before anything is queued', async () => {
    const db = createMemoryDb();
    db.insert(userRecipes)
      .values(Array.from({ length: MAX_USER_RECIPES }, (_, i) => ({ ...base, clientId: `c${i}`, title: `R${i}` })))
      .run();
    await expect(createMyRecipe(db, { ...base, title: 'One more', caloriesPerServing: null, proteinPerServing: null })).rejects.toBeInstanceOf(TooManyRecipesError);
    expect(db.select().from(outbox).all()).toHaveLength(0);
  });

  it('deleting one not synced yet drops it and its queued create, and touches no favorite', async () => {
    const db = createMemoryDb();
    const d = recipeDraft(fields());
    if (!('draft' in d)) throw new Error('draft');
    const clientId = await createMyRecipe(db, d.draft);
    const r = myRecipeById(db, `local:${clientId}`)!;
    await deleteMyRecipe(db, r);
    expect(myRecipes(db)).toEqual([]);
    expect(db.select().from(outbox).all()).toEqual([]);
  });

  it('deleting one takes it out of the favorites in the same action', async () => {
    const db = createMemoryDb();
    db.insert(userRecipes).values({ ...base, clientId: 'c1', documentId: 'ur1', title: 'Eggs', caloriesPerServing: 300, proteinPerServing: 20 }).run();
    clearProfilePatch();
    clearProfile();
    setProfile({
      documentId: 'prof1',
      updatedAt: '2026-11-28T12:00:00.000Z',
      heightCm: 191,
      birthDate: '1994-11-23',
      formulaBasis: 'average',
      activityLevel: 'sedentary',
      startWeightKg: 72,
      goalWeightKg: 54,
      startDate: '2026-11-28',
      calorieTarget: 2000,
      proteinTargetG: 150,
      stepsTarget: null,
      units: 'imperial',
      timezone: 'America/Los_Angeles',
      theme: 'dark',
      favoriteRecipes: ['ur1', 'rec-oats'],
    } as Profile);
    await deleteMyRecipe(db, myRecipeById(db, 'ur1')!);
    expect(useProfile.getState().profile?.favoriteRecipes).toEqual(['rec-oats']);
    expect(myRecipes(db)).toEqual([]);
    clearProfilePatch();
    clearProfile();
  });
});

describe('how a recipe of yours looks to the library code', () => {
  const row = { clientId: 'c1', documentId: null, updatedAt: '', deletedAt: null, title: 'Eggs', summary: null, ingredients: [], steps: [], servings: 1, prepMinutes: 5, tags: [], caloriesPerServing: null, proteinPerServing: null, estimate: null, source: null, addedBy: null };

  it('before it syncs it has a local id; without numbers it never shows under Fits today', () => {
    const r = toRecipe(row);
    expect(r.documentId).toBe('local:c1');
    expect(r.mine).toMatchObject({ synced: false, numbers: false });
    // Left out of Fits today; with numbers it's a recipe like any other
    const known = toRecipe({ ...row, documentId: 'ur1', caloriesPerServing: 300, proteinPerServing: 20 });
    const ctx = { left: { calories: 500, proteinG: 50 }, favourites: new Set<string>(), made: new Map(), isMine: () => true };
    expect(browse([r, known], { ...NO_FILTERS, fitsToday: true }, '', 'az', ctx).map((x) => x.documentId)).toEqual(['ur1']);
  });

  it('found by its documentId, or by its local id before it syncs', () => {
    const db = createMemoryDb();
    db.insert(userRecipes).values([{ ...row, clientId: 'c1' }, { ...row, clientId: 'c2', documentId: 'ur2', title: 'Toast' }]).run();
    expect(myRecipeById(db, 'local:c1')?.title).toBe('Eggs');
    expect(myRecipeById(db, 'ur2')?.title).toBe('Toast');
    expect(myRecipeById(db, 'rec-oats')).toBeNull();
  });
});
