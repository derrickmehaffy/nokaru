import { resourceOf, type McpConnector, type McpPluginConfig } from '../config';
import { bearerChallenge } from './metadata';
import type { AccessGrant } from '../services/tokens';

type Ctx = {
  origin: string;
  status: number;
  body: unknown;
  state: Record<string, unknown>;
  request: { headers: Record<string, string | string[] | undefined> };
  set(name: string, value: string): void;
};

/**
 * The 401 trigger, before the MCP handler: no token, or a bad, expired, revoked or other-audience
 * token, is a 401 with a `WWW-Authenticate` challenge pointing at the metadata (never a 200 with
 * `isError`). A valid token without the scope is a 403 `insufficient_scope`. A valid one is put on
 * `ctx.state.mcpGrant`.
 */
export const bearerGate =
  (getConfig: () => McpPluginConfig, verify: (raw: string, resource: string) => Promise<AccessGrant | null>, connector: McpConnector = 'main') =>
  async (ctx: Ctx, next: () => Promise<void>) => {
    const config = getConfig();
    const header = ctx.request.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/.exec(header.trim()) : null;
    if (!match) {
      ctx.set('WWW-Authenticate', bearerChallenge(config, ctx.origin, header === undefined ? undefined : 'invalid_token', connector));
      ctx.status = 401;
      ctx.body = { error: header === undefined ? 'unauthorized' : 'invalid_token' };
      return;
    }
    // A token is bound to the connector it was issued for: the other connector's is unknown here
    const grant = await verify(match[1], resourceOf(config, connector, ctx.origin));
    if (!grant) {
      ctx.set('WWW-Authenticate', bearerChallenge(config, ctx.origin, 'invalid_token', connector));
      ctx.status = 401;
      ctx.body = { error: 'invalid_token' };
      return;
    }
    if (!grant.scope.includes(config.scope)) {
      ctx.set('WWW-Authenticate', bearerChallenge(config, ctx.origin, 'insufficient_scope', connector));
      ctx.status = 403;
      ctx.body = { error: 'insufficient_scope' };
      return;
    }
    ctx.state.mcpGrant = grant;
    await next();
  };
