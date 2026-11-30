import type { Core } from '@strapi/strapi';

import { CONSENT_WORDING_VERSION } from '../lib/copy';
import { inGoodStanding } from '../lib/standing';
import { pluginConfig } from '../routes';

const GRANT = 'plugin::end-users-mcp.mcp-grant';
const USER = 'plugin::end-users.user';

type Engine = {
  getSession(headers: Headers): Promise<{ userId: string | number } | null>;
  callNative(endpoint: 'signInEmail', input: { body: unknown; headers: Headers }): Promise<{ headers: Headers; response: { twoFactorRedirect?: boolean } }>;
};

export interface SignedInUser {
  id: number;
  documentId: string;
  /** Not banned, and holds a role that may connect apps (config.allowedRoles). */
  mayGrant: boolean;
}

/**
 * The signed-in end user behind the authorize page (the end-users session cookie, same origin),
 * and the user's grants: one live grant per (user, client), so a second client never inherits
 * consent.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const engine = (): Engine => strapi.plugin('end-users').service('engine').get() as Engine;

  return {
    /** EU-018: engine.getSession is the engine's internal API; a supported one is asked for. */
    async currentUser(cookie: string | undefined): Promise<SignedInUser | null> {
      if (!cookie) return null;
      const session = await engine().getSession(new Headers({ cookie }));
      if (!session) return null;
      const key = String(session.userId);
      const user = (await strapi.db.query(USER).findOne({ where: /^\d+$/.test(key) ? { id: Number(key) } : { documentId: key }, select: ['id', 'documentId'] })) as { id: number; documentId: string } | null;
      if (!user) return null;
      return { id: user.id, documentId: user.documentId, mayGrant: await inGoodStanding(strapi, user.documentId, pluginConfig().allowedRoles) };
    },

    /** Email and password sign-in through end-users (its lockout and policies apply). Answers the Set-Cookie values, or why not. */
    async signIn(email: string, password: string, client: { ip: string; userAgent?: string }): Promise<{ ok: true; cookies: string[] } | { ok: false; reason: 'credentials' | 'two_factor' }> {
      // The address Koa resolved (proxy trust applied), never the client's own X-Forwarded-For (SEC-022)
      const sent = new Headers({ 'x-forwarded-for': client.ip });
      if (client.userAgent) sent.set('user-agent', client.userAgent.slice(0, 512));
      try {
        const { headers: answered, response } = await engine().callNative('signInEmail', { body: { email, password }, headers: sent });
        if (response.twoFactorRedirect) return { ok: false, reason: 'two_factor' };
        return { ok: true, cookies: answered.getSetCookie() };
      } catch (error) {
        if (error && typeof error === 'object' && 'statusCode' in error) return { ok: false, reason: 'credentials' };
        throw error;
      }
    },

    /** Records consent: updates the live grant of (user, client) or creates one. */
    async upsert(input: { userId: number; clientId: string; clientHost: string; scope: string; includeHealthConnect: boolean }, now = new Date()) {
      const query = strapi.db.query(GRANT);
      const live = await query.findOne({ where: { user: input.userId, clientId: input.clientId, revokedAt: null } });
      // Memo 23: each consent is logged with its time and the wording version shown
      const data = { clientHost: input.clientHost, scope: input.scope, includeHealthConnect: input.includeHealthConnect, lastUsedAt: now, consentVersion: CONSENT_WORDING_VERSION, consentedAt: now };
      if (live) return (await query.update({ where: { id: live.id }, data })) as { id: number };
      return (await query.create({ data: { ...data, user: input.userId, clientId: input.clientId } })) as { id: number };
    },

    /** The user's connected apps: live grants only, never a token. */
    async listForUser(userId: number) {
      const rows = (await strapi.db.query(GRANT).findMany({
        where: { user: { id: userId }, revokedAt: null },
        select: ['documentId', 'clientId', 'clientHost', 'scope', 'includeHealthConnect', 'createdAt', 'lastUsedAt'],
        orderBy: [{ lastUsedAt: 'desc' }, { id: 'desc' }],
        limit: 100,
      })) as Array<Record<string, unknown>>;
      return rows.map((g) => ({
        id: g.documentId as string,
        clientHost: g.clientHost as string,
        verified: typeof g.clientId === 'string' && (g.clientId as string).startsWith('https://'),
        scopes: String(g.scope ?? '').split(' ').filter(Boolean),
        includeHealthConnect: Boolean(g.includeHealthConnect),
        connectedAt: g.createdAt,
        lastUsedAt: g.lastUsedAt ?? null,
      }));
    },

    /** Revokes one of the user's grants (by its documentId) and every token of it. False when it isn't theirs or is gone. */
    // TODO(MCP + P4-1 #105): once both are merged, register a revoker of ALL the user's live grants
    // with `connectedAppsRevokers` (server/src/auth/account-security.ts), so turning two-factor on
    // and changing the password disconnect connected apps (security, SEC-042 follow-up). Guarded by
    // server/tests/lib/mcp-grant-revoker.test.ts, which fails once both are on one branch.
    async revokeForUser(userId: number, grantDocumentId: string): Promise<boolean> {
      const grant = await strapi.db.query(GRANT).findOne({ where: { documentId: grantDocumentId, user: { id: userId }, revokedAt: null }, select: ['id'] });
      if (!grant) return false;
      await strapi.plugin('end-users-mcp').service('oauth').revokeGrant(grant.id);
      return true;
    },
  };
};
