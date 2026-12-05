import { AS_METADATA_PATH, GYM_PRM_PATH, PRM_PATH, PRM_ROOT_PATH, type McpPluginConfig } from '../config';
import { hostOriginGuard } from '../lib/guards';
import { authorizationServerMetadata, protectedResourceMetadata } from '../lib/metadata';

type Ctx = {
  method: string;
  path: string;
  origin: string;
  type: string;
  status: number;
  body: unknown;
  request: { headers: Record<string, string | string[] | undefined> };
  set(name: string, value: string): void;
};

const DOCUMENTS: Record<string, (config: McpPluginConfig, origin: string) => unknown> = {
  [PRM_PATH]: protectedResourceMetadata,
  [PRM_ROOT_PATH]: protectedResourceMetadata,
  // The gym connector's own resource (mcp-live-gym.md §7)
  [GYM_PRM_PATH]: (config, origin) => protectedResourceMetadata(config, origin, 'gym'),
  [AS_METADATA_PATH]: authorizationServerMetadata,
};

/**
 * Serves the discovery documents at the site root (content routes always sit under /api):
 * - the protected-resource metadata, at the path-suffixed form (RFC 9728) and the root form, and the
 *   gym connector's at its own path-suffixed form;
 * - the authorization-server metadata (RFC 8414).
 * Host/Origin guarded like every plugin route. Other paths pass through.
 */
export const wellKnown = (getConfig: () => McpPluginConfig) => {
  const guard = hostOriginGuard(getConfig);
  return async (ctx: Ctx, next: () => Promise<void>) => {
    const build = DOCUMENTS[ctx.path];
    if (!build || (ctx.method !== 'GET' && ctx.method !== 'HEAD')) {
      await next();
      return;
    }
    await guard(ctx, async () => {
      ctx.status = 200;
      ctx.type = 'application/json';
      ctx.set('Cache-Control', 'public, max-age=300');
      ctx.body = build(getConfig(), ctx.origin);
    });
  };
};
