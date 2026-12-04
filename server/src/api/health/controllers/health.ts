import strapiPackage from '@strapi/strapi/package.json';

import { buildCommit, buildSource } from '../../../lib/build-info';
import type { HealthResponse } from '../../../shared/schemas';

/**
 * GET /api/health: no auth. Dev options' "Test connection" calls it. `commit` is the short SHA
 * the running build is from ("unknown" when the build couldn't tell): the repository is public.
 * `source` is the build's source fingerprint (production-branch.md §3a), read from build-info.json,
 * never computed per request.
 */
export default {
  index(ctx: { body: unknown }) {
    const body: HealthResponse = {
      ok: true,
      strapiVersion: strapiPackage.version,
      serverTime: new Date().toISOString(),
      commit: buildCommit(strapi.dirs.app.root),
      source: buildSource(strapi.dirs.app.root),
    };
    ctx.body = body;
  },
};
