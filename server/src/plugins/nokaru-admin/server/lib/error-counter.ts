/**
 * Server errors (5xx) since boot, in memory: keyed by status, method and the **route pattern**
 * (`/api/meal-entries/:id`), never the URL itself, so no id, query or body is kept. It resets on
 * deploy; there's no table. At most 200 distinct keys (more go into one "other" bucket).
 */
const MAX_KEYS = 200;
// On a global key: Strapi runs the compiled copy of this file and a test may load another
const registry = globalThis as unknown as Record<symbol, { counts: Map<string, number>; since: Date } | undefined>;
const state = (registry[Symbol.for('nokaru.errorCounter')] ??= { counts: new Map(), since: new Date() });
const { counts, since } = state;

export const recordError = (status: number, method: string, pattern: string | undefined) => {
  const key = `${status} ${method} ${pattern ?? '(no route)'}`;
  const slot = counts.has(key) || counts.size < MAX_KEYS ? key : 'other';
  counts.set(slot, (counts.get(slot) ?? 0) + 1);
};

export const errorCounts = () => {
  const byRoute = [...counts].map(([key, count]) => {
    if (key === 'other') return { status: 0, method: '', route: 'other', count };
    const [status, method, ...rest] = key.split(' ');
    return { status: Number(status), method, route: rest.join(' '), count };
  });
  byRoute.sort((a, b) => b.count - a.count);
  return { since: since.toISOString(), total: byRoute.reduce((n, r) => n + r.count, 0), byRoute };
};

export const resetErrorCounts = () => counts.clear();

type Ctx = { status: number; method: string; _matchedRoute?: string };

/** Koa middleware: counts a 5xx answer (or a throw that becomes one) by its route pattern. */
export const errorCounter = () => async (ctx: Ctx, next: () => Promise<unknown>) => {
  try {
    await next();
  } catch (error) {
    // A thrown error with a 4xx status is a refusal, not a server error
    const status = (error as { status?: number })?.status;
    if (!(typeof status === 'number' && status < 500)) recordError(typeof status === 'number' ? status : 500, ctx.method, ctx._matchedRoute);
    throw error;
  }
  if (ctx.status >= 500) recordError(ctx.status, ctx.method, ctx._matchedRoute);
};
