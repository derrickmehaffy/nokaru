import { setupStrapi, teardownStrapi, request } from './helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

it('boots and answers /_health with 204', async () => {
  const res = await request().get('/_health');
  expect(res.status).toBe(204);
});
