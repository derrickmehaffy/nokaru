import type { Core } from '@strapi/strapi';

import { OWNED_UIDS } from '../../../../lib/account-data';
import { approveUserById } from '../../../../lib/approve-user';
import type { AuditResult } from './audit';

const USER = 'plugin::end-users.user';
const ROLE = 'plugin::end-users.role';
const USAGE = 'api::ai-usage.ai-usage';

export const PAGE_SIZE = 50;
export const BULK_MAX = 50;

/** What the sign-ups list shows. No health data, no profile, no sessions. */
export type Signup = { documentId: string; email: string; name: string | null; emailVerified: boolean; createdAt: string };

type UserRow = { id: number; documentId: string; email: string; name?: string | null; emailVerified?: boolean | null; createdAt: string; roles?: Array<{ name: string }> };

export type Outcome = { documentId: string; result: AuditResult; roles?: string[] };

/** The refusals, as HTTP: 404 for a user that isn't there, 409 for one that can't be changed. */
export const STATUS: Record<AuditResult, number> = { ok: 200, not_found: 404, not_pending: 409, not_verified: 409, has_data: 409, already_verified: 409, failed: 500, invalid: 400, started: 500 };

const roleNames = (u: UserRow) => (u.roles ?? []).map((r) => r.name).sort();
const isExactlyPending = (u: UserRow) => {
  const names = roleNames(u);
  return names.length === 1 && names[0] === 'Pending';
};

/**
 * Sign-up approval. Everything goes through services (the end-users user service and the app's
 * approveUserById), never over HTTP, and every outcome is audited: a change in the same transaction
 * as its audit row, a refusal on its own.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const audit = () => strapi.plugin('nokaru-admin').service('audit');

  const load = (documentId: string) =>
    strapi.db.query(USER).findOne({
      where: { documentId },
      select: ['id', 'documentId', 'email', 'name', 'emailVerified', 'createdAt'],
      populate: { roles: { select: ['name'] } },
    }) as Promise<UserRow | null>;

  /** Any row the account owns, tombstoned or not: a reject never deletes logged data. */
  const hasData = async (userId: number): Promise<boolean> => {
    for (const uid of [...OWNED_UIDS, USAGE]) {
      if ((await strapi.db.query(uid).count({ where: { owner: { id: userId } } })) > 0) return true;
    }
    return false;
  };

  /** Runs `change` with its audit row in one transaction; audits a refusal on its own. */
  const audited = async (
    adminId: number,
    action: 'signup.approve' | 'signup.reject',
    documentId: string,
    decide: (user: UserRow | null) => Promise<AuditResult>,
    change: (user: UserRow) => Promise<string[] | undefined>
  ): Promise<Outcome> =>
    strapi.db.transaction(async () => {
      const user = await load(documentId);
      const result = await decide(user);
      const roles = result === 'ok' && user ? await change(user) : undefined;
      await audit().record({ adminId, action, targetDocumentId: documentId, result });
      return { documentId, result, ...(roles ? { roles } : {}) };
    }) as unknown as Promise<Outcome>;

  return {
    /** Pending users, newest first, 50 a page. */
    async list(page = 1): Promise<{ data: Signup[]; page: number; pageSize: number; total: number }> {
      const pending = (await strapi.db.query(ROLE).findOne({ where: { name: 'Pending' }, select: ['id'] })) as { id: number } | null;
      if (!pending) return { data: [], page, pageSize: PAGE_SIZE, total: 0 };
      const where = { roles: { id: pending.id } };
      const [rows, total] = await Promise.all([
        strapi.db.query(USER).findMany({
          where,
          select: ['documentId', 'email', 'name', 'emailVerified', 'createdAt'],
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          offset: (page - 1) * PAGE_SIZE,
          limit: PAGE_SIZE,
        }) as Promise<UserRow[]>,
        strapi.db.query(USER).count({ where }) as Promise<number>,
      ]);
      return {
        data: rows.map((u) => ({ documentId: u.documentId, email: u.email, name: u.name ?? null, emailVerified: u.emailVerified === true, createdAt: u.createdAt })),
        page,
        pageSize: PAGE_SIZE,
        total,
      };
    },

    /** Approves one user: only exactly Pending and verified. The role goes to exactly Member. */
    approve(adminId: number, documentId: string): Promise<Outcome> {
      return audited(
        adminId,
        'signup.approve',
        documentId,
        async (user) => (!user ? 'not_found' : !isExactlyPending(user) ? 'not_pending' : user.emailVerified !== true ? 'not_verified' : 'ok'),
        async (user) => (await approveUserById(strapi, user.documentId, 'Member')).after
      );
    },

    /** Approves up to 50 users, each re-checked and audited on its own. */
    async approveMany(adminId: number, documentIds: string[]): Promise<Outcome[]> {
      const out: Outcome[] = [];
      for (const id of [...new Set(documentIds)]) out.push(await this.approve(adminId, id));
      return out;
    },

    /**
     * Rejects a sign-up: deletes the Pending account through the end-users user service (its full
     * cleanup runs), so the address can sign up again. Refused when the account owns any row.
     */
    reject(adminId: number, documentId: string): Promise<Outcome> {
      return audited(
        adminId,
        'signup.reject',
        documentId,
        async (user) => (!user ? 'not_found' : !isExactlyPending(user) ? 'not_pending' : (await hasData(user.id)) ? 'has_data' : 'ok'),
        async (user) => {
          await strapi.plugin('end-users').service('user').delete(user.documentId);
          return undefined;
        }
      );
    },
  };
};
