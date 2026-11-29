import { TYPES } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

let token: string;
let recipeId: string;

beforeAll(async () => {
  await setupStrapi();
  token = (await createUser({ role: 'Member' })).token;
  recipeId = (await request().get('/api/recipes').query({ pagination: { pageSize: 1 } })).body.data[0].documentId;
});

afterAll(async () => {
  await teardownStrapi();
});

describe('Cache-Control', () => {
  it.each(['/api/recipes', () => `/api/recipes/${recipeId}`])('an anonymous 200 recipe read is public for 5 minutes, varying on Authorization (%s)', async (p) => {
    const path = typeof p === 'function' ? p() : p;
    const res = await request().get(path);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.headers.vary).toMatch(/Authorization/i);
  });

  it('a signed-in recipe read is private, no-store (and still varies on Authorization)', async () => {
    const res = await request().get('/api/recipes').set(as(token));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers.vary).toMatch(/Authorization/i);
  });

  it('a missing recipe (non-200) is private, no-store', async () => {
    const res = await request().get('/api/recipes/does-not-exist');
    expect(res.status).not.toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('a recipe write (non-GET) is private, no-store', async () => {
    const res = await request().post('/api/recipes').send({ data: { title: 'x' } });
    expect(res.status).toBe(403);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it.each(TYPES.map((t) => [t.name, t.path]))('per-user %s: private, no-store, signed in or not', async (_name, path) => {
    for (const res of [await request().get(path).set(as(token)), await request().get(path)]) {
      expect(res.headers['cache-control']).toBe('private, no-store');
    }
  });

  it('/api/me is private, no-store', async () => {
    expect((await request().get('/api/me').set(as(token))).headers['cache-control']).toBe('private, no-store');
  });

  describe('SEC-037: error answers are private too', () => {
    it('an anonymous recipe read with a bad query (400)', async () => {
      const res = await request().get('/api/recipes').query({ bogus: 1 });
      expect(res.status).toBe(400);
      expect(res.headers['cache-control']).toBe('private, no-store');
    });

    it('a signed-in meal entry with a bad body (400)', async () => {
      const res = await request().post('/api/meal-entries').set(as(token)).send({ data: { calories: 'lots' } });
      expect(res.status).toBe(400);
      expect(res.headers['cache-control']).toBe('private, no-store');
    });

    it('a thrown 500', async () => {
      const service = getStrapi().service('api::recipe.recipe') as { find: (...a: unknown[]) => unknown };
      const original = service.find;
      service.find = async () => {
        throw new Error('forced failure');
      };
      try {
        const res = await request().get('/api/recipes');
        expect(res.status).toBe(500);
        expect(res.headers['cache-control']).toBe('private, no-store');
      } finally {
        service.find = original;
      }
    });
  });

  it('outside /api is left alone (assetlinks keeps its own public policy)', async () => {
    expect((await request().get('/.well-known/assetlinks.json')).headers['cache-control']).toBe('public, max-age=3600');
  });
});
