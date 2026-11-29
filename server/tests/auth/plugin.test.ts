import { setupStrapi, teardownStrapi, request } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

it('exposes Better Auth get-session, which answers 200 with body null when signed out', async () => {
  const res = await request().get('/api/auth/get-session');
  expect(res.status).toBe(200);
  expect(res.text).toBe('null');
  expect(res.body).toBeNull();
});
