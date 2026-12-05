import { RANGES, type Range } from '../services/stats';

type Ctx = { query: Record<string, unknown>; status: number; body: unknown };

export default () => ({
  /** GET /stats?range=4w|12w|26w (default 12w): anonymous aggregates, nothing per user. */
  async get(ctx: Ctx) {
    const range = ctx.query.range ?? '12w';
    if (typeof range !== 'string' || !Object.hasOwn(RANGES, range)) {
      ctx.status = 400;
      ctx.body = { data: null, error: { status: 400, name: 'ValidationError', message: `range must be one of ${Object.keys(RANGES).join(', ')}` } };
      return;
    }
    ctx.body = { data: await strapi.plugin('nokaru-admin').service('stats').get(range as Range) };
  },
});
