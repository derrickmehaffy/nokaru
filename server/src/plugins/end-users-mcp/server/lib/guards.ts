import type { McpPluginConfig } from '../config';

type Ctx = {
  request: { headers: Record<string, string | string[] | undefined> };
  status: number;
  body: unknown;
  set(name: string, value: string): void;
};

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const hostname = (host: string) => (host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]).toLowerCase();

/**
 * Host and Origin checks for every plugin route, before anything else (DNS rebinding, and the
 * MCP spec's "MUST validate Origin"):
 * - Host must be the public host (with no publicUrl configured: a local host, any port);
 * - a present Origin must be the public origin (no publicUrl: a local origin). A request with no
 *   Origin (Claude calls server to server) passes. A refusal is 403.
 */
export const hostOriginGuard = (getConfig: () => McpPluginConfig) => async (ctx: Ctx, next: () => Promise<void>) => {
  const config = getConfig();
  const host = String(ctx.request.headers.host ?? '');
  const origin = ctx.request.headers.origin;
  let hostOk: boolean;
  let originOk: boolean;
  if (config.publicUrl) {
    const pub = new URL(config.publicUrl);
    hostOk = host.toLowerCase() === pub.host.toLowerCase();
    originOk = origin === undefined || origin === pub.origin;
  } else {
    hostOk = LOCAL_HOSTS.has(hostname(host));
    originOk = origin === undefined || (typeof origin === 'string' && (() => {
      try {
        return LOCAL_HOSTS.has(new URL(origin).hostname === '::1' ? '[::1]' : new URL(origin).hostname);
      } catch {
        return false;
      }
    })());
  }
  if (!hostOk || !originOk) {
    ctx.status = 403;
    ctx.body = { error: 'forbidden', error_description: hostOk ? 'Origin not allowed' : 'Host not allowed' };
    return;
  }
  await next();
};
