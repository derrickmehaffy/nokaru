import type { Core } from '@strapi/strapi';

export const AUDIT_UID = 'plugin::nokaru-admin.audit-entry';
export type AuditAction =
  | 'signup.approve'
  | 'signup.reject'
  | 'account.lookup'
  | 'account.connected-apps'
  | 'account.sign-out'
  | 'account.disconnect-apps'
  | 'account.resend-verification'
  | 'account.unlock'
  | 'notice.create'
  | 'notice.update'
  | 'notice.end'
  | 'app-config.update';
export type AuditResult = 'ok' | 'not_found' | 'not_pending' | 'not_verified' | 'has_data' | 'already_verified' | 'failed' | 'invalid' | 'started';

/** Audit rows are kept a year, then purged daily. */
export const AUDIT_RETENTION_DAYS = 365;

/**
 * The audit log. Rows are only ever created here: there are no routes to read, change or delete
 * them, and the type is hidden in the Content Manager and the Content-Type Builder. A write runs in
 * the caller's transaction, so an action whose audit row can't be written is rolled back (fails
 * closed).
 */
export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async record(entry: { adminId: number; action: AuditAction; targetDocumentId: string; result: AuditResult }): Promise<{ id: number }> {
    return (await strapi.db.query(AUDIT_UID).create({ data: { ...entry, at: new Date() } })) as { id: number };
  },

  /**
   * Settles a row written as `started` before its action (SEC-058): `ok` once the action is done,
   * `failed` when it threw. A row that stays `started` says, honestly, that the outcome wasn't
   * recorded (a crash, or this write failing).
   */
  async settle(id: number, result: 'ok' | 'failed') {
    await strapi.db.query(AUDIT_UID).update({ where: { id }, data: { result } });
  },

  async purge(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const { count } = (await strapi.db.query(AUDIT_UID).deleteMany({ where: { at: { $lt: cutoff } } })) as { count: number };
    return count;
  },
});
