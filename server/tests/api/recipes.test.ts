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

it('seed creates 15–20 recipes', () => {
  expect(rows.length).toBeGreaterThanOrEqual(15);
  expect(rows.length).toBeLessThanOrEqual(20);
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
  for (const r of powder) expect((r as unknown as { summary: string }).summary).toMatch(/check your tub's label/);
});

it('the seed runs only when there are no recipes', async () => {
  const { seedRecipes } = await import('../../src/bootstrap/seed-recipes');
  expect(await seedRecipes(getStrapi())).toBe(0);
  const count = await getStrapi().db.query('api::recipe.recipe').count();
  expect(count).toBe(rows.length);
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
