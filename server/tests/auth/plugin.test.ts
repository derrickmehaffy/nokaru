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

it('an empty TRUSTED_ORIGINS (as in .env.example) adds no origins, not one empty one', async () => {
  const { default: plugins } = await import('../../config/plugins');
  const vars: Record<string, string> = { TRUSTED_ORIGINS: '' };
  const env = Object.assign((key: string, fallback?: string) => vars[key] ?? fallback, {
    array: (key: string, fallback?: string[]) => (vars[key] !== undefined ? vars[key].split(',') : fallback),
    bool: (_key: string, fallback?: boolean) => fallback,
    int: (_key: string, fallback?: number) => fallback,
  });
  const config = plugins({ env } as never) as { 'end-users': { config: { trustedOrigins: string[] } } };
  // The website is always trusted (its open-in-app page); then TRUSTED_ORIGINS
  expect(config['end-users'].config.trustedOrigins).toEqual(['https://nokaru.app']);
  vars.TRUSTED_ORIGINS = 'https://a.example.test, https://b.example.test';
  expect((plugins({ env } as never) as typeof config)['end-users'].config.trustedOrigins).toEqual(['https://nokaru.app', 'https://a.example.test', 'https://b.example.test']);
});
