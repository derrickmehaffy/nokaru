import { COPY } from './lib/copy';

/**
 * The plugin's configuration (`config/plugins.ts` → `'end-users-mcp'.config`). Everything has a
 * default; `publicUrl` decides the issuer, the protected resource and the allowed Host/Origin.
 */
export interface McpPluginConfig {
  /** The server's public https address (NOKARU_PUBLIC_URL, else CLOUD_APP_URL, else PUBLIC_URL). Empty in local development and tests. */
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
  /**
   * MCP writes per UTC day (M7b, mcp-write.md §5): per grant, and per user across all their grants.
   * Every write attempt counts; one refused by the cap doesn't.
   */
  writeCaps: { perGrantPerDay: number; perUserPerDay: number };
  /** Calls per IP to /authorize, /token and /register. */
  oauthRateLimitPerMinute: number;
  /** Sign-in attempts per IP and email on the authorize page (callNative skips Better Auth's router limit). */
  signInRateLimitPerMinute: number;
  /** The base resource scope every token grants (read-only). */
  scope: string;
  /**
   * The write scope (M7b, for example `nokaru.write`), or empty for a read-only connector. A client
   * may ask for it; the consent screen then offers `write` levels, and it is granted only when the
   * user picked at least one. Write tools need it (registry.ts).
   */
  writeScope: string;
  /**
   * More resource scopes a client may ask for (for example `nokaru.write`). Empty today: adding
   * one is a config change, but the consent screen must offer it as an opt-in first.
   */
  extraScopes: string[];
  /** The name Claude shows for the resource (PRM `resource_name`). */
  resourceName: string;
  /** HTTPS redirect hosts a registered (DCR) client may use, besides loopback. */
  allowedRedirectHosts: string[];
  /** End-users roles that may connect an app and use its tokens (a Pending user may not). */
  allowedRoles: string[];
  /** Seconds an authorization code lives. */
  codeTtl: number;
  /** Days an unused registered (DCR) client is kept. */
  dcrExpiryDays: number;
  /** Client ID metadata document fetching. */
  cimd: { timeoutMs: number; maxBytes: number; minCacheSeconds: number; maxCacheSeconds: number };
  /** Overrides of the authorize pages' text, by copy key (lib/copy.ts). */
  copy: Record<string, string>;
  /** The consumer health privacy policy, linked from the consent screen (https only; empty: no link). */
  privacyPolicyUrl: string;
}

/** Where the connector's routes are served (routes/index.ts sets the matching `prefix`). */
export const PLUGIN_PATH = '/api/fitness';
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
  writeCaps: { perGrantPerDay: 50, perUserPerDay: 100 },
  oauthRateLimitPerMinute: 30,
  signInRateLimitPerMinute: 5,
  scope: 'nokaru.read',
  writeScope: '',
  extraScopes: [],
  resourceName: 'Nokaru',
  allowedRedirectHosts: ['claude.ai', 'claude.com'],
  allowedRoles: ['Member'],
  codeTtl: 60,
  dcrExpiryDays: 30,
  cimd: { timeoutMs: 2000, maxBytes: 5 * 1024, minCacheSeconds: 5 * 60, maxCacheSeconds: 24 * 60 * 60 },
  copy: {},
  privacyPolicyUrl: '',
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
  positive(config.writeCaps?.perGrantPerDay, 'writeCaps.perGrantPerDay');
  positive(config.writeCaps?.perUserPerDay, 'writeCaps.perUserPerDay');
  positive(config.oauthRateLimitPerMinute, 'oauthRateLimitPerMinute');
  positive(config.signInRateLimitPerMinute, 'signInRateLimitPerMinute');
  for (const [name, list] of [['allowedRedirectHosts', config.allowedRedirectHosts], ['allowedRoles', config.allowedRoles]] as const) {
    if (!Array.isArray(list) || list.some((h) => typeof h !== 'string' || !h)) throw new Error(`end-users-mcp: ${name} must be a list of names`);
  }
  positive(config.codeTtl, 'codeTtl');
  positive(config.dcrExpiryDays, 'dcrExpiryDays');
  for (const key of ['timeoutMs', 'maxBytes', 'minCacheSeconds', 'maxCacheSeconds'] as const) positive(config.cimd?.[key], `cimd.${key}`);
  const token = (v: unknown) => typeof v === 'string' && /^[\x21\x23-\x5B\x5D-\x7E]+$/.test(v) && v !== 'offline_access';
  if (!token(config.scope)) throw new Error('end-users-mcp: scope must be one RFC 6749 scope token');
  if (typeof config.writeScope !== 'string' || (config.writeScope !== '' && (!token(config.writeScope) || config.writeScope === config.scope))) {
    throw new Error('end-users-mcp: writeScope must be empty or one scope token other than scope');
  }
  if (!Array.isArray(config.extraScopes) || !config.extraScopes.every(token)) throw new Error('end-users-mcp: extraScopes must be scope tokens');
  // SEC-035: the consent screen offers no opt-in for another scope yet, so none can be configured
  if (config.extraScopes.length > 0) throw new Error('end-users-mcp: extraScopes must stay empty until the consent screen offers each as an opt-in');
  if (!config.copy || typeof config.copy !== 'object' || Object.entries(config.copy).some(([k, v]) => !(k in COPY) || typeof v !== 'string' || v.length > 2000)) {
    throw new Error('end-users-mcp: copy overrides must be known copy keys with text');
  }
  if (config.privacyPolicyUrl && !/^https:\/\//.test(config.privacyPolicyUrl)) throw new Error('end-users-mcp: privacyPolicyUrl must be https');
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

/** Every resource scope the server grants: the base one first. */
export const allScopes = (config: McpPluginConfig): string[] => [...new Set([config.scope, ...(config.writeScope ? [config.writeScope] : []), ...(config.extraScopes ?? [])])];
