/**
 * `server.proxy` from PROXY_MAX_IPS: the number of proxies in front of the app that append to
 * X-Forwarded-For (Strapi Cloud's edge, plus Cloudflare on a custom domain). Unset (the default):
 * no proxy trust, as before, so `ctx.request.ip` is the socket's peer. Set to N: Koa trusts the
 * last N entries, so `ctx.request.ip` is the client the first proxy saw and a client-written entry
 * is never read. The auth rate limits are per `ctx.request.ip`.
 *
 * Measured, not guessed: see src/plugins/nokaru-ops (GET /admin-debug/xff).
 */
export type ProxyConfig = { koa: true; ipHeader: 'X-Forwarded-For'; maxIpsCount: number };

export function proxyConfig(raw: string | undefined): ProxyConfig | undefined {
  const value = (raw ?? '').trim();
  if (value === '') return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 10) {
    throw new Error(`PROXY_MAX_IPS must be a whole number from 1 to 10 (the proxies in front of the app); got "${value}"`);
  }
  return { koa: true, ipHeader: 'X-Forwarded-For', maxIpsCount: n };
}
