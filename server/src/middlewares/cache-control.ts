import type { Core } from '@strapi/strapi';

/** The public recipe library's read routes: GET /api/recipes and GET /api/recipes/:id. */
const RECIPE_READ = /^\/api\/recipes(\/[^/]+)?\/?$/i;
/** GET /api/app-config: the same for everyone, signed in or not (docs/contracts/notices.md). */
const APP_CONFIG = /^\/api\/app-config\/?$/i;

type Ctx = {
  method: string;
  path: string;
  status: number;
  request: { headers: Record<string, string | string[] | undefined> };
  response: { get(field: string): string };
  set(field: string, value: string): void;
  vary(field: string): void;
};

/**
 * HTTP caching for the API, in one place:
 * - an **anonymous 200 GET** of the recipe library (generic seed content, the same for everyone)
 *   may be kept by any cache: `public, max-age=300`, `Vary: Authorization`;
 * - **GET /api/app-config** (one number, the same for everyone): `public, max-age=300`, signed in
 *   or not;
 * - **everything else under /api** (a signed-in request, an error, a write, every per-user route)
 *   is `private, no-store`, unless the controller already chose a private policy of its own (the
 *   photo thumbnail's `private, max-age=86400`). Nothing per-user is ever publicly cacheable.
 * It sits outside strapi::errors, so an error answer (400, 500) gets `private, no-store` too.
 */
export default (_config: unknown, _ctx: { strapi: Core.Strapi }) => async (ctx: Ctx, next: () => Promise<void>) => {
  let threw = false;
  try {
    await next();
  } catch (error) {
    threw = true;
    throw error;
  } finally {
    // SEC-037: every answer, an error's included, gets its policy here. strapi::errors (inside this
    // middleware) turns a thrown error into a response first; anything that still escapes is marked too
    if (ctx.path.toLowerCase().startsWith('/api/')) apply(ctx, threw);
  }
};

function apply(ctx: Ctx, threw: boolean) {
  const anonymous = ctx.request.headers.authorization === undefined && ctx.request.headers.cookie === undefined;
  if (!threw && ctx.method === 'GET' && ctx.status === 200 && APP_CONFIG.test(ctx.path)) {
    // Nothing in it depends on who asks, so any cache may keep it, whoever asked
    ctx.set('Cache-Control', 'public, max-age=300');
    return;
  }
  if (!threw && ctx.method === 'GET' && ctx.status === 200 && anonymous && RECIPE_READ.test(ctx.path)) {
    ctx.set('Cache-Control', 'public, max-age=300');
    ctx.vary('Authorization');
    return;
  }
  const chosen = ctx.response.get('Cache-Control');
  if (threw || ctx.status >= 400 || !chosen || /\bpublic\b/i.test(chosen)) ctx.set('Cache-Control', 'private, no-store');
  if (RECIPE_READ.test(ctx.path)) ctx.vary('Authorization');
}
