import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

describe('CORS allows only known origins', () => {
  it('a foreign Origin gets no Access-Control-Allow-Origin, on a request and a preflight', async () => {
    const get = await request().get('/api/health').set('Origin', 'https://evil.example.test');
    expect(get.status).toBe(200);
    expect(get.headers['access-control-allow-origin']).toBeUndefined();

    const preflight = await request()
      .options('/api/meal-entries')
      .set('Origin', 'https://evil.example.test')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('a local development origin is allowed outside production', async () => {
    const res = await request().get('/api/health').set('Origin', 'http://localhost:8081');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:8081');
  });

  it('a request without Origin (the app) is unaffected', async () => {
    const res = await request().get('/api/health');
    expect(res.status).toBe(200);
  });
});

describe('proxy trust is off by default (PROXY_MAX_IPS unset)', () => {
  it('Koa trusts no X-Forwarded-For', () => {
    expect(process.env.PROXY_MAX_IPS).toBeUndefined();
    expect(getStrapi().config.get('server.proxy.koa')).toBeFalsy();
    expect((getStrapi().server.app as unknown as { proxy: boolean }).proxy).toBe(false);
  });
});
