import type { Core } from '@strapi/strapi';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';

import { createRateLimiter } from '../lib/rate-limit';
import { pluginConfig } from '../routes';
import type { AccessGrant } from '../services/tokens';

declare const strapi: Core.Strapi;

type Ctx = {
  req: import('node:http').IncomingMessage & { auth?: unknown };
  res: import('node:http').ServerResponse;
  request: { body?: unknown };
  state: { mcpGrant?: AccessGrant };
  status: number;
  body: unknown;
  respond?: boolean;
  set(name: string, value: string): void;
};

/** Per-user limits: Anthropic's egress shares addresses, so the user is the key. */
const limits = new Map<string, ReturnType<typeof createRateLimiter>>();
const limiter = (name: 'minute' | 'day', max: number, windowMs: number) => {
  const key = `${name}:${max}`;
  let found = limits.get(key);
  if (!found) {
    found = createRateLimiter({ max, windowMs });
    limits.set(key, found);
  }
  return found;
};

let handler: ReturnType<typeof toNodeHandler> | undefined;
const mcpHandler = () => {
  handler ??= toNodeHandler(
    // One factory for both eras: 2026-07-28 and the default stateless legacy fallback (never 'reject')
    createMcpHandler(({ authInfo }) => strapi.plugin('end-users-mcp').service('registry').serverFor((authInfo?.extra as { grant: AccessGrant }).grant)),
    { onerror: (error) => strapi.log.error(`[end-users-mcp] handler error: ${error.name}`) }
  );
  return handler;
};

/** The MCP endpoint, behind the Host/Origin guard and the bearer gate. GET and DELETE are never served. */
export default () => ({
  async post(ctx: Ctx) {
    const grant = ctx.state.mcpGrant as AccessGrant;
    // SEC-029: one message per request, so the per-user limit counts every call (Claude never batches)
    if (Array.isArray(ctx.request.body)) {
      ctx.status = 400;
      ctx.body = { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batch requests are not supported' } };
      return;
    }
    const { perMinute, perDay } = pluginConfig().rateLimit;
    for (const verdict of [limiter('minute', perMinute, 60_000).consume(String(grant.userId)), limiter('day', perDay, 86_400_000).consume(String(grant.userId))]) {
      if (!verdict.ok) {
        ctx.set('Retry-After', String(verdict.retryAfter));
        ctx.status = 429;
        ctx.body = { error: 'rate_limited', error_description: 'Too many calls. Try again later.' };
        return;
      }
    }
    ctx.req.auth = { token: 'verified', clientId: grant.clientId, scopes: grant.scope, extra: { grant } };
    ctx.respond = false;
    await mcpHandler()(ctx.req as never, ctx.res, ctx.request.body);
  },
  async notAllowed(ctx: Ctx) {
    ctx.set('Allow', 'POST');
    ctx.status = 405;
    ctx.body = { error: 'method_not_allowed' };
  },
});
