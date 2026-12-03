import { CONNECTOR_PATHS } from '../config';

const MCP_PATHS = Object.values(CONNECTOR_PATHS).map((p) => p.toLowerCase());

/** The largest MCP request body accepted (SEC-030): tool arguments are small. */
export const MCP_BODY_LIMIT = 64 * 1024;

type Ctx = { method: string; path: string; status: number; body: unknown; type: string; request: { headers: Record<string, string | string[] | undefined> } };

/**
 * Runs before Strapi's body parser (registered from the plugin's register): a POST to the MCP
 * endpoint (matched the way the router matches it) must be uncompressed and declare its length, at
 * most 64 KB, so an oversized body is refused before it is read or parsed.
 */
/** The path as a router could match it: decoded, `//` and `/./` collapsed, trailing slashes and case ignored. */
const routed = (path: string) => {
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // undecodable: compared as it is
  }
  return decoded.toLowerCase().replace(/\/\.(?=\/|$)/g, '').replace(/\/{2,}/g, '/').replace(/\/+$/, '');
};

/** Refuses a body the MCP endpoint never takes. Answers true when it answered. */
function refuse(ctx: Ctx): boolean {
  const answer = (status: number, message: string) => {
    ctx.status = status;
    ctx.type = 'application/json';
    ctx.body = { jsonrpc: '2.0', id: null, error: { code: -32600, message } };
    return true;
  };
  // A compressed body would be inflated by the parser past the cap: identity only
  const encoding = String(ctx.request.headers['content-encoding'] ?? 'identity').trim().toLowerCase();
  if (encoding !== 'identity') return answer(415, 'Content-Encoding is not supported');
  // JSON only: another media type could reach the handler parsed differently (SEC-033)
  const type = String(ctx.request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return answer(415, 'Content-Type must be application/json');
  const declared = ctx.request.headers['content-length'];
  const length = Number(declared);
  if (declared === undefined || !Number.isFinite(length)) return answer(411, 'Content-Length is required');
  if (length > MCP_BODY_LIMIT) return answer(413, `Request body over ${MCP_BODY_LIMIT} bytes`);
  return false;
}

/**
 * Runs before Strapi's body parser (registered from the plugin's register): a POST to the MCP
 * endpoint (matched the way a router could match it) must be uncompressed JSON and declare its
 * length, at most 64 KB, so an oversized body is refused before it is read or parsed.
 */
export const mcpBodyLimit = () => async (ctx: Ctx, next: () => Promise<void>) => {
  if (ctx.method !== 'POST' || !MCP_PATHS.includes(routed(ctx.path))) return next();
  if (refuse(ctx)) return;
  return next();
};

/**
 * The same checks as a route middleware on POST /mcp itself (SEC-034): whatever path spelling
 * reached the route, the body rules hold (after parsing, still before the handler).
 */
export const mcpBodyRoute = () => async (ctx: Ctx, next: () => Promise<void>) => {
  if (refuse(ctx)) return;
  return next();
};
