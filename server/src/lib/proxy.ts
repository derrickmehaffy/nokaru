/**
 * `server.proxy` from PROXY_MAX_IPS: how many proxies in front of the app append to
 * X-Forwarded-For. Koa trusts that many trailing entries, so `ctx.request.ip` is the client the
 * nearest trusted proxy saw, and an entry the client wrote itself (the leftmost) is never read.
 * The auth rate limits are per `ctx.request.ip` (SEC-001).
 *
 * - Unset (the default): **1**. Strapi Cloud's edge (Koyeb) appends the connecting address, so the
 *   last entry can't be spoofed. If another proxy (Cloudflare on a custom domain) sits in front,
 *   1 reads that proxy's address instead: rate-limit buckets get coarser, never spoofable.
 * - N (1-10): measured with GET /admin-debug/xff (src/plugins/nokaru-ops).
 * - `off`: no proxy trust (a server reached directly, with no proxy in front).
 */
export type ProxyConfig = { koa: true; ipHeader: 'X-Forwarded-For'; maxIpsCount: number };

export const DEFAULT_PROXY_MAX_IPS = 1;

export function proxyConfig(raw: string | undefined): ProxyConfig | undefined {
  const value = (raw ?? '').trim();
  if (value.toLowerCase() === 'off') return undefined;
  const n = value === '' ? DEFAULT_PROXY_MAX_IPS : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 10) {
    throw new Error(`PROXY_MAX_IPS must be a whole number from 1 to 10 (the proxies in front of the app), or "off"; got "${value}"`);
  }
  return { koa: true, ipHeader: 'X-Forwarded-For', maxIpsCount: n };
}
