import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Only a local Strapi is ever proxied: the web app must never talk to production through the proxy.
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * Config by environment (docs/server-proposal.md §1–§2):
 * - WEB_BASE: the path the app is served under (`/` in development, `/app/` in the one-site build);
 * - WEB_HOST: the address the dev or preview server binds to (127.0.0.1; 0.0.0.0 or a LAN IP for a
 *   phone on the home network). The API is still proxied to 127.0.0.1, so Strapi never listens on the LAN;
 * - NOKARU_LOCAL_STRAPI: the local Strapi the proxy forwards /api to (localhost only);
 * - VITE_API_BASE: for a hosted build, the API's origin. Unset: relative /api.
 */
export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, here('.'), ['NOKARU_', 'WEB_', 'VITE_']), ...process.env };
  const strapi = env.NOKARU_LOCAL_STRAPI ?? 'http://127.0.0.1:1337';
  if (!LOCAL.test(strapi)) throw new Error(`NOKARU_LOCAL_STRAPI must be a localhost URL, got ${strapi}`);
  const base = env.WEB_BASE ?? '/';
  if (!/^\/([a-z0-9-]+\/)*$/.test(base)) throw new Error(`WEB_BASE must look like / or /app/, got ${base}`);
  const host = env.WEB_HOST ?? '127.0.0.1';
  const apiBase = (env.VITE_API_BASE ?? '').replace(/\/$/, '');
  if (apiBase && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(apiBase) && !LOCAL.test(apiBase)) throw new Error(`VITE_API_BASE must be an https origin, got ${apiBase}`);

  // A local server trusts http://localhost:<port> as its own origin (not 127.0.0.1 or a LAN IP), so
  // the proxy presents that. Local development only: a hosted build calls the API directly, with CORS.
  const ownOrigin = strapi.replace(/127\.0\.0\.1|\[::1\]/, 'localhost');
  const proxy: Record<string, ProxyOptions> = {
    '/api': {
      target: strapi,
      changeOrigin: true,
      configure: (p) => {
        p.on('proxyReq', (req) => {
          if (req.getHeader('origin')) req.setHeader('origin', ownOrigin);
        });
      },
    },
  };

  /** The built index.html gets a strict CSP (dev keeps Vite's inline preamble, so no CSP there). */
  const csp: Plugin = {
    name: 'nokaru-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: [
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self'",
            "style-src-attr 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "font-src 'self'",
            // Exactly the API: the hosted build's API origin, or this origin's /api proxy locally.
            `connect-src ${apiBase || "'self'"}`,
            "worker-src 'none'",
            "frame-src 'none'",
            "media-src 'none'",
            "manifest-src 'self'",
            "base-uri 'self'",
            "form-action 'none'",
            "object-src 'none'",
          ].join('; '),
        },
        injectTo: 'head-prepend',
      },
    ],
    // The CSP must be the first element in <head> (Security review, 2026-12-17).
    enforce: 'post',
  };

  // Token auth (option A) only for local builds. A hosted build (VITE_API_BASE set) is always cookie
  // auth (option B), and nothing can turn token mode back on for it.
  const tokenAuth = apiBase === '';
  if (!tokenAuth && env.NOKARU_TOKEN_AUTH === '1') throw new Error('Token auth is for local builds only; a build with VITE_API_BASE uses the cookie session.');

  return {
    base: command === 'build' ? base : '/',
    define: { __NOKARU_TOKEN_AUTH__: JSON.stringify(tokenAuth) },
    plugins: [react(), csp],
    resolve: {
      alias: {
        // The app's own models (trend, exercise library, muscles), straight from the server's shared folder.
        '@nokaru/shared': here('../server/src/shared'),
        // server/src/shared imports zod; resolve it from this package, not server/node_modules.
        zod: here('./node_modules/zod'),
      },
    },
    server: { host, proxy },
    preview: { host, proxy },
    build: {
      sourcemap: false,
      // Split vendor code so the app's own chunks stay small and cache well.
      rolldownOptions: {
        output: {
          advancedChunks: {
            groups: [
              { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
              { name: 'tanstack', test: /node_modules[\\/]@tanstack[\\/]/ },
              { name: 'zod', test: /node_modules[\\/]zod[\\/]/ },
            ],
          },
        },
      },
    },
  };
});
