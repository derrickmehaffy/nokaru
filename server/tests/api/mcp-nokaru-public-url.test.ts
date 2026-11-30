/**
 * Strapi Cloud sets PUBLIC_URL itself, and it can't be our domain. With NOKARU_PUBLIC_URL set, the
 * booted server takes ours: the connector answers in production with our issuer, and server.url
 * is ours too.
 */
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const saved = { NOKARU_PUBLIC_URL: process.env.NOKARU_PUBLIC_URL, PUBLIC_URL: process.env.PUBLIC_URL, NODE_ENV: process.env.NODE_ENV };

beforeAll(async () => {
  process.env.NOKARU_PUBLIC_URL = 'https://api.nokaru.app';
  // As if Cloud's own variable were not an https address for our domain
  process.env.PUBLIC_URL = 'http://cloud-internal.example.test';
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

it('the booted config takes NOKARU_PUBLIC_URL over PUBLIC_URL', () => {
  expect(getStrapi().config.get('server.url')).toBe('https://api.nokaru.app');
  expect(getStrapi().config.get('plugin::end-users-mcp.publicUrl')).toBe('https://api.nokaru.app');
});

it('in production the connector answers, with our issuer', async () => {
  process.env.NODE_ENV = 'production';
  try {
    const res = await request().get('/.well-known/oauth-authorization-server').set('Host', 'api.nokaru.app');
    expect(res.status).toBe(200);
    expect(res.body.issuer).toBe('https://api.nokaru.app');
  } finally {
    process.env.NODE_ENV = saved.NODE_ENV;
  }
});
