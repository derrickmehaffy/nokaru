'use strict';

/**
 * Temporary diagnostics, admin only: `GET /admin-debug/xff` tells how many proxies add themselves
 * to X-Forwarded-For in front of the app, so `PROXY_MAX_IPS` (config/server.ts) can be set from a
 * measurement. It answers counts and flags only: never an address, and it logs nothing.
 *
 * Measure: send one request with ONE fake entry (`X-Forwarded-For: 203.0.113.7`) and an admin
 * token; the proxy hop count is `xffEntries - 1`. Remove this plugin once PROXY_MAX_IPS is set.
 *
 * It is a plugin, not an API, because only plugin and admin routers get the admin authentication
 * (every route under src/api is a Content API route).
 */
const entries = (value) =>
  (Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean).length;

module.exports = {
  register() {},
  bootstrap() {},
  controllers: {
    debug: () => ({
      xff(ctx) {
        const headers = ctx.request.headers;
        ctx.set('Cache-Control', 'no-store');
        ctx.body = {
          xffEntries: entries(headers['x-forwarded-for']),
          // What Koa trusts with the current proxy setting (0 unless PROXY_MAX_IPS is set)
          ipsCount: ctx.request.ips.length,
          hasXRealIp: headers['x-real-ip'] !== undefined,
          hasCfConnectingIp: headers['cf-connecting-ip'] !== undefined,
        };
      },
    }),
  },
  routes: {
    admin: {
      type: 'admin',
      prefix: '/admin-debug',
      routes: [
        {
          method: 'GET',
          path: '/xff',
          handler: 'debug.xff',
          config: { policies: ['admin::isAuthenticatedAdmin'] },
        },
      ],
    },
  },
};
