import { MCP_PATH } from '../config';

/** The largest MCP request body accepted (SEC-030): tool arguments are small. */
export const MCP_BODY_LIMIT = 64 * 1024;

type Ctx = { method: string; path: string; status: number; body: unknown; type: string; request: { headers: Record<string, string | string[] | undefined> } };

/**
 * Runs before Strapi's body parser (registered from the plugin's register): a POST to the MCP
 * endpoint must declare its length, at most 64 KB, so an oversized body is refused before it is
 * read or parsed.
 */
export const mcpBodyLimit = () => async (ctx: Ctx, next: () => Promise<void>) => {
  if (ctx.method !== 'POST' || ctx.path !== MCP_PATH) return next();
  const length = Number(ctx.request.headers['content-length']);
  if (!Number.isFinite(length) || ctx.request.headers['content-length'] === undefined) {
    ctx.status = 411;
    ctx.type = 'application/json';
    ctx.body = { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Content-Length is required' } };
    return;
  }
  if (length > MCP_BODY_LIMIT) {
    ctx.status = 413;
    ctx.type = 'application/json';
    ctx.body = { jsonrpc: '2.0', id: null, error: { code: -32600, message: `Request body over ${MCP_BODY_LIMIT} bytes` } };
    return;
  }
  return next();
};
