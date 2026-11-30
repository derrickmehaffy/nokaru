/**
 * GET /api/app-config: what every app build reads, signed in or not. The same for everyone, so
 * `public, max-age=300` (src/middlewares/cache-control.ts lets this route keep it) and no cookie.
 */
export default {
  async find(ctx: { body: unknown }) {
    const row = (await strapi.db.query('api::app-config.app-config').findOne({ select: ['minVersionCode'] })) as { minVersionCode?: number | null } | null;
    const min = row?.minVersionCode;
    ctx.body = { minVersionCode: typeof min === 'number' ? min : null };
  },
};
