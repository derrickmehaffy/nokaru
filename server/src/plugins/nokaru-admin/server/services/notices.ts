import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { NOTICE_FIELDS, NOTICE_UID, toNotice, type NoticeRow } from '../../../../lib/notices';
import type { AuditAction, AuditResult } from './audit';

const APP_CONFIG = 'api::app-config.app-config';
/** The fields an admin may write; anything else in the body is ignored. */
export const WRITABLE = ['title', 'body', 'kind', 'important', 'startsAt', 'endsAt', 'minVersionCode', 'maxVersionCode', 'link'] as const;
/** How far back the list shows ended notices. */
const ENDED_DAYS = 30;

export type NoticeStatus = 'scheduled' | 'active' | 'ended';

const statusOf = (n: { startsAt: string | Date; endsAt: string | Date | null }, now: number): NoticeStatus => {
  if (n.endsAt && new Date(n.endsAt).getTime() <= now) return 'ended';
  return new Date(n.startsAt).getTime() > now ? 'scheduled' : 'active';
};

const pick = (data: Record<string, unknown>) => Object.fromEntries(WRITABLE.filter((k) => k in data).map((k) => [k, data[k] === '' ? null : data[k]]));

/** A write refused by the contract's rules (the Document Service middleware's ValidationError). */
export class NoticeInvalid extends Error {}

/**
 * Notices and the minimum app version (plan N5, contract docs/contracts/notices.md). Both types are
 * hidden in the Content Manager, so this page is the only way to write them, and every change is
 * audited. Writes go through the Document Service (so src/middlewares/document/notice-rules.ts checks
 * every rule) in one transaction with their audit row: a failed audit write rolls the change back.
 * A refusal is audited as `invalid`, on its own.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const audit = () => strapi.plugin('nokaru-admin').service('audit');
  const notices = () => strapi.documents(NOTICE_UID as never);

  /** Runs `change` and its audit row in one transaction; a validation refusal is audited as invalid. */
  const audited = async <T>(adminId: number, action: AuditAction, target: string, change: () => Promise<T>): Promise<T> => {
    try {
      return (await strapi.db.transaction(async () => {
        const out = await change();
        const id = (out as { documentId?: string } | null)?.documentId ?? target;
        await audit().record({ adminId, action, targetDocumentId: id, result: 'ok' as AuditResult });
        return out;
      })) as T;
    } catch (error) {
      if (error instanceof errors.ValidationError) {
        await audit().record({ adminId, action, targetDocumentId: target, result: 'invalid' });
        throw new NoticeInvalid(error.message);
      }
      throw error;
    }
  };

  return {
    /** Every notice that hasn't ended, plus those that ended in the last 30 days; newest start first. */
    async list(now = new Date()) {
      const since = new Date(now.getTime() - ENDED_DAYS * 24 * 60 * 60 * 1000);
      const rows = (await strapi.db.query(NOTICE_UID).findMany({
        select: [...NOTICE_FIELDS],
        where: { $or: [{ endsAt: null }, { endsAt: { $gt: since } }] },
        orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
        limit: 100,
      })) as NoticeRow[];
      return rows.map((r) => ({ ...toNotice(r), status: statusOf(r, now.getTime()) }));
    },

    create(adminId: number, data: Record<string, unknown>) {
      return audited(adminId, 'notice.create', '-', () => notices().create({ data: pick(data) } as never) as unknown as Promise<{ documentId: string }>);
    },

    async update(adminId: number, documentId: string, data: Record<string, unknown>) {
      const exists = await strapi.db.query(NOTICE_UID).findOne({ where: { documentId }, select: ['id'] });
      if (!exists) {
        await audit().record({ adminId, action: 'notice.update', targetDocumentId: documentId, result: 'not_found' });
        return null;
      }
      return audited(adminId, 'notice.update', documentId, () => notices().update({ documentId, data: pick(data) } as never) as unknown as Promise<{ documentId: string }>);
    },

    /** Ends a notice now (its endsAt becomes now); the app stops showing it on its next read. */
    async end(adminId: number, documentId: string, now = new Date()) {
      const row = (await strapi.db.query(NOTICE_UID).findOne({ where: { documentId }, select: ['startsAt', 'endsAt'] })) as NoticeRow | null;
      if (!row) {
        await audit().record({ adminId, action: 'notice.end', targetDocumentId: documentId, result: 'not_found' });
        return null;
      }
      if (statusOf(row, now.getTime()) === 'ended') return { documentId };
      // A scheduled notice ends before it starts: its start moves to now as well
      const data = new Date(row.startsAt).getTime() > now.getTime() ? { startsAt: new Date(now.getTime() - 1000), endsAt: now } : { endsAt: now };
      return audited(adminId, 'notice.end', documentId, () => notices().update({ documentId, data } as never) as unknown as Promise<{ documentId: string }>);
    },

    async appConfig() {
      const row = (await strapi.db.query(APP_CONFIG).findOne({ select: ['minVersionCode'] })) as { minVersionCode?: number | null } | null;
      return { minVersionCode: typeof row?.minVersionCode === 'number' ? row.minVersionCode : null };
    },

    /** Sets the minimum app version (a whole number of 0 or more, or null for none). */
    async setMinVersionCode(adminId: number, value: unknown) {
      if (value !== null && !(Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 99_999_999)) {
        await audit().record({ adminId, action: 'app-config.update', targetDocumentId: 'app-config', result: 'invalid' });
        throw new NoticeInvalid('minVersionCode must be a whole number of 0 or more, or empty');
      }
      return audited(adminId, 'app-config.update', 'app-config', async () => {
        const docs = strapi.documents(APP_CONFIG as never) as unknown as {
          findFirst(): Promise<{ documentId: string } | null>;
          create(p: object): Promise<unknown>;
          update(p: object): Promise<unknown>;
        };
        const current = await docs.findFirst();
        if (current) await docs.update({ documentId: current.documentId, data: { minVersionCode: value } });
        else await docs.create({ data: { minVersionCode: value } });
        return { documentId: 'app-config', minVersionCode: value as number | null };
      });
    },
  };
};
