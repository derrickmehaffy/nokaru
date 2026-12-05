/**
 * Strapi Cloud sets CLOUD_APP_URL to https://<the project's default domain> (api.nokaru.app). A
 * booted server takes it over PUBLIC_URL: the connector answers in production with that issuer at
 * /api/fitness/mcp. NOKARU_PUBLIC_URL, when set, overrides both (tests/lib/public-url.test.ts).
 */
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const saved = { NOKARU_PUBLIC_URL: process.env.NOKARU_PUBLIC_URL, CLOUD_APP_URL: process.env.CLOUD_APP_URL, PUBLIC_URL: process.env.PUBLIC_URL, NODE_ENV: process.env.NODE_ENV };

beforeAll(async () => {
  delete process.env.NOKARU_PUBLIC_URL;
  // As on Strapi Cloud: its default domain, and a PUBLIC_URL that isn't ours
  process.env.CLOUD_APP_URL = 'https://api.nokaru.app';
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

it('the booted config takes CLOUD_APP_URL over PUBLIC_URL', () => {
  expect(getStrapi().config.get('server.url')).toBe('https://api.nokaru.app');
  expect(getStrapi().config.get('plugin::end-users-mcp.publicUrl')).toBe('https://api.nokaru.app');
});

it('in production the connector answers, with our issuer', async () => {
  process.env.NODE_ENV = 'production';
  try {
    const res = await request().get('/.well-known/oauth-authorization-server').set('Host', 'api.nokaru.app');
    expect(res.status).toBe(200);
    expect(res.body.issuer).toBe('https://api.nokaru.app');
    const prm = await request().get('/.well-known/oauth-protected-resource/api/fitness/mcp').set('Host', 'api.nokaru.app');
    expect(prm.status).toBe(200);
    expect(prm.body.resource).toBe('https://api.nokaru.app/api/fitness/mcp');
  } finally {
    process.env.NODE_ENV = saved.NODE_ENV;
  }
});
