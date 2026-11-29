import strapiPackage from '@strapi/strapi/package.json';

import type { HealthResponse } from '../../../shared/schemas';

/** GET /api/health: no auth. Dev options' "Test connection" calls it. */
export default {
  index(ctx: { body: unknown }) {
    const body: HealthResponse = { ok: true, strapiVersion: strapiPackage.version, serverTime: new Date().toISOString() };
    ctx.body = body;
  },
};
