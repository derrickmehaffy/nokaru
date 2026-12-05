import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { Recipe, RecipeTag } from '../../src/shared/schemas';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const SEED = require('../../data/recipes.json') as Array<Record<string, unknown> & { title: string }>;

type Row = { title: string; ingredients: Array<{ name: string }>; caloriesPerServing: number; proteinPerServing: number; tags: string[] };

let rows: Row[];

beforeAll(async () => {
  await setupStrapi();
  rows = (await getStrapi().documents('api::recipe.recipe' as never).findMany({ limit: 200 } as never)) as unknown as Row[];
});

afterAll(async () => {
  await teardownStrapi();
});

it('seed creates every recipe of data/recipes.json', () => {
  expect(rows.length).toBe(SEED.length);
});

it('chicken stays a small share: at most 8 recipes, and never chicken-and-rice meal prep', () => {
  const chicken = rows.filter((r) => /chicken/i.test(r.title) || r.ingredients.some((i) => /chicken/i.test(i.name)));
  expect(chicken.length).toBeLessThanOrEqual(8);
  for (const r of chicken) {
    const rice = r.ingredients.some((i) => /\brice\b/i.test(i.name));
    expect({ title: r.title, chickenRiceMealPrep: rice && r.tags.includes('meal-prep') }).toEqual({ title: r.title, chickenRiceMealPrep: false });
  }
});

it('every recipe has caloriesPerServing>0 and proteinPerServing>=15', () => {
  for (const r of rows) {
    expect(r.caloriesPerServing).toBeGreaterThan(0);
    expect(r.proteinPerServing).toBeGreaterThanOrEqual(15);
  }
});

