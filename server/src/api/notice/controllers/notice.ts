import { createHash } from 'node:crypto';

import { MAX_UNENDED, NOTICE_FIELDS, NOTICE_UID, toNotice, type NoticeRow } from '../../../lib/notices';

type Ctx = {
  request: { headers: Record<string, string | string[] | undefined> };
  status: number;
  body: unknown;
  set(field: string, value: string): void;
};

/**
 * GET /api/notices: every active notice, the same for every signed-in caller (nothing per user is
 * read or stored). Newest startsAt first, at most 20. `private, max-age=300` with an ETag over the
 * notices (not serverTime), so a repeat read is a 304.
 */
export default {
  async list(ctx: Ctx) {
    const now = new Date();
    const rows = (await strapi.db.query(NOTICE_UID).findMany({
      select: [...NOTICE_FIELDS],
      where: { startsAt: { $lte: now }, $or: [{ endsAt: null }, { endsAt: { $gt: now } }] },
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
      limit: MAX_UNENDED,
    })) as NoticeRow[];
    const data = rows.map(toNotice);
    const etag = `"${createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 32)}"`;
    ctx.set('Cache-Control', 'private, max-age=300');
    ctx.set('ETag', etag);
    if (ctx.request.headers['if-none-match'] === etag) {
      ctx.status = 304;
      ctx.body = null;
      return;
    }
    ctx.body = { data, serverTime: now.toISOString() };
  },
};
