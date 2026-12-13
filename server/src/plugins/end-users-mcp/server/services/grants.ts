import type { Core } from '@strapi/strapi';

import { connectorKey, type McpConnector } from '../config';
import { CONSENT_AREAS_WORDING_VERSION, CONSENT_GYM_WORDING_VERSION, CONSENT_WORDING_VERSION, CONSENT_WRITE_WORDING_VERSION } from '../lib/copy';
import type { ConsentWording } from '../lib/consent-areas';
import { inGoodStanding } from '../lib/standing';
import { pluginConfig } from '../routes';

const GRANT = 'plugin::end-users-mcp.mcp-grant';
const USER = 'plugin::end-users.user';

type Engine = {
  getSession(headers: Headers): Promise<{ userId: string | number; passedSecondFactor?: boolean } | null>;
  handle(request: Request): Promise<Response>;
  callNative(endpoint: 'signInEmail', input: { body: unknown; headers: Headers }): Promise<{ headers: Headers; response: { twoFactorRedirect?: boolean } }>;
};

export interface SignedInUser {
  id: number;
  documentId: string;
  /** Not banned, and holds a role that may connect apps (config.allowedRoles). */
  mayGrant: boolean;
  /**
   * Two-step sign-in is on, but this session didn't pass it (an emailed code, say). Checked here,
   * not left to the global middleware: such a session never reaches consent.
   */
  needsSecondFactor: boolean;
}

