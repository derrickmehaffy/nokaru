import { TYPES } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

let member: { token: string };

beforeAll(async () => {
  await setupStrapi();
  member = await createUser({ role: 'Member' });
});

afterAll(async () => {
  await teardownStrapi();
});

const xCache = (res: { headers: Record<string, string> }) => res.headers['x-cache'];

it('recipes are public read: an anonymous GET is 200, and the identical second one is a cache HIT', async () => {
  const path = '/api/recipes?pagination[pageSize]=5';
  const first = await request().get(path);
  expect(first.status).toBe(200);
  expect(first.body.data).toHaveLength(5);
  expect(xCache(first)).toBe('MISS');
  const second = await request().get(path);
  expect(second.status).toBe(200);
  expect(xCache(second)).toBe('HIT');
  expect(second.body).toEqual(first.body);
});

it('the query string is part of the key (fields, pagination)', async () => {
  await request().get('/api/recipes?fields[0]=title');
  const other = await request().get('/api/recipes?fields[0]=title&fields[1]=tags');
  expect(xCache(other)).toBe('MISS');
  expect(Object.keys(other.body.data[0])).toContain('tags');
});

it('a request with a token passes through the cache (HITPASS) and still works', async () => {
  await request().get('/api/recipes');
  const res = await request().get('/api/recipes').set(as(member.token));
  expect(res.status).toBe(200);
  expect(xCache(res)).toBe('HITPASS');
  expect(res.headers['cache-control']).toBe('public, max-age=300');
});

it('an anonymous recipe answer is publicly cacheable', async () => {
  const res = await request().get('/api/recipes?pagination[pageSize]=3');
  expect(res.status).toBe(200);
  expect(xCache(res)).toBe('MISS');
  expect(res.headers['cache-control']).toBe('public, max-age=300');
});

it('a recipe update invalidates the cached answer', async () => {
  const list = await request().get('/api/recipes?pagination[pageSize]=1');
  const { documentId } = list.body.data[0];
  const path = `/api/recipes/${documentId}`;
  await request().get(path);
  expect(xCache(await request().get(path))).toBe('HIT');

  await getStrapi()
    .documents('api::recipe.recipe' as never)
    .update({ documentId, data: { title: 'Renamed in the admin' } } as never);

  const after = await request().get(path);
  expect(xCache(after)).toBe('MISS');
  expect(after.body.data.title).toBe('Renamed in the admin');
});

it('anonymous writes to recipes are still refused', async () => {
  expect((await request().post('/api/recipes').send({ data: { title: 'x' } })).status).toBe(403);
});

describe('never cached', () => {
  it.each(TYPES.map((t) => [t.path] as const))('%s (per-user)', async (path) => {
    for (let i = 0; i < 2; i += 1) {
      const res = await request().get(path).set(as(member.token));
      expect(res.status).toBe(200);
      expect(xCache(res)).not.toBe('HIT');
    }
    // and anonymously it is refused, never served from a cache
    expect((await request().get(path)).status).toBe(403);
  });

  it.each(['/api/me', '/api/health', '/.well-known/assetlinks.json', '/api/auth/get-session'])('%s', async (path) => {
    for (let i = 0; i < 2; i += 1) expect(xCache(await request().get(path).set(as(member.token)))).toBeUndefined();
    for (let i = 0; i < 2; i += 1) expect(xCache(await request().get(path))).toBeUndefined();
  });
});
