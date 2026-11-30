/** SEC-055: in production, no https PUBLIC_URL → every connector route answers 503; the rest of the API works. */
import { isConnectorPath, publicUrlReady } from '../../src/plugins/end-users-mcp/server/middlewares/require-public-url';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const ROUTES: Array<[string, string]> = [
  ['post', '/api/end-users-mcp/mcp'],
  ['get', '/api/end-users-mcp/authorize'],
  ['post', '/api/end-users-mcp/token'],
  ['post', '/api/end-users-mcp/register'],
  ['get', '/.well-known/oauth-authorization-server'],
  ['get', '/.well-known/oauth-protected-resource/api/end-users-mcp/mcp'],
  ['get', '//API/End-Users-MCP/mcp'],
  ['get', '/api/end-users-mcp%2Fmcp'],
];

const call = (method: string, path: string) => (method === 'post' ? request().post(path).send({}) : request().get(path));

describe('in production', () => {
  const env = process.env.NODE_ENV;
  const before = getStrapi;
  let publicUrl: string;
  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    publicUrl = before().config.get('plugin::end-users-mcp.publicUrl') as string;
  });
  afterEach(() => {
    process.env.NODE_ENV = env;
    before().config.set('plugin::end-users-mcp.publicUrl', publicUrl);
  });

  it('without an https PUBLIC_URL: every connector route is 503, and an error is logged once', async () => {
    const error = jest.spyOn(getStrapi().log, 'error').mockImplementation(() => getStrapi().log);
    try {
      getStrapi().config.set('plugin::end-users-mcp.publicUrl', '');
      for (const [method, path] of ROUTES) {
        const res = await call(method, path);
        expect([path, res.status]).toEqual([path, 503]);
        expect(res.body.error).toBe('temporarily_unavailable');
      }
      expect(error.mock.calls.filter(([m]) => String(m).includes('PUBLIC_URL'))).toHaveLength(1);
      // The rest of the API still answers
      expect((await request().get('/api/me')).status).not.toBe(503);
    } finally {
      error.mockRestore();
    }
  });

  it('an http PUBLIC_URL is not enough', async () => {
    getStrapi().config.set('plugin::end-users-mcp.publicUrl', 'http://api.nokaru.app');
    expect((await request().get('/.well-known/oauth-authorization-server')).status).toBe(503);
  });

  it('with an https PUBLIC_URL the connector answers (its Host guard then applies)', async () => {
    getStrapi().config.set('plugin::end-users-mcp.publicUrl', 'https://api.nokaru.app');
    const res = await request().get('/.well-known/oauth-authorization-server').set('Host', 'api.nokaru.app');
    expect(res.status).toBe(200);
    expect(res.body.issuer).toBe('https://api.nokaru.app');
  });
});

it('outside production, an empty PUBLIC_URL is fine (local development and tests)', () => {
  expect(publicUrlReady({ publicUrl: '' } as never, 'development')).toBe(true);
  expect(publicUrlReady({ publicUrl: '' } as never, 'production')).toBe(false);
  expect(publicUrlReady({ publicUrl: 'https://api.nokaru.app' } as never, 'production')).toBe(true);
});

it('matches the connector paths only', () => {
  expect(isConnectorPath('/api/end-users-mcp/mcp')).toBe(true);
  expect(isConnectorPath('/api/me')).toBe(false);
  expect(isConnectorPath('/.well-known/assetlinks.json')).toBe(false);
  expect(isConnectorPath('/api/end-users-mcp%E0%A4%A')).toBe(true);
});
