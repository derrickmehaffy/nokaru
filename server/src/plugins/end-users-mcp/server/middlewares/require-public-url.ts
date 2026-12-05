import { AS_METADATA_PATH, PLUGIN_PATH, PRM_ROOT_PATH, type McpPluginConfig } from '../config';

type Ctx = { path: string; status: number; body: unknown; set(name: string, value: string): void };

/** Whether the connector may answer: anywhere but production, or with an https public URL. */
export const publicUrlReady = (config: McpPluginConfig, env: string | undefined = process.env.NODE_ENV): boolean =>
  env !== 'production' || /^https:\/\//.test(config.publicUrl ?? '');

/** A connector path, as the router would match it: decoded, lower-case, slashes collapsed. */
export const isConnectorPath = (raw: string): boolean => {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Can't be read: refused when it looks like ours (fails closed)
    return /fitness|end-users-mcp|well-known/i.test(raw);
  }
  const p = decoded.toLowerCase().replace(/\/{2,}/g, '/');
  return p === PLUGIN_PATH || p.startsWith(`${PLUGIN_PATH}/`) || p.startsWith(AS_METADATA_PATH) || p.startsWith(PRM_ROOT_PATH);
};

/**
 * SEC-055: in production, the issuer, the resource and the Host/Origin guards all come from
 * `publicUrl`. Without an https one they would follow the request's Host, so every connector route
 * (/mcp, OAuth, discovery) answers 503 instead, with one log line. The rest of the API is untouched,
 * so a missing variable can't take the app down.
 */
export const requirePublicUrl = (getConfig: () => McpPluginConfig, log: { error(message: string): void }) => {
  let logged = false;
  return async (ctx: Ctx, next: () => Promise<void>) => {
    if (!isConnectorPath(ctx.path) || publicUrlReady(getConfig())) return next();
    if (!logged) {
      logged = true;
      log.error('end-users-mcp: the public URL is not an https address, so the Claude connector is off (503). On Strapi Cloud make api.nokaru.app the default domain (CLOUD_APP_URL), or set NOKARU_PUBLIC_URL (docs/ops/mcp-deploy.md).');
    }
    ctx.status = 503;
    ctx.set('Cache-Control', 'no-store');
    ctx.set('Retry-After', '3600');
    ctx.body = { error: 'temporarily_unavailable', error_description: 'This server is not configured for connected apps yet' };
  };
};
