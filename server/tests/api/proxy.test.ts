import type { IncomingMessage, ServerResponse } from 'node:http';

import { enforceProxyHops } from '../../src/lib/proxy';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const ADMIN_EMAIL = 'ops.admin@example.test';
const ADMIN_PASSWORD = 'Ops-check-Passw0rd!';

let adminToken: string;

beforeAll(async () => {
  process.env.PROXY_MAX_IPS = '2';
  await setupStrapi();
  const strapi = getStrapi();
  const superAdmin = await strapi.service('admin::role').getSuperAdmin();
  await strapi.service('admin::user').create({
    email: ADMIN_EMAIL,
    firstname: 'Ops',
    lastname: 'Check',
    password: ADMIN_PASSWORD,
    isActive: true,
    roles: [superAdmin.id],
  });
  const login = await request().post('/admin/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  adminToken = login.body.data?.token ?? login.body.data?.accessToken;
  if (!adminToken) throw new Error(`admin login failed: ${login.status} ${JSON.stringify(login.body)}`);
});

afterAll(async () => {
  delete process.env.PROXY_MAX_IPS;
  await teardownStrapi();
});

/** What Strapi's own Koa app reads as the client address for these request headers. */
const requestWith = (headers: Record<string, string>, peer = '10.0.0.9') => {
  const req = { headers, socket: { remoteAddress: peer }, url: '/', method: 'GET' } as unknown as IncomingMessage;
  return getStrapi().server.app.createContext(req, {} as ServerResponse).request;
};

/** What Strapi's own Koa app reads as the client address for this X-Forwarded-For. */
const clientIp = (xff: string, peer = '10.0.0.9') => {
  const app = getStrapi().server.app;
  const req = { headers: { 'x-forwarded-for': xff }, socket: { remoteAddress: peer }, url: '/', method: 'GET' } as unknown as IncomingMessage;
  return app.createContext(req, {} as ServerResponse).request;
};

describe('PROXY_MAX_IPS=2 (this experimental core honours the Strapi 5 proxy options)', () => {
  it('sets Koa proxy trust, the header and the count', () => {
    const app = getStrapi().server.app as unknown as { proxy: boolean; proxyIpHeader: string; maxIpsCount: number };
    expect(app.proxy).toBe(true);
    expect(app.proxyIpHeader).toBe('X-Forwarded-For');
    expect(app.maxIpsCount).toBe(2);
  });

  it('the client IP is the entry the first trusted proxy appended, never one the client wrote', () => {
    // client-written spoof, then the client as the edge saw it, then the second proxy
    expect(clientIp('198.51.100.66, 203.0.113.7, 192.0.2.1').ip).toBe('203.0.113.7');
    expect(clientIp('203.0.113.7, 192.0.2.1').ip).toBe('203.0.113.7');
    expect(clientIp('198.51.100.66, 203.0.113.7, 192.0.2.1').ips).toEqual(['203.0.113.7', '192.0.2.1']);
  });
});

describe('a config override that drops the hop count (as a bare { koa: true } would)', () => {
  it('is spoofable on its own, and enforceProxyHops puts the count back, logged', () => {
    const app = getStrapi().server.app as unknown as { proxy: boolean; maxIpsCount: number; proxyIpHeader: string };
    const before = { maxIpsCount: app.maxIpsCount, proxyIpHeader: app.proxyIpHeader };
    try {
      app.maxIpsCount = 0;
      // What the bug would be: Koa trusts every entry, so the client's own leftmost one wins
      expect(clientIp('198.51.100.66, 203.0.113.7, 192.0.2.1').ip).toBe('198.51.100.66');
      const error = jest.fn();
      enforceProxyHops(app, process.env.PROXY_MAX_IPS, { error });
      expect(app.maxIpsCount).toBe(2);
      expect(error).toHaveBeenCalledTimes(1);
      expect(clientIp('198.51.100.66, 203.0.113.7, 192.0.2.1').ip).toBe('203.0.113.7');
    } finally {
      Object.assign(app, before);
    }
  });

  it('a header the client can send is not trusted: the header is put back to X-Forwarded-For', () => {
    const app = getStrapi().server.app as unknown as { proxy: boolean; maxIpsCount: number; proxyIpHeader: string };
    const before = { maxIpsCount: app.maxIpsCount, proxyIpHeader: app.proxyIpHeader };
    const viaHeader = (headers: Record<string, string>) => requestWith(headers).ip;
    try {
      app.proxyIpHeader = 'X-Client-IP';
      // What the bug would be: the client's own header decides its IP
      expect(viaHeader({ 'x-client-ip': '198.51.100.66', 'x-forwarded-for': '203.0.113.7, 192.0.2.1' })).toBe('198.51.100.66');
      const error = jest.fn();
      enforceProxyHops(app, process.env.PROXY_MAX_IPS, { error });
      expect(app.proxyIpHeader).toBe('X-Forwarded-For');
      expect(error).toHaveBeenCalledTimes(1);
      expect(viaHeader({ 'x-client-ip': '198.51.100.66', 'x-forwarded-for': '203.0.113.7, 192.0.2.1' })).toBe('203.0.113.7');
    } finally {
      Object.assign(app, before);
    }
  });
});

describe('GET /admin-debug/xff', () => {
  it('without a token: 401', async () => {
    expect((await request().get('/admin-debug/xff')).status).toBe(401);
  });

  it('with an end-user (Member) token: 401, it is not a Content API route', async () => {
    const member = await createUser({ role: 'Member' });
    expect((await request().get('/admin-debug/xff').set(as(member.token))).status).toBe(401);
  });

  it('an admin gets counts and flags only: never an address', async () => {
    const res = await request()
      .get('/admin-debug/xff')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Forwarded-For', '203.0.113.7, 192.0.2.1')
      .set('X-Real-IP', '203.0.113.7');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({ xffEntries: 2, ipsCount: 2, hasXRealIp: true, hasCfConnectingIp: false });
    expect(res.text).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
  });

  it('no X-Forwarded-For: 0 entries', async () => {
    const res = await request().get('/admin-debug/xff').set('Authorization', `Bearer ${adminToken}`);
    expect(res.body).toMatchObject({ xffEntries: 0, ipsCount: 0, hasXRealIp: false });
  });
});
