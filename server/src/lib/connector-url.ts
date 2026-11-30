import { defaultConfig, endpoints, type McpPluginConfig } from '../plugins/end-users-mcp/server/config';
import { publicUrlReady } from '../plugins/end-users-mcp/server/middlewares/require-public-url';

/**
 * The Claude connector's address for `GET /api/app-config` (`connectorUrl`), so the app shows it
 * without a release when it moves. It's the connector's own protected resource
 * (`endpoints().resource`: the public URL's origin + PLUGIN_PATH + `/mcp`), exactly what Claude is
 * given, or **null** while the connector is off:
 * - in production without an https public URL (SEC-055's 503 state);
 * - with no public URL at all (local development). The address is never built from the request's
 *   Host, because app-config is a public, cached answer.
 */
export function connectorUrl(config: Partial<McpPluginConfig> | undefined, nodeEnv: string | undefined = process.env.NODE_ENV): string | null {
  const merged: McpPluginConfig = { ...defaultConfig, ...(config ?? {}) };
  if (!merged.publicUrl || !publicUrlReady(merged, nodeEnv)) return null;
  return endpoints(merged).resource;
}
