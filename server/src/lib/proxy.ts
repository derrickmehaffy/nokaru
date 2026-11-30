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
export type ProxyConfig = { koa: true; ipHeader: typeof PROXY_IP_HEADER; maxIpsCount: number };

export const DEFAULT_PROXY_MAX_IPS = 1;

/** The header our edge appends the client address to; the only one trusted. */
export const PROXY_IP_HEADER = 'X-Forwarded-For';

export function proxyConfig(raw: string | undefined): ProxyConfig | undefined {
  const value = (raw ?? '').trim();
  if (value.toLowerCase() === 'off') return undefined;
  const n = value === '' ? DEFAULT_PROXY_MAX_IPS : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 10) {
    throw new Error(`PROXY_MAX_IPS must be a whole number from 1 to 10 (the proxies in front of the app), or "off"; got "${value}"`);
  }
  return { koa: true, ipHeader: PROXY_IP_HEADER, maxIpsCount: n };
}

/** The parts of the Koa app the proxy trust lives on. */
export type ProxyApp = { proxy: boolean; maxIpsCount: number; proxyIpHeader: string };

/**
 * Enforces the hop count on the running Koa app, at boot (PM, after #197). Strapi Cloud's build
 * replaces `config/env/production/server` with `proxy: { koa: true }`. Strapi deep-merges that, so
 * today our `maxIpsCount` survives (security verified live), but a future override that drops it
 * would make Koa trust **every** X-Forwarded-For entry, and `ctx.ip` would be the leftmost one, which
 * the client writes. So the count is set here from PROXY_MAX_IPS whatever the config ended up as:
 * - proxy trust on: `maxIpsCount` = PROXY_MAX_IPS (default 1); "off" with trust forced on gets 1;
 * - the header is pinned to X-Forwarded-For (security on #200), the one our edge appends to: another
 *   header (one the client can send and no proxy rewrites) would make the count meaningless;
 * - proxy trust off: nothing to enforce.
 * Anything it had to correct is logged as an error (it means a config override changed it).
 */
export function enforceProxyHops(app: ProxyApp, raw: string | undefined, log: { error(message: string): void }): void {
  if (!app.proxy) return;
  if (app.proxyIpHeader !== PROXY_IP_HEADER) {
    log.error(`[proxy] proxy trust is on but the client-IP header was ${JSON.stringify(app.proxyIpHeader)}; set to ${PROXY_IP_HEADER}. Something overrode server.proxy: check the deployed config.`);
    app.proxyIpHeader = PROXY_IP_HEADER;
  }
  const wanted = proxyConfig(raw)?.maxIpsCount ?? DEFAULT_PROXY_MAX_IPS;
  if (app.maxIpsCount !== wanted) {
    log.error(
      `[proxy] proxy trust is on but the hop count was ${app.maxIpsCount || 'unset (every X-Forwarded-For entry trusted, so client IPs could be spoofed)'}; set to ${wanted} from PROXY_MAX_IPS. Something overrode server.proxy: check the deployed config.`
    );
    app.maxIpsCount = wanted;
  }
}