it('at least 3 recipes are tagged protein-powder, and each one says to check the label', () => {
  const powder = rows.filter((r) => r.tags.includes('protein-powder'));
  expect(powder.length).toBeGreaterThanOrEqual(3);
  for (const r of powder) expect(JSON.stringify(r)).toMatch(/check your (tub|scoop)'s label/);
});

it('a second seed run creates nothing', async () => {
  const { seedRecipes } = await import('../../src/bootstrap/seed-recipes');
  expect(await seedRecipes(getStrapi())).toBe(0);
  const count = await getStrapi().db.query('api::recipe.recipe').count();
  expect(count).toBe(rows.length);
});

describe('recipes are public read', () => {
  it('an anonymous GET is 200 with public Cache-Control', async () => {
    const list = await request().get('/api/recipes').query({ pagination: { pageSize: 3 } });
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(3);
    expect(list.headers['cache-control']).toBe('public, max-age=300');
    const one = await request().get(`/api/recipes/${list.body.data[0].documentId}`);
    expect(one.status).toBe(200);
  });

  it('anonymous writes are refused', async () => {
    const list = await request().get('/api/recipes').query({ pagination: { pageSize: 1 } });
    expect((await request().post('/api/recipes').send({ data: { title: 'x' } })).status).toBe(403);
    expect((await request().put(`/api/recipes/${list.body.data[0].documentId}`).send({ data: { title: 'x' } })).status).toBe(403);
    expect((await request().delete(`/api/recipes/${list.body.data[0].documentId}`)).status).toBe(403);
  });

  it('per-user types stay 403 without a token', async () => {
    for (const path of ['/api/meal-entries', '/api/weight-entries', '/api/saved-meals', '/api/day-offs', '/api/workout-sessions', '/api/gyms', '/api/me']) {
      expect((await request().get(path)).status).toBe(403);
    }
  });
});

it('Member can list (every item matches the shared Recipe schema); Member POST /api/recipes → 403', async () => {
  const { token } = await createUser({ role: 'Member' });
  const list = await request().get('/api/recipes').set(as(token)).query({ pagination: { pageSize: 200 } });
  expect(list.status).toBe(200);
  expect(list.body.data).toHaveLength(rows.length);
  for (const r of list.body.data) expect(Recipe.safeParse(r).success).toBe(true);

  const one = await request().get(`/api/recipes/${list.body.data[0].documentId}`).set(as(token));
  expect(one.status).toBe(200);

  const post = await request()
    .post('/api/recipes')
    .set(as(token))
    .send({ data: { title: 'Mine', summary: '', ingredients: [], steps: [], prepMinutes: 1, servings: 1, caloriesPerServing: 1, proteinPerServing: 1, tags: [] } });
  expect(post.status).toBe(403);

  const put = await request().put(`/api/recipes/${list.body.data[0].documentId}`).set(as(token)).send({ data: { title: 'x' } });
  expect(put.status).toBe(403);
});

describe('seed data conventions', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const seed = require('../../data/recipes.json') as Array<{
    title: string;
    summary: string;
    caloriesPerServing: number;
    proteinPerServing: number;
    ingredients: Array<{ qty: string; name: string }>;
    tags: string[];
  }>;
  const MEAT = /(steak|beef|chicken|sirloin|ribeye|filet|flank|skirt)/i;

  it('kcal are rounded to 10 and protein to the nearest 1 g', () => {
    for (const r of seed) {
      expect(r.caloriesPerServing % 10).toBe(0);
      expect(Number.isInteger(r.proteinPerServing)).toBe(true);
    }
  });

  it('carry the research values (spot checks)', () => {
    const by = Object.fromEntries(seed.map((r) => [r.title, r]));
    expect(by['Greek yogurt parfait with walnuts']).toMatchObject({ caloriesPerServing: 510, proteinPerServing: 43 });
    expect(by['Steak and eggs']).toMatchObject({ caloriesPerServing: 470, proteinPerServing: 56 });
    expect(by['Protein fruit smoothie']).toMatchObject({ caloriesPerServing: 300, proteinPerServing: 33 });
  });

  // Deli meats and jerky are sold ready to eat, so they are weighed as packaged
  it('every meat ingredient states its raw weight', () => {
    const lines = seed.flatMap((r) => r.ingredients.filter((i) => MEAT.test(i.name) && !/broth|stock|\bdeli\b|jerky/i.test(i.name)));
    expect(lines.length).toBeGreaterThan(5);
    for (const line of lines) expect(`${line.qty} ${line.name}`).toMatch(/raw weight/);
  });

  it('the steak recipes use different cuts, and each says the cut can be swapped', () => {
    const cuts = ['filet mignon', 'ribeye', 'flank', 'skirt', 'sirloin'];
    for (const cut of cuts) expect(seed.some((r) => r.ingredients.some((i) => i.name.includes(cut)))).toBe(true);
    const steak = seed.filter((r) => r.ingredients.some((i) => /steak/.test(i.name)));
    for (const r of steak) expect(r.summary).toMatch(/Swap the cut/);
  });

  it('the protein powder is given per scoop with a label check, and is not marked unverified', () => {
    const powder = seed.filter(
      (r) => r.tags.includes('protein-powder') || r.ingredients.some((i) => /protein powder|whey protein/.test(i.name)),
    );
    expect(powder.length).toBeGreaterThanOrEqual(3);
    for (const r of powder) {
      const text = JSON.stringify([r.summary, r.ingredients]);
      expect(text).toMatch(/per (\d+ g )?scoop|check your scoop's label/);
      expect(text).toMatch(/check your (tub|scoop)'s label/);
      expect(r.summary).not.toMatch(/unverified|assume/i);
    }
  });

  it('the protein powder uses the one generic line, and every added powder recipe has the per-scoop summary', () => {
    const line = "vanilla whey protein (about 120 kcal / 24 g protein; check your scoop's label)";
    const sentence = "Macros use about 120 kcal and 24 g protein per scoop; check your tub's label.";
    seed.forEach((r, i) => {
      const lines = r.ingredients.filter((ing) => /protein powder|whey protein/.test(ing.name));
      expect([r.title, lines.every((ing) => ing.name === line)]).toEqual([r.title, true]);
      expect([r.title, /\d+ g scoop/.test(JSON.stringify([r.summary, r.ingredients]))]).toEqual([r.title, false]);
      // The first 25 are the first seed and stay as shipped; the recipes after them say it in the summary.
      if (i >= 25 && (lines.length > 0 || r.tags.includes('protein-powder'))) {
        expect([r.title, r.summary.includes(sentence)]).toEqual([r.title, true]);
      }
    });
  });
});

describe('ingredient wording changed after it was seeded', () => {
  const recipeQuery = () => getStrapi().db.query('api::recipe.recipe');
  const storeOf = () => getStrapi().store({ type: 'core', name: 'nokaru' });
  const record = async () => ((await storeOf().get({ key: 'recipe-seed' })) ?? {}) as { titles?: string[]; renames?: string[] };
  const names = async (title: string) =>
    ((await recipeQuery().findOne({ where: { title }, select: ['ingredients'] })) as { ingredients: Array<{ qty: string; name: string }> }).ingredients;
  const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

  it('the boot applied every rename: recorded once, and no recipe still has an old name', async () => {
    const { INGREDIENT_RENAMES } = await import('../../src/bootstrap/seed-recipes');
    expect((await record()).renames).toEqual(expect.arrayContaining(INGREDIENT_RENAMES.map((r) => r.id)));
    const all = (await recipeQuery().findMany({ select: ['ingredients'] })) as Array<{ ingredients: Array<{ name: string }> }>;
    const old = new Set(INGREDIENT_RENAMES.map((r) => r.fromSha256));
    expect(all.flatMap((r) => r.ingredients).filter((i) => old.has(sha256(i.name))).length).toBe(0);
  });

  // The old wording isn't written out anywhere: the check reads it from the file as first seeded.
  // A shallow clone (CI) doesn't have that commit, so it runs where the history is (the QA gate).
  const FIRST_SEEDED = '810c189a';
  const hasHistory = (() => {
    try {
      execFileSync('git', ['cat-file', '-e', `${FIRST_SEEDED}^{commit}`], { cwd: __dirname, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();
  (hasHistory ? it : it.skip)('each digest is of a name the seed really used', async () => {
    const { INGREDIENT_RENAMES } = await import('../../src/bootstrap/seed-recipes');
    const file = execFileSync('git', ['show', `${FIRST_SEEDED}:server/data/recipes.json`], { cwd: __dirname }).toString();
    const used = new Set((JSON.parse(file) as Array<{ ingredients: Array<{ name: string }> }>).flatMap((r) => r.ingredients.map((i) => sha256(i.name))));
    for (const r of INGREDIENT_RENAMES) expect({ id: r.id, used: used.has(r.fromSha256) }).toEqual({ id: r.id, used: true });
  });

  it('an install that has the old name gets the new one; an edited name, other lines and other fields stay; it runs once', async () => {
    const { applyIngredientRenames } = await import('../../src/bootstrap/seed-recipes');
    // A rename of this test's own, so no real wording is needed
    const OLD = 'Rename test: old wording';
    const rename = { id: 'rename-test', fromSha256: sha256(OLD), to: 'Rename test: new wording' };
    const base = { ...SEED[0], summary: 'Rename test', steps: ['Mix.'] };
    const UNCHANGED = 'Rename test: as seeded';
    const EDITED = 'Rename test: edited in the admin';
    const edited = `${OLD}, 1 heaped scoop`;
    await getStrapi().documents('api::recipe.recipe' as never).create({
      data: { ...base, title: UNCHANGED, ingredients: [{ qty: '1 cup', name: 'milk' }, { qty: '1 scoop', name: OLD }, { qty: '1', name: 'banana' }] },
    } as never);
    await getStrapi().documents('api::recipe.recipe' as never).create({
      data: { ...base, title: EDITED, ingredients: [{ qty: '1 scoop', name: edited }] },
    } as never);
    const before = await record();

    expect(await applyIngredientRenames(getStrapi(), [rename])).toBe(1);
    expect(await names(UNCHANGED)).toEqual([{ qty: '1 cup', name: 'milk' }, { qty: '1 scoop', name: rename.to }, { qty: '1', name: 'banana' }]);
    expect(await names(EDITED)).toEqual([{ qty: '1 scoop', name: edited }]);
    expect(await recipeQuery().findOne({ where: { title: UNCHANGED }, select: ['summary', 'caloriesPerServing'] })).toMatchObject({
      summary: 'Rename test',
      caloriesPerServing: SEED[0].caloriesPerServing,
    });
    // Recorded next to the seeded titles and the renames already applied
    expect(await record()).toEqual({ ...before, renames: [...(before.renames ?? []), rename.id] });

    // A later boot changes nothing, even where an administrator put the old wording back
    await recipeQuery().update({ where: { title: EDITED }, data: { ingredients: [{ qty: '1 scoop', name: OLD }] } });
    expect(await applyIngredientRenames(getStrapi(), [rename])).toBe(0);
    expect(await names(EDITED)).toEqual([{ qty: '1 scoop', name: OLD }]);

    await recipeQuery().deleteMany({ where: { title: { $in: [UNCHANGED, EDITED] } } });
  });

  it('a seed run keeps the renames already recorded', async () => {
    const { seedRecipes } = await import('../../src/bootstrap/seed-recipes');
    const before = await record();
    await storeOf().set({ key: 'recipe-seed', value: { ...before, titles: (before.titles ?? []).filter((t) => t !== SEED[1].title) } });
    expect(await seedRecipes(getStrapi())).toBe(0);
    expect(await record()).toEqual({ ...before, titles: expect.arrayContaining(before.titles ?? []) });
    expect((await record()).renames).toEqual(before.renames);
  });
});

describe('the seed reaches installs that already have recipes', () => {
  const recipeQuery = () => getStrapi().db.query('api::recipe.recipe');
  const storeOf = () => getStrapi().store({ type: 'core', name: 'nokaru' });
  const recorded = async () => ((await storeOf().get({ key: 'recipe-seed' })) as { titles: string[] } | null)?.titles;
  /** A recipe added to the file after the first seed (fixture only, never in data/recipes.json). */
  const later = (title: string) => ({ ...SEED[0], title });
  const NEW_A = 'Seed test: added later A';
  const NEW_B = 'Seed test: added later B';

  it('the first 25 recipes of the file are the first seed, unchanged and in order', async () => {
    const { FIRST_SEED_TITLES } = await import('../../src/bootstrap/seed-recipes');
    expect(new Set(SEED.map((r) => r.title)).size).toBe(SEED.length);
    expect(SEED.slice(0, 25).map((r) => r.title)).toEqual([...FIRST_SEED_TITLES]);
  });

  it('a fresh install records every seeded title', async () => {
    expect([...((await recorded()) ?? [])].sort()).toEqual(SEED.map((r) => r.title).sort());
  });

  it('an install from before tracking gets only the new recipes; a first-seed recipe the owner deleted stays deleted', async () => {
    const { seedRecipes } = await import('../../src/bootstrap/seed-recipes');
    // An install seeded before titles were tracked, where the owner then deleted one recipe in the admin
    await storeOf().delete({ key: 'recipe-seed' });
    await recipeQuery().deleteMany({ where: { title: 'Steak and eggs' } });
    const count = await recipeQuery().count();

    expect(await seedRecipes(getStrapi(), [...SEED, later(NEW_A), later(NEW_B)])).toBe(2);
    expect(await recipeQuery().count({ where: { title: 'Steak and eggs' } })).toBe(0);
    expect(await recipeQuery().count()).toBe(count + 2);
    expect(new Set(await recorded())).toEqual(new Set([...SEED.map((r) => r.title), NEW_A, NEW_B]));
  });

  it('later boots create nothing, and a newly seeded recipe the owner deletes is never re-created', async () => {
    const { seedRecipes } = await import('../../src/bootstrap/seed-recipes');
    const all = [...SEED, later(NEW_A), later(NEW_B)];
    expect(await seedRecipes(getStrapi(), all)).toBe(0);
    await recipeQuery().deleteMany({ where: { title: NEW_A } });
    expect(await seedRecipes(getStrapi(), all)).toBe(0);
    expect(await seedRecipes(getStrapi())).toBe(0);
    expect(await recipeQuery().count({ where: { title: NEW_A } })).toBe(0);
  });

  it('a title an administrator already added is not duplicated', async () => {
    const { seedRecipes } = await import('../../src/bootstrap/seed-recipes');
    await storeOf().set({ key: 'recipe-seed', value: { titles: ((await recorded()) ?? []).filter((t) => t !== NEW_B) } });
    expect(await recipeQuery().count({ where: { title: NEW_B } })).toBe(1);
    expect(await seedRecipes(getStrapi(), [...SEED, later(NEW_B)])).toBe(0);
    expect(await recipeQuery().count({ where: { title: NEW_B } })).toBe(1);
    expect(await recorded()).toContain(NEW_B);
  });

  it('a boot whose seed fails records no new titles', async () => {
    const { seedRecipes } = await import('../../src/bootstrap/seed-recipes');
    const strapi = getStrapi();
    const before = await recorded();
    const real = strapi.documents.bind(strapi);
    const spy = jest.spyOn(strapi, 'documents').mockImplementation(((uid: never) => {
      const docs = real(uid) as { create: (p: { data: { title: string } }) => Promise<unknown> };
      return { ...docs, create: async (p: { data: { title: string } }) => (p.data.title === 'Seed test: fails' ? Promise.reject(new Error('boom')) : docs.create(p)) };
    }) as never);
    try {
      await expect(seedRecipes(strapi, [...SEED, later('Seed test: works'), later('Seed test: fails')])).rejects.toThrow('boom');
    } finally {
      spy.mockRestore();
    }
    expect(await recorded()).toEqual(before);
    // The next boot matches the one it did create by title and finishes the rest
    expect(await seedRecipes(strapi, [...SEED, later('Seed test: works'), later('Seed test: fails')])).toBe(1);
    expect(await recipeQuery().count({ where: { title: 'Seed test: works' } })).toBe(1);
  });
});

/**
 * Every title shipped after the first seed. Append each new batch here; never edit or remove an
 * entry: the seed keys on titles, so a renamed title would be seeded again under its new name.
 */
const SHIPPED_TITLES: readonly string[] = [
  "Filet with garlic mashed potatoes and asparagus",
  "Sweet soy beef bowl with cucumber",
  "Cheeseburger skillet macaroni",
  "Ribeye with sweet potato wedges and broccoli",
  "Chimichurri flank steak with rice and green beans",
  "Teriyaki sirloin and green bean stir-fry",
  "Turkey meatballs in marinara with zucchini",
  "Turkey burrito bowl with black beans and corn",
  "Beef enchilada skillet",
  "Steak and pepper quesadilla",
  "Beef and potato hash with fried eggs",
  "Sirloin cheesesteak with peppers",
  "Turkey patty, egg and cheese muffins",
  "Steak and egg breakfast tacos",
  "Egg white, spinach and feta wrap",
  "Cottage cheese oat pancakes",
  "Vanilla protein French toast",
  "Egg and potato breakfast bake",
  "Turkey and pepper scramble with toast",
  "Peanut butter protein waffles",
  "Black bean and egg breakfast quesadilla",
  "Chocolate peanut butter protein shake",
  "Turkey, egg and cheese bagel",
  "Cottage cheese with pineapple and almonds",
  "Breakfast fried rice with turkey and peas",
  "Tuna melt on whole wheat",
  "Crispy salmon patties with side salad",
  "Turkey club wrap",
  "Roast beef and cheddar sandwich",
  "Steak cobb-style salad with ranch",
  "Greek beef rice bowl with tzatziki",
  "Tuna pasta salad with peas",
  "Tuna and white bean salad",
  "BBQ turkey burger with crunchy slaw",
  "Turkey and provolone hoagie",
  "Sriracha ranch chicken wrap",
  "Extra-protein egg salad sandwich",
  "Beef and cheddar loaded baked potato",
  "Savory cottage cheese bowl with cucumber and tomato",
  "Eggs and string cheese snack plate",
  "Spicy tuna cucumber bites",
  "Turkey and provolone roll-ups",
  "Chocolate protein pudding",
  "Roast beef and cheddar lettuce wraps",
  "Egg white mug omelet with cheddar",
  "Cottage cheese with strawberries and honey",
  "Turkey, cheddar and pineapple snack box",
  "No-bake chocolate peanut protein bars",
  "Lemon salmon salad on cucumber rounds",
  "Spinach and cheese egg white bites",
  "Vanilla protein hot cocoa",
  "Salmon fried rice with peas and egg",
  "Lemon pepper chicken with orzo and spinach",
  "Honey sriracha chicken with broccoli",
  "Crispy turkey smash tacos",
  "Sirloin lo mein-style noodles",
  "Sheet-pan garlic steak bites and potatoes",
  "Turkey sloppy joes",
  "Flank steak tacos with lime crema",
  "Turkey and rice stuffed peppers",
  "Pepper steak with rice",
  "Turkey egg roll bowl",
  "Lemon salmon spaghetti with peas",
  "Big-batch beef and bean chili",
  "White bean turkey chili",
  "Slow-cooker salsa shredded beef",
  "Beef, bean and cheese freezer burritos",
  "BBQ turkey meatloaf muffins with mashed potatoes",
  "Sesame ginger beef with sweet potato and green beans",
  "Turkey baked ziti with ricotta",
  "Freezer breakfast burritos with turkey and potato",
  "Beef and potato stew",
  "Salmon cakes with lemon dill sauce",
  "Turkey and sweet potato hash",
  "Flank steak, black bean and pepper burrito bowls",
  "Beef jerky, cheddar and apple snack plate",
  "Tuna-stuffed mini sweet peppers",
  "Salted edamame with a cheese stick",
  "Cottage cheese ranch dip with crunchy vegetables",
  "Strawberry banana protein smoothie",
  "Greek yogurt deviled eggs",
  "Chocolate protein mug cake",
  "Turkey and cheese snack quesadilla",
  "Sage turkey breakfast patties with eggs and toast",
  "Blueberry protein muffins",
  "Turkey and pepper jack omelet with toast",
  "Egg white and turkey English muffin sandwich",
  "Black bean and egg breakfast tostadas",
  "Beef stroganoff skillet with egg noodles",
  "One-pot turkey chili mac",
  "Black pepper beef with snap peas",
  "Cajun turkey and rice skillet",
  "Italian beef, white bean and spinach skillet",
  "Cheesy beef and potato tacos",
  "Tuna and pea skillet pasta",
  "Turkey shepherd's pie skillet",
  "Turkey pesto panini",
  "Steak gyro plates with tzatziki",
  "Cajun chicken and pepper pasta",
  "Garlic butter steak and broccoli bites",
  "Banana bread protein loaf",
  "Tortilla breakfast pizza",
  "Peanut butter toast with an iced protein latte",
  "Spinach and feta cottage cheese egg bake",
  "Tuna salad on whole-wheat crackers",
  "Warm cottage cheese queso with tortilla chips",
  "Turkey and pepper jack pinwheels",
  "Spicy tuna rice cakes",
  "Teriyaki turkey meatballs with rice and broccoli",
  "Greek turkey meatball orzo bowls",
  "Steak and potato meal-prep boxes",
  "Italian turkey pasta salad",
  "Taco beef stuffed sweet potatoes",
  "Turkey breakfast burrito bowl",
  "Steak and egg English muffin sandwich",
  "Chocolate protein milk",
  "Roast beef pickle roll-ups",
  "Peanut butter protein dip with apple slices",
  "Cottage cheese stuffed mini peppers",
  "Turkey taco pasta skillet",
  "Turkey meatballs in creamy gravy with egg noodles",
  "Beef and broccoli noodles",
  "Beef burrito skillet with rice",
  "Tuna, egg and potato salad plate",
  "BBQ beef sliders with crunchy slaw",
  "Pumpkin spice protein muffins",
  "Egg migas with salsa and cheddar",
  "Turkey, pepper and cheddar egg bites",
  "Maple turkey waffle breakfast sandwich",
  "Cottage cheese toast with cinnamon apples",
  "Buffalo chicken dip with celery and carrots",
  "Turkey caprese skewers",
  "Cottage cheese pizza bowl",
  "Honey mustard turkey and pretzel snack box",
  "Peanut turkey noodles with crunchy vegetables",
  "Beef kofta with couscous and cucumber salad",
  "Turkey lasagna soup",
  "Beef picadillo with rice",
  "Sheet-pan beef nachos",
  "Greek turkey burgers with cucumber salad",
  "Beef keema with peas and rice",
  "Turkey tikka masala with rice",
  "Masala omelet with toast",
  "Protein chai latte",
  "Korean-style beef bulgogi bowls",
  "Crispy sesame tofu and edamame rice bowls",
  "Turkey shawarma pitas with hummus",
  "Lentil, tuna and feta salad",
  "Lemon salmon and chickpea salad",
  "Whipped cottage cheese hummus with pita and peppers",
];

it('every shipped title is still in data/recipes.json (seeded titles are never renamed or removed)', () => {
  const now = new Set(SEED.map((r) => r.title));
  for (const t of SHIPPED_TITLES) expect({ title: t, present: now.has(t) }).toEqual({ title: t, present: true });
  expect(SEED.length).toBe(25 + SHIPPED_TITLES.length);
});

describe('seed library growth (batches after the first 25)', () => {
  const seed = SEED as unknown as Array<{
    title: string;
    summary: string;
    steps: string[];
    tags: string[];
    caloriesPerServing: number;
    proteinPerServing: number;
    servings: number;
    ingredients: Array<{ qty: string; name: string }>;
  }>;
  const added = seed.slice(25);

  it('every recipe has the shared tags and caps', () => {
    for (const r of seed) {
      expect(r.title.length).toBeLessThanOrEqual(120);
      expect(r.ingredients.length).toBeGreaterThan(0);
      expect(r.steps.length).toBeGreaterThan(0);
      expect(r.servings).toBeGreaterThan(0);
      for (const t of r.tags) expect(RecipeTag.safeParse(t).success).toBe(true);
      expect(new Set(r.tags).size).toBe(r.tags.length);
    }
  });

  it('added recipes stay in the meal bands and use no food-judging words', () => {
    const JUDGING = /\b(healthy|unhealthy|guilt-free|clean eating|cheat|junk|burn it off|earn it)\b/i;
    for (const r of added) {
      expect(r.caloriesPerServing).toBeGreaterThanOrEqual(150);
      expect(r.caloriesPerServing).toBeLessThanOrEqual(750);
      expect(JSON.stringify([r.title, r.summary, r.steps])).not.toMatch(JUDGING);
    }
  });

  it('every added recipe matches its recipes.sources.md heading and Total', () => {
    const md = fs.readFileSync(path.join(__dirname, '../../data/recipes.sources.md'), 'utf8');
    const batches = md.slice(md.indexOf('\n## Batch 1'));
    const sections = batches.split('\n### ').slice(1);
    const listed = new Map<string, { kcal: number; protein: number; servings: number; totalKcal: number; totalProtein: number }>();
    for (const section of sections) {
      const head = /^(.+): (\d+) kcal · (\d+) g protein per serving · \d+ min(?: · (\d+) servings)?\n/.exec(section);
      const total = /\| \*\*Total(?: \(whole recipe\))?\*\* \| \| \*\*([\d.]+)\*\* \| \*\*([\d.]+)\*\* \|/.exec(section);
      expect([section.split('\n')[0], head !== null, total !== null]).toEqual([section.split('\n')[0], true, true]);
      if (!head || !total) continue;
      // The Total is the sum of the rows above it; rows show kcal to 0 and protein to 1 decimal.
      const rows = [...section.matchAll(/^\| (?!\*\*Total)[^|\n]+ \| [\d.~]+ \| (\d+) \| ([\d.]+) \| [^|\n]+ \|$/gm)];
      expect([head[1], rows.length > 0]).toEqual([head[1], true]);
      const rowKcal = rows.reduce((sum, m) => sum + Number(m[1]), 0);
      const rowProtein = rows.reduce((sum, m) => sum + Number(m[2]), 0);
      expect([head[1], Math.abs(rowKcal - Number(total[1])) <= 0.5 * rows.length + 0.01]).toEqual([head[1], true]);
      expect([head[1], Math.abs(rowProtein - Number(total[2])) <= 0.05 * rows.length + 0.01]).toEqual([head[1], true]);
      listed.set(head[1], {
        kcal: Number(head[2]),
        protein: Number(head[3]),
        servings: head[4] ? Number(head[4]) : 1,
        totalKcal: Number(total[1]),
        totalProtein: Number(total[2]),
      });
    }
    for (const r of added) {
      const s = listed.get(r.title);
      expect([r.title, s !== undefined]).toEqual([r.title, true]);
      if (!s) continue;
      expect([r.title, r.caloriesPerServing, r.proteinPerServing, r.servings]).toEqual([r.title, s.kcal, s.protein, s.servings]);
      // The stored values are the Totals per serving, kcal to the nearest 10 and protein to the nearest 1 g (half up).
      expect([r.title, Math.floor(s.totalKcal / s.servings / 10 + 0.5) * 10]).toEqual([r.title, s.kcal]);
      expect([r.title, Math.floor(s.totalProtein / s.servings + 0.5)]).toEqual([r.title, s.protein]);
    }
    expect(listed.size).toBe(added.length);
  });

  it('batch 6 is all meal prep', () => {
    const batch6 = seed.slice(88, 100);
    expect(batch6).toHaveLength(12);
    for (const r of batch6) expect(r.tags).toContain('meal-prep');
  });
});
