import type { Core } from '@strapi/strapi';

import type { AuditAction, AuditResult } from './audit';

const USER = 'plugin::end-users.user';
const SESSION = 'plugin::end-users.session';

type UserRow = {
  id: number;
  documentId: string;
  emailVerified?: boolean | null;
  banned?: boolean | null;
  lockedUntil?: string | Date | null;
  twoFactorEnabled?: boolean | null;
  createdAt: string | Date;
  lastSignInAt?: string | Date | null;
  roles?: Array<{ name: string }>;
};

/** What the lookup shows: the account's state and counts. No health data, profile, IPs or tokens. */
export type AccountSummary = {
  documentId: string;
  roles: string[];
  emailVerified: boolean;
  banned: boolean;
  lockedUntil: string | null;
  twoFactorEnabled: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  sessions: number;
  connectedApps: number;
};

export type AccountAction = 'sign-out' | 'disconnect-apps' | 'resend-verification' | 'unlock';

const iso = (v: string | Date | null | undefined) => (v ? new Date(v).toISOString() : null);

/**
 * Account tools (plan N4). The lookup is by **exact address** (trimmed, lower-cased), never a search
 * or a list, so it can't be used to enumerate accounts. The actions call the end-users plugin's own
 * services (and the connector's revoker), never its HTTP routes. Every lookup and action is audited by
 * the account's documentId. An action's audit row is written **before** the action, as `started`, so
 * an action whose row can't be written never runs (fails closed). It's then settled to `ok` or
 * `failed`; if that write fails (or the server stops), the row honestly stays `started` (SEC-058).
 * (Not one transaction: the plugin's engine writes some of its state through its own connection, which
 * a transaction here would wait on, and on SQLite's single connection, forever.)
 *
 * The audit covers what is done through the Nokaru area only: the end-users plugin's own security
 * panel in the Content Manager reports through its own events.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const audit = () => strapi.plugin('nokaru-admin').service('audit');
  const security = () => strapi.plugin('end-users').service('user-security');

  const load = (where: Record<string, unknown>) =>
    strapi.db.query(USER).findOne({
      where,
      select: ['id', 'documentId', 'emailVerified', 'banned', 'lockedUntil', 'twoFactorEnabled', 'createdAt', 'lastSignInAt'],
      populate: { roles: { select: ['name'] } },
    }) as Promise<UserRow | null>;

  const summary = async (u: UserRow): Promise<AccountSummary> => {
    const [sessions, connectedApps] = await Promise.all([
      strapi.db.query(SESSION).count({ where: { userId: u.documentId, expiresAt: { $gt: new Date() } } }) as Promise<number>,
      strapi.db.query('plugin::end-users-mcp.mcp-grant').count({ where: { user: { id: u.id }, revokedAt: null } }) as Promise<number>,
    ]);
    return {
      documentId: u.documentId,
      roles: (u.roles ?? []).map((r) => r.name).sort(),
      emailVerified: u.emailVerified === true,
      banned: u.banned === true,
      lockedUntil: iso(u.lockedUntil),
      twoFactorEnabled: u.twoFactorEnabled === true,
      createdAt: new Date(u.createdAt).toISOString(),
      lastSignInAt: iso(u.lastSignInAt),
      sessions,
      connectedApps,
    };
  };

  /** Each action: what refuses it before anything happens, and what it does. */
  const ACTIONS: Record<AccountAction, { audit: AuditAction; refuse?: (u: UserRow) => AuditResult | null; run: (u: UserRow) => Promise<void> }> = {
    'sign-out': { audit: 'account.sign-out', run: (u) => security().revokeSessions(u.documentId) },
    'disconnect-apps': { audit: 'account.disconnect-apps', run: (u) => strapi.plugin('end-users-mcp').service('oauth').revokeUser(u.id) },
    'resend-verification': {
      audit: 'account.resend-verification',
      refuse: (u) => (u.emailVerified === true ? 'already_verified' : null),
      run: (u) => security().sendVerification(u.documentId),
    },
    unlock: { audit: 'account.unlock', run: (u) => security().unlock(u.documentId) },
  };

  return {
    /** The account with exactly this address, or null. Audited either way (the target, when found). */
    async lookup(adminId: number, email: string): Promise<AccountSummary | null> {
      const user = await load({ email: email.trim().toLowerCase() });
      await audit().record({ adminId, action: 'account.lookup', targetDocumentId: user?.documentId ?? '-', result: user ? 'ok' : 'not_found' });
      return user ? summary(user) : null;
    },

    /**
     * The account's live connected apps: the client and when, never a token. Audited like a lookup,
     * before anything is returned, so a read whose row can't be written answers nothing.
     */
    async connectedApps(adminId: number, documentId: string) {
      const user = await load({ documentId });
      await audit().record({ adminId, action: 'account.connected-apps', targetDocumentId: documentId, result: user ? 'ok' : 'not_found' });
      if (!user) return null;
      return (await strapi.plugin('end-users-mcp').service('grants').listForUser(user.id)) as unknown[];
    },

    /** Runs one action: audited first (fails closed), then done. Answers the result and the new summary. */
    async act(adminId: number, documentId: string, action: AccountAction): Promise<{ result: AuditResult; account?: AccountSummary }> {
      const spec = ACTIONS[action];
      const record = (result: AuditResult) => audit().record({ adminId, action: spec.audit, targetDocumentId: documentId, result });
      const user = await load({ documentId });
      if (!user) {
        await record('not_found');
        return { result: 'not_found' };
      }
      const refusal = spec.refuse?.(user) ?? null;
      if (refusal) {
        await record(refusal);
        return { result: refusal };
      }
      // Throws (and nothing is done) when the audit row can't be written
      const row = await record('started');
      try {
        await spec.run(user);
      } catch (error) {
        // The action's own error is what the caller sees, even when the row can't be settled
        await audit()
          .settle(row.id, 'failed')
          .catch((settleError: unknown) => strapi.log.warn(`[nokaru-admin] audit row ${row.id} stays "started": ${(settleError as Error)?.message}`));
        throw error;
      }
      // Done: settle the row. If that write fails the action still happened, so the answer is a
      // success and the row stays "started" (unknown outcome), never a false "failed"
      await audit()
        .settle(row.id, 'ok')
        .catch((settleError: unknown) => strapi.log.warn(`[nokaru-admin] audit row ${row.id} stays "started": ${(settleError as Error)?.message}`));
      const after = await load({ documentId });
      return { result: 'ok', ...(after ? { account: await summary(after) } : {}) };
    },
  };
};