/**
 * The signed-in end user behind the authorize page (the end-users session cookie, same origin),
 * and the user's grants: one live grant per (user, client), so a second client never inherits
 * consent.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const engine = (): Engine => strapi.plugin('end-users').service('engine').get() as Engine;
  const serverOrigin = (): string => {
    for (const key of ['server.url', 'server.absoluteUrl']) {
      const value = strapi.config.get(key);
      if (typeof value === 'string' && /^https?:\/\//.test(value)) return new URL(value).origin;
    }
    throw new Error('end-users-mcp: server.url must be set');
  };

  return {
    /** EU-018: engine.getSession is the engine's internal API; a supported one is asked for. */
    async currentUser(cookie: string | undefined): Promise<SignedInUser | null> {
      if (!cookie) return null;
      const session = await engine().getSession(new Headers({ cookie }));
      if (!session) return null;
      const key = String(session.userId);
      const user = (await strapi.db.query(USER).findOne({ where: /^\d+$/.test(key) ? { id: Number(key) } : { documentId: key }, select: ['id', 'documentId'] })) as { id: number; documentId: string } | null;
      if (!user) return null;
      // A user with two-step sign-in on consents only from a session that passed it (SEC-041b)
      let needsSecondFactor = false;
      if (session.passedSecondFactor !== true) {
        const row = (await strapi.db.query(USER).findOne({ where: { id: user.id }, select: ['twoFactorEnabled'] })) as { twoFactorEnabled?: boolean | null } | null;
        needsSecondFactor = row?.twoFactorEnabled === true;
      }
      return { id: user.id, documentId: user.documentId, mayGrant: await inGoodStanding(strapi, user.documentId, pluginConfig().allowedRoles), needsSecondFactor };
    },

    /** Email and password sign-in through end-users (its lockout and policies apply). Answers the Set-Cookie values, or why not. */
    async signIn(
      email: string,
      password: string,
      client: { ip: string; userAgent?: string }
    ): Promise<{ ok: true; cookies: string[] } | { ok: false; reason: 'two_factor'; cookies: string[] } | { ok: false; reason: 'credentials' }> {
      // The address Koa resolved (proxy trust applied), never the client's own X-Forwarded-For (SEC-022)
      const sent = new Headers({ 'x-forwarded-for': client.ip });
      if (client.userAgent) sent.set('user-agent', client.userAgent.slice(0, 512));
      try {
        const { headers: answered, response } = await engine().callNative('signInEmail', { body: { email, password }, headers: sent });
        // The challenge cookie: the code step sends it back with the code
        if (response.twoFactorRedirect) return { ok: false, reason: 'two_factor', cookies: answered.getSetCookie() };
        return { ok: true, cookies: answered.getSetCookie() };
      } catch (error) {
        if (error && typeof error === 'object' && 'statusCode' in error) return { ok: false, reason: 'credentials' };
        throw error;
      }
    },

    /**
     * The second step of a two-step sign-in: an authenticator code or a backup code, checked by
     * end-users' own endpoint (its rate limit, lockout and trusted-device rules apply) with the
     * challenge cookie the password step set. Answers the session's Set-Cookie values, or false.
     */
    async verifySecondFactor(
      input: { kind: 'totp' | 'backup'; code: string; cookie: string },
      client: { ip: string; userAgent?: string }
    ): Promise<{ ok: true; cookies: string[] } | { ok: false }> {
      const path = input.kind === 'totp' ? 'verify-totp' : 'verify-backup-code';
      // The server's own origin, as end-users builds it (server.url): never the request's Host
      const origin = serverOrigin();
      const prefix = String(strapi.config.get('api.rest.prefix') ?? '/api').replace(/\/+$/, '');
      const headers = new Headers({ 'content-type': 'application/json', cookie: input.cookie, origin, 'x-forwarded-for': client.ip });
      if (client.userAgent) headers.set('user-agent', client.userAgent.slice(0, 512));
      const answer = await engine().handle(
        new Request(`${origin}${prefix}/auth/two-factor/${path}`, { method: 'POST', headers, body: JSON.stringify({ code: input.code }) })
      );
      if (!answer.ok) return { ok: false };
      return { ok: true, cookies: answer.headers.getSetCookie() };
    },

    /**
     * Records consent: updates the live grant of (user, client, connector) or creates one. Each
     * connector's grant is its own (mcp-live-gym.md §7): consenting to the gym connector never
     * touches the main one's grant, and the reverse.
     */
    async upsert(
      input: {
        userId: number;
        clientId: string;
        clientHost: string;
        scope: string;
        includeHealthConnect: boolean;
        areas?: Record<string, string>;
        connector?: McpConnector;
        /** The app's versions for the screen shown (registry.consentWording), else the plugin's. */
        wording?: ConsentWording | null;
        /** A plain consent's one version (registry.plainConsent, mcp-one-connector.md §2): it wins. */
        plainWording?: string | null;
      },
      now = new Date()
    ) {
      const query = strapi.db.query(GRANT);
      const connector = connectorKey(input.connector);
      const candidates = (await query.findMany({ where: { user: input.userId, clientId: input.clientId, revokedAt: null }, select: ['id', 'connector'] })) as Array<{ id: number; connector: string | null }>;
      const live = candidates.find((g) => connectorKey(g.connector) === connector);
      // Memo 23: each consent is logged with its time and the wording version shown
      // A consent sets exactly what was picked, as both the levels in effect and the ceiling (only a
      // consent sets the ceiling). Without per-area levels (the old screen), both are null, which
      // the app reads as the legacy grant. Either way a re-consent never keeps wider levels
      const areas = input.areas ? { ...input.areas } : null;
      const data = {
        clientHost: input.clientHost,
        scope: input.scope,
        includeHealthConnect: input.includeHealthConnect,
        areas,
        ceiling: areas,
        lastUsedAt: now,
        consentVersion: input.plainWording
          ? input.plainWording
          : connector === 'gym'
            ? CONSENT_GYM_WORDING_VERSION
            : !areas
              ? CONSENT_WORDING_VERSION
              : Object.values(areas).includes('write')
                ? (input.wording?.write ?? CONSENT_WRITE_WORDING_VERSION)
                : (input.wording?.areas ?? CONSENT_AREAS_WORDING_VERSION),
        consentedAt: now,
        connector: connector === 'main' ? null : connector,
      };
      if (live) return (await query.update({ where: { id: live.id }, data })) as { id: number };
      return (await query.create({ data: { ...data, user: input.userId, clientId: input.clientId } })) as { id: number };
    },

    /** The user's connected apps: live grants only, never a token. */
    async listForUser(userId: number) {
      const rows = (await strapi.db.query(GRANT).findMany({
        where: { user: { id: userId }, revokedAt: null },
        select: ['documentId', 'clientId', 'clientHost', 'scope', 'includeHealthConnect', 'areas', 'ceiling', 'createdAt', 'lastUsedAt', 'connector'],
        orderBy: [{ lastUsedAt: 'desc' }, { id: 'desc' }],
        limit: 100,
      })) as Array<Record<string, unknown>>;
      return rows.map((g) => ({
        id: g.documentId as string,
        clientHost: g.clientHost as string,
        verified: typeof g.clientId === 'string' && (g.clientId as string).startsWith('https://'),
        scopes: String(g.scope ?? '').split(' ').filter(Boolean),
        includeHealthConnect: Boolean(g.includeHealthConnect),
        // As stored: the app turns them into levels in effect (null is a legacy grant)
        areas: g.areas ?? null,
        ceiling: g.ceiling ?? null,
        // Each connector's grant is listed, and revoked, on its own (mcp-live-gym.md §7)
        connector: connectorKey(g.connector),
        connectedAt: g.createdAt,
        lastUsedAt: g.lastUsedAt ?? null,
      }));
    },

    /** One of the user's live grants by its documentId, or null when it isn't theirs or is gone. */
    async ownLive(userId: number, grantDocumentId: string) {
      return (await strapi.db.query(GRANT).findOne({
        where: { documentId: grantDocumentId, user: { id: userId }, revokedAt: null },
        select: ['id', 'clientId', 'includeHealthConnect', 'areas', 'ceiling', 'connector'],
      })) as { id: number; clientId: string; includeHealthConnect: boolean | null; areas: unknown; ceiling: unknown; connector: string | null } | null;
    },

    /**
     * Sets a grant's levels in effect (the app's toggles, mcp-one-connector.md §3). The stored
     * ceiling is no longer read. Live tokens see it on their next call.
     */
    async setAreas(grantId: number, areas: Record<string, string>, includeHealthConnect: boolean) {
      await strapi.db.query(GRANT).update({ where: { id: grantId }, data: { areas: { ...areas }, includeHealthConnect } });
    },

    /** Revokes one of the user's grants (by its documentId) and every token of it. False when it isn't theirs or is gone. */
    async revokeForUser(userId: number, grantDocumentId: string): Promise<boolean> {
      const grant = await strapi.db.query(GRANT).findOne({ where: { documentId: grantDocumentId, user: { id: userId }, revokedAt: null }, select: ['id'] });
      if (!grant) return false;
      await strapi.plugin('end-users-mcp').service('oauth').revokeGrant(grant.id);
      return true;
    },
  };
};
