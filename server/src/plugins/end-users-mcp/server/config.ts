/**
 * The plugin's configuration (`config/plugins.ts` → `'end-users-mcp'.config`). Everything has a
 * default; `publicUrl` decides the issuer, the protected resource and the allowed Host/Origin.
 */
export interface McpPluginConfig {
  /** The server's public https address (PUBLIC_URL). Empty in local development and tests. */
  publicUrl: string;
  /** Only client ID metadata documents on these hosts are ever fetched (CIMD SSRF control). */
  allowedClientIdHosts: string[];
  /** Seconds an access token lives. */
  accessTokenTtl: number;
  /** Seconds a refresh token lives (rotating). */
  refreshTokenTtl: number;
  /** Seconds the just-rotated refresh token may be replayed once (a timed-out refresh retried). */
  refreshGraceSeconds: number;
  /** Tool calls per user. */
  rateLimit: { perMinute: number; perDay: number };
  /** Calls per IP to /authorize, /token and /register. */
  oauthRateLimitPerMinute: number;
  /** The one resource scope a token grants (read-only). */
  scope: string;
  /** The name Claude shows for the resource (PRM `resource_name`). */
  resourceName: string;
  /** End-users roles that may connect an app and use its tokens (a Pending user may not). */
  allowedRoles: string[];
}

export const PLUGIN_PATH = '/api/end-users-mcp';
export const MCP_PATH = `${PLUGIN_PATH}/mcp`;
/** RFC 9728 §3.1: the well-known prefix, then the resource's path. */
export const PRM_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;
export const PRM_ROOT_PATH = '/.well-known/oauth-protected-resource';
export const AS_METADATA_PATH = '/.well-known/oauth-authorization-server';

export const defaultConfig: McpPluginConfig = {
  publicUrl: '',
  allowedClientIdHosts: ['claude.ai'],
  accessTokenTtl: 60 * 60,
  refreshTokenTtl: 30 * 24 * 60 * 60,
  refreshGraceSeconds: 60,
  rateLimit: { perMinute: 60, perDay: 2000 },
  oauthRateLimitPerMinute: 30,
  scope: 'nokaru.read',
  resourceName: 'Nokaru',
  allowedRoles: ['Member'],
};

const positive = (value: unknown, name: string) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`end-users-mcp: ${name} must be a positive number`);
};

export function validateConfig(config: McpPluginConfig): void {
  if (config.publicUrl) {
    let url: URL;
    try {
      url = new URL(config.publicUrl);
    } catch {
      throw new Error(`end-users-mcp: publicUrl is not a URL: "${config.publicUrl}"`);
    }
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      throw new Error('end-users-mcp: publicUrl must be https outside localhost');
    }
  }
  if (!Array.isArray(config.allowedClientIdHosts) || config.allowedClientIdHosts.some((h) => typeof h !== 'string' || !h || h.includes('/'))) {
    throw new Error('end-users-mcp: allowedClientIdHosts must be a list of host names');
  }
  positive(config.accessTokenTtl, 'accessTokenTtl');
  positive(config.refreshTokenTtl, 'refreshTokenTtl');
  positive(config.refreshGraceSeconds, 'refreshGraceSeconds');
  positive(config.rateLimit?.perMinute, 'rateLimit.perMinute');
  positive(config.rateLimit?.perDay, 'rateLimit.perDay');
  positive(config.oauthRateLimitPerMinute, 'oauthRateLimitPerMinute');
  if (!Array.isArray(config.allowedRoles) || config.allowedRoles.some((r) => typeof r !== 'string' || !r)) throw new Error('end-users-mcp: allowedRoles must be a list of role names');
  if (typeof config.scope !== 'string' || !/^[\x21\x23-\x5B\x5D-\x7E]+$/.test(config.scope)) throw new Error('end-users-mcp: scope must be one RFC 6749 scope token');
}

/** The issuer, the protected resource (the MCP URL exactly) and the allowed hosts and origins. */
export function endpoints(config: McpPluginConfig, requestOrigin?: string) {
  const origin = config.publicUrl ? new URL(config.publicUrl).origin : (requestOrigin ?? 'http://localhost:1337');
  const host = new URL(origin).host;
  return {
    issuer: origin,
    resource: `${origin}${MCP_PATH}`,
    allowedHosts: config.publicUrl ? [host] : null,
    allowedOrigins: config.publicUrl ? [origin] : null,
  };
}
