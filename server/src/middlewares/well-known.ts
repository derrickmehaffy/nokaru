import type { Core } from '@strapi/strapi';

/** The Digital Asset Links statement for the app, from ANDROID_APP_ID and ANDROID_CERT_SHA256. */
export const assetLinks = () => [
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: process.env.ANDROID_APP_ID || 'dev.rioku.nokaru',
      sha256_cert_fingerprints: (process.env.ANDROID_CERT_SHA256 ?? '')
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean),
    },
  },
];

/**
 * Global middleware serving `GET` (and `HEAD`) `/.well-known/assetlinks.json` at the site root, for Android App
 * Links (the verify-email and reset-password links open the app). Content API routes always sit
 * under /api, so this can't be a route. Fingerprints are the SHA-256 of the signing certificates,
 * comma-separated (debug and release).
 */
export default (_config: unknown, _ctx: { strapi: Core.Strapi }) => {
  return async (
    ctx: { method: string; path: string; type: string; body: unknown; set(k: string, v: string): void },
    next: () => Promise<void>
  ) => {
    if ((ctx.method === 'GET' || ctx.method === 'HEAD') && ctx.path === '/.well-known/assetlinks.json') {
      ctx.type = 'application/json';
      ctx.set('Cache-Control', 'public, max-age=3600');
      ctx.body = assetLinks();
      return;
    }
    await next();
  };
};
