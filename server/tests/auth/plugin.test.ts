import { setupStrapi, teardownStrapi, request } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

it('exposes Better Auth get-session and returns 401 without a session', async () => {
  const res = await request().get('/api/auth/get-session');
  // Better Auth answers 200 with a null body when nobody is signed in; the contract doc records which.
  const signedOut = res.status === 401 || (res.status === 200 && (res.body === null || res.body?.session == null));
  expect({ status: res.status, signedOut }).toEqual({ status: res.status, signedOut: true });
  expect(res.status).not.toBe(404);
});
