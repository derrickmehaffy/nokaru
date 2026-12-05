import strapiPackage from '@strapi/strapi/package.json';

import { buildCommit, buildSource, buildSourceParts } from '../../../lib/build-info';
import type { HealthResponse } from '../../../shared/schemas';

/**
 * GET /api/health: no auth. Dev options' "Test connection" calls it. `commit` is the short SHA
 * the running build is from ("unknown" when the build couldn't tell): the repository is public.
 * `source` is the build's source fingerprint (production-branch.md §3a), read from build-info.json,
 * never computed per request.
 *
 * `?parts=1` adds `sourceParts`, the fingerprint split by folder (scripts/source-fingerprint.mjs
 * `partsOf`), so a host whose `source` differs from the promoted commit's says where, with no build
 * log. Only while NOKARU_HEALTH_PARTS is set (off by default, read per request; Security on #686):
 * otherwise, and without the parameter, the answer keeps exactly its keys. The app's "Test
 * connection" never sends it. Paths of the server's own source folders and their hashes, from
 * build-info.json.
 */
export const healthPartsOn = (env: NodeJS.ProcessEnv = process.env): boolean => /^(1|true|yes|on)$/i.test((env.NOKARU_HEALTH_PARTS ?? '').trim());

export default {
  index(ctx: { body: unknown; query?: Record<string, unknown> }) {
    const body: HealthResponse & { sourceParts?: ReturnType<typeof buildSourceParts> } = {
      ok: true,
      strapiVersion: strapiPackage.version,
      serverTime: new Date().toISOString(),
      commit: buildCommit(strapi.dirs.app.root),
      source: buildSource(strapi.dirs.app.root),
    };
    if (ctx.query?.parts === '1' && healthPartsOn()) body.sourceParts = buildSourceParts(strapi.dirs.app.root);
    ctx.body = body;
  },
};
