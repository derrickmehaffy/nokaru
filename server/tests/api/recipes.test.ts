import { Recipe } from '../../src/shared/schemas';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

type Row = { title: string; ingredients: Array<{ name: string }>; caloriesPerServing: number; proteinPerServing: number; tags: string[] };

let rows: Row[];

beforeAll(async () => {
  await setupStrapi();
  rows = (await getStrapi().documents('api::recipe.recipe' as never).findMany({ limit: 100 } as never)) as unknown as Row[];
});

afterAll(async () => {
  await teardownStrapi();
});

it('seed creates the 25 recipes of data/recipes.json', () => {
  expect(rows.length).toBe(25);
});

it('at most 3 recipe titles or ingredients mention chicken', () => {
  const chicken = rows.filter((r) => /chicken/i.test(r.title) || r.ingredients.some((i) => /chicken/i.test(i.name)));
  expect(chicken.length).toBeLessThanOrEqual(3);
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

it('the seed runs only when there are no recipes', async () => {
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
  const list = await request().get('/api/recipes').set(as(token)).query({ pagination: { pageSize: 100 } });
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

  it('every meat ingredient states its raw weight', () => {
    const lines = seed.flatMap((r) => r.ingredients.filter((i) => MEAT.test(i.name) && !/broth|stock/i.test(i.name)));
    expect(lines.length).toBeGreaterThan(5);
    for (const line of lines) expect(`${line.qty} ${line.name}`).toMatch(/raw weight/);
  });

  it('the steak recipes use different cuts, and each says the cut can be swapped', () => {
    const cuts = ['filet mignon', 'ribeye', 'flank', 'skirt', 'sirloin'];
    for (const cut of cuts) expect(seed.some((r) => r.ingredients.some((i) => i.name.includes(cut)))).toBe(true);
    const steak = seed.filter((r) => r.ingredients.some((i) => /steak/.test(i.name)));
    for (const r of steak) expect(r.summary).toMatch(/Swap the cut/);
  });

  it('the protein powder is given per 31 g scoop with a label check, and is not marked unverified', () => {
    const powder = seed.filter((r) => r.ingredients.some((i) => /protein powder/.test(i.name)));
    for (const r of powder) {
      expect(r.summary).toMatch(/120 kcal and 24 g protein per 31 g scoop/);
      expect(r.summary).not.toMatch(/unverified|assume/i);
    }
  });
});
