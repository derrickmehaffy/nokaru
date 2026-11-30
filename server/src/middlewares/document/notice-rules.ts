import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { MAX_UNENDED, NOTICE_UID, noticeProblem } from '../../lib/notices';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };

/**
 * Document Service middleware: every notice write (the admin's Content Manager included) meets the
 * contract's rules, the same as the app's zod: title 1–80 and body 1–1,000 (trimmed), a known kind,
 * an https link of at most 512 characters, startsAt before endsAt, minVersionCode not above
 * maxVersionCode. And at most 20 notices that haven't ended, so the answer (at most 20) always holds
 * every active one. A refusal is a ValidationError the admin shows.
 */
export const noticeRulesMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== NOTICE_UID || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data ?? {};
    const stored =
      context.action === 'update' && context.params.documentId
        ? ((await strapi.db.query(NOTICE_UID).findOne({ where: { documentId: context.params.documentId } })) as Record<string, unknown> | null)
        : null;
    const merged = { ...(stored ?? {}), ...data };
    const problem = noticeProblem(merged);
    if (problem) throw new errors.ValidationError(`Notice: ${problem}`);
    if (typeof data.title === 'string') data.title = data.title.trim();
    if (typeof data.body === 'string') data.body = data.body.trim();

    const ends = merged.endsAt ? new Date(merged.endsAt as string) : null;
    if (!ends || ends.getTime() > Date.now()) {
      const unended = (await strapi.db.query(NOTICE_UID).count({
        where: {
          $or: [{ endsAt: null }, { endsAt: { $gt: new Date() } }],
          ...(context.params.documentId ? { documentId: { $ne: context.params.documentId } } : {}),
        },
      })) as number;
      if (unended >= MAX_UNENDED) throw new errors.ValidationError(`Notice: at most ${MAX_UNENDED} notices that haven't ended; end one first`);
    }
    return next();
  };
