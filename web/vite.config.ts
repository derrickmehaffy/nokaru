import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Only a local Strapi is ever proxied: the prototype must never talk to production.
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, here('.'), 'NOKARU_');
  const strapi = env.NOKARU_LOCAL_STRAPI ?? 'http://127.0.0.1:1337';
  if (!LOCAL.test(strapi)) throw new Error(`NOKARU_LOCAL_STRAPI must be a localhost URL, got ${strapi}`);
  // A local server trusts http://localhost:<port> as its own origin (not 127.0.0.1), so present that.
  const ownOrigin = strapi.replace(/127\.0\.0\.1|\[::1\]/, 'localhost');
  return {
    plugins: [react()],
    resolve: {
      alias: {
        // The app's own models (trend, exercise library, muscles), straight from the server's shared folder.
        '@nokaru/shared': here('../server/src/shared'),
        // server/src/shared imports zod; resolve it from this package, not server/node_modules.
        zod: here('./node_modules/zod'),
      },
    },
    server: {
      host: '127.0.0.1',
      // Same-origin in dev: the browser calls /api on the Vite port and Vite forwards it, so no CORS change.
      proxy: {
        '/api': {
          target: strapi,
          changeOrigin: true,
          // Local dev only: present the request as the server's own origin, so Better Auth's origin
          // check passes without adding the Vite port to TRUSTED_ORIGINS. The real web app is
          // same-origin with its server (docs/server-proposal.md) and needs none of this.
          configure: (proxy) => {
            proxy.on('proxyReq', (req) => {
              if (req.getHeader('origin')) req.setHeader('origin', ownOrigin);
            });
          },
        },
      },
    },
    preview: { host: '127.0.0.1' },
    build: { sourcemap: false },
  };
});
