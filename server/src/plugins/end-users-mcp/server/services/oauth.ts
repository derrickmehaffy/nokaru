import { randomBytes } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { verifyPkce } from '../lib/oauth-params';
import { inGoodStanding } from '../lib/standing';
import { connectorKey } from '../config';
import { pluginConfig } from '../routes';
import { hashToken } from './tokens';

const CODE = 'plugin::end-users-mcp.mcp-code';
const TOKEN = 'plugin::end-users-mcp.mcp-token';
const GRANT = 'plugin::end-users-mcp.mcp-grant';
const FAMILY = 'plugin::end-users-mcp.mcp-family';

export class GrantError extends Error {
  constructor(
    readonly code: 'invalid_grant' | 'invalid_request' | 'invalid_target' | 'invalid_scope' | 'invalid_client' | 'temporarily_unavailable',
    message: string
  ) {
    super(message);
  }
}

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token?: string;
  scope: string;
}

const secret = () => randomBytes(32).toString('base64url');
const newFamily = () => randomBytes(16).toString('hex');
const OFFLINE = 'offline_access';
/** How long a parallel refresh waits for the one that won the rotation to finish. */
const INFLIGHT_WAIT_MS = 3000;

type GrantRef = { id: number; revokedAt: string | Date | null; connector?: string | null; areas?: unknown; user?: { id?: number; documentId: string } | null } | null;
type CodeRow = { id: number; clientId: string; redirectUri: string; codeChallenge: string; resource: string; scope: string; family: string | null; expiresAt: string | Date; usedAt: string | Date | null; grant: GrantRef };
type TokenRow = { id: number; kind: string; family: string; clientId: string; resource: string; scope: string; expiresAt: string | Date; rotatedAt: string | Date | null; revokedAt: string | Date | null; grant: GrantRef };

/** This server's resources a token may be issued for (each connector's; mcp-live-gym.md §7). */
const resources = (expected: string | string[]): string[] => (Array.isArray(expected) ? expected : [expected]);

const GRANT_POPULATE = { grant: { select: ['id', 'revokedAt', 'connector', 'areas'], populate: { user: { select: ['id', 'documentId'] } } } };

/**
 * Authorization codes and tokens. Everything is stored as SHA-256 only. Codes are single use and
 * short-lived; a replayed code revokes what the first exchange issued (SEC-023). Refresh tokens
 * rotate; a parallel or retried refresh within the grace gets the winner's answer (or a retryable
 * error while it is still being made), and reuse after the grace revokes the whole family
 * (SEC-020). A family's revocation is a durable marker, checked after every issue and on every
 * verify and refresh, so a token written while the family was being revoked can't survive it.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  /** The answer to a just-rotated refresh token, kept in memory for the grace window only. */
  const recent = new Map<string, { until: number; answer: TokenResponse }>();
  /** The refresh being made for a just-rotated token, for a parallel request to wait on. */
  const inflight = new Map<string, Promise<TokenResponse>>();

  const remember = (hash: string, answer: TokenResponse, now: number) => {
    for (const [key, value] of recent) if (value.until <= now) recent.delete(key);
    recent.set(hash, { until: now + pluginConfig().refreshGraceSeconds * 1000, answer });
  };

  const familyRevoked = async (family: string | null | undefined) => {
    if (!family) return false;
    const row = await strapi.db.query(FAMILY).findOne({ where: { family }, select: ['revokedAt'] });
    return Boolean(row?.revokedAt);
  };

  /** Marks the family revoked (durably, first) and revokes every token of it written so far. */
  const revokeFamily = async (family: string, now: Date) => {
    const families = strapi.db.query(FAMILY);
    const row = await families.findOne({ where: { family } });
    if (row) {
      if (!row.revokedAt) await families.update({ where: { id: row.id }, data: { revokedAt: now } });
    } else {
      await families.create({ data: { family, revokedAt: now } });
    }
    await strapi.db.query(TOKEN).updateMany({ where: { family, revokedAt: null }, data: { revokedAt: now } });
  };

  /** Revokes every grant of a user and every token of them. Answers how many grants. */
  const revokeUser = async (userId: number, now: Date): Promise<number> => {
    const grants = (await strapi.db.query(GRANT).findMany({ where: { user: { id: userId }, revokedAt: null }, select: ['id'] })) as Array<{ id: number }>;
    if (grants.length === 0) return 0;
    const ids = grants.map((g) => g.id);
    // SEC-054: a revoked grant keeps no areas or ceiling; a later connection starts from consent
    await strapi.db.query(GRANT).updateMany({ where: { id: { $in: ids } }, data: { revokedAt: now, areas: {}, ceiling: {} } });
    const families = (await strapi.db.query(FAMILY).findMany({ where: { grant: { id: { $in: ids } } }, select: ['family'] })) as Array<{ family: string }>;
    for (const { family } of families) await revokeFamily(family, now);
    await strapi.db.query(TOKEN).updateMany({ where: { grant: { id: { $in: ids } }, revokedAt: null }, data: { revokedAt: now } });
    return ids.length;
  };

  const standing = async (grant: GrantRef, now: Date) => {
    const documentId = grant?.user?.documentId;
    const sharing = documentId ? await strapi.plugin('end-users-mcp').service('sharing').isOn(documentId) : false;
    if (!documentId || !sharing || !(await inGoodStanding(strapi, documentId, pluginConfig().allowedRoles, now.getTime()))) {
      // SEC-033: revoke durably, so lifting a ban later doesn't bring these tokens back
      if (documentId) {
        const user = await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] });
        if (user) await revokeUser(user.id, now);
      }
      throw new GrantError('invalid_grant', 'access is no longer allowed for this account');
    }
  };

  /** mcp-one-connector.md §7: past its connector's cutoff, the grant is ended and nothing more is issued for it. */
  const pastCutoff = async (grant: GrantRef, clientId: string, now: Date) => {
    if (!grant?.user?.id) return;
    const ended = await strapi.plugin('end-users-mcp').service('registry').pastCutoff(connectorKey(grant.connector), { id: grant.id, userId: grant.user.id, clientId, areas: grant.areas }, now);
    if (ended) throw new GrantError('invalid_grant', 'this connection has ended');
  };

  /** A new access token (and refresh token, when offline access was granted) in `family`. */
  const issue = async (grantId: number, clientId: string, resource: string, scope: string, offline: boolean, family: string, now: Date): Promise<TokenResponse> => {
    const config = pluginConfig();
    const access = secret();
    await strapi.db.query(TOKEN).create({
      data: { tokenHash: hashToken(access), kind: 'access', family, grant: grantId, clientId, resource, scope, expiresAt: new Date(now.getTime() + config.accessTokenTtl * 1000) },
    });
    const answer: TokenResponse = { access_token: access, token_type: 'Bearer', expires_in: config.accessTokenTtl, scope: offline ? `${scope} ${OFFLINE}` : scope };
    if (offline) {
      const refresh = secret();
      await strapi.db.query(TOKEN).create({
        data: { tokenHash: hashToken(refresh), kind: 'refresh', family, grant: grantId, clientId, resource, scope: `${scope} ${OFFLINE}`, expiresAt: new Date(now.getTime() + config.refreshTokenTtl * 1000) },
      });
      answer.refresh_token = refresh;
    }
    // The family may have been revoked while these were written: then they go too
    if (await familyRevoked(family)) {
      await strapi.db.query(TOKEN).updateMany({ where: { family, revokedAt: null }, data: { revokedAt: now } });
      throw new GrantError('invalid_grant', 'this authorization was revoked');
    }
    return answer;
  };

  /** Waits for a parallel refresh of the same token to finish, polling the in-memory answer. */
  const waitForWinner = async (hash: string): Promise<TokenResponse | null> => {
    const deadline = Date.now() + INFLIGHT_WAIT_MS;
    while (Date.now() < deadline) {
      const pending = inflight.get(hash);
      if (pending) return pending.catch(() => null);
      const kept = recent.get(hash);
      if (kept && kept.until > Date.now()) return kept.answer;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return null;
  };

  return {
    /** A code for the grant, bound to the client, redirect, PKCE challenge, resource and scope, and the family its tokens will join. */
    async createCode(input: { grantId: number; clientId: string; redirectUri: string; codeChallenge: string; resource: string; scope: string }, now = new Date()) {
      const code = secret();
      const family = newFamily();
      await strapi.db.query(FAMILY).create({ data: { family, grant: input.grantId } });
      await strapi.db.query(CODE).create({
        data: { codeHash: hashToken(code), grant: input.grantId, clientId: input.clientId, redirectUri: input.redirectUri, codeChallenge: input.codeChallenge, resource: input.resource, scope: input.scope, family, expiresAt: new Date(now.getTime() + pluginConfig().codeTtl * 1000) },
      });
      return code;
    },

    /** grant_type=authorization_code. */
    async exchangeCode(input: Record<string, unknown>, expectedResource: string | string[], now = new Date()): Promise<TokenResponse> {
      const { code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier, resource } = input;
      if (typeof code !== 'string' || !code || code.length > 512) throw new GrantError('invalid_request', 'code is required');
      if (typeof clientId !== 'string' || !clientId) throw new GrantError('invalid_client', 'client_id is required');
      const row = (await strapi.db.query(CODE).findOne({ where: { codeHash: hashToken(code) }, populate: GRANT_POPULATE })) as CodeRow | null;
      if (!row) throw new GrantError('invalid_grant', 'unknown code');
      // Single use: only one request can mark it. A replay revokes what the first exchange issued.
      const marked = await strapi.db.query(CODE).updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
      if (marked.count !== 1) {
        if (row.family) await revokeFamily(row.family, now);
        throw new GrantError('invalid_grant', 'code already used');
      }
      if (new Date(row.expiresAt).getTime() <= now.getTime()) throw new GrantError('invalid_grant', 'code expired');
      if (row.clientId !== clientId) throw new GrantError('invalid_grant', 'code was issued to another client');
      if (row.redirectUri !== redirectUri) throw new GrantError('invalid_grant', 'redirect_uri does not match');
      if (!verifyPkce(verifier, row.codeChallenge)) throw new GrantError('invalid_grant', 'PKCE verification failed');
      if (resource !== undefined && resource !== row.resource) throw new GrantError('invalid_target', 'resource does not match');
      if (!resources(expectedResource).includes(row.resource)) throw new GrantError('invalid_target', 'resource does not match');
      if (!row.grant || row.grant.revokedAt) throw new GrantError('invalid_grant', 'access was revoked');
      await standing(row.grant, now);
      await pastCutoff(row.grant, row.clientId, now);
      const parts = row.scope.split(' ');
      const offline = parts.includes(OFFLINE);
      const scope = parts.filter((p) => p !== OFFLINE).join(' ');
      await strapi.db.query(GRANT).update({ where: { id: row.grant.id }, data: { lastUsedAt: now } });
      return issue(row.grant.id, clientId, row.resource, scope, offline, row.family ?? newFamily(), now);
    },

    /** grant_type=refresh_token: rotation, a grace window for a retry, reuse detection. */
    async refresh(input: Record<string, unknown>, expectedResource: string | string[], now = new Date()): Promise<TokenResponse> {
      const { refresh_token: raw, client_id: clientId, resource, scope: askedScope } = input;
      if (typeof raw !== 'string' || !raw || raw.length > 512) throw new GrantError('invalid_request', 'refresh_token is required');
      if (typeof clientId !== 'string' || !clientId) throw new GrantError('invalid_client', 'client_id is required');
      const hash = hashToken(raw);
      const row = (await strapi.db.query(TOKEN).findOne({ where: { tokenHash: hash }, populate: GRANT_POPULATE })) as TokenRow | null;
      if (!row || row.kind !== 'refresh' || row.revokedAt) throw new GrantError('invalid_grant', 'refresh token is not valid');
      if (await familyRevoked(row.family)) throw new GrantError('invalid_grant', 'refresh token is not valid');
      if (row.clientId !== clientId) throw new GrantError('invalid_grant', 'refresh token was issued to another client');
      if (new Date(row.expiresAt).getTime() <= now.getTime()) throw new GrantError('invalid_grant', 'refresh token expired');
      if (resource !== undefined && resource !== row.resource) throw new GrantError('invalid_target', 'resource does not match');
      if (!resources(expectedResource).includes(row.resource)) throw new GrantError('invalid_target', 'resource does not match');
      if (!row.grant || row.grant.revokedAt) throw new GrantError('invalid_grant', 'access was revoked');
      await standing(row.grant, now);
      await pastCutoff(row.grant, row.clientId, now);
      const granted = row.scope.split(' ');
      if (askedScope !== undefined && (typeof askedScope !== 'string' || askedScope.split(' ').filter(Boolean).some((s) => !granted.includes(s)))) {
        throw new GrantError('invalid_scope', 'scope exceeds the grant');
      }

      const grace = pluginConfig().refreshGraceSeconds * 1000;
      const rotate = await strapi.db.query(TOKEN).updateMany({ where: { id: row.id, rotatedAt: null }, data: { rotatedAt: now } });
      if (rotate.count !== 1) {
        // Already rotated. Within the grace: a retry or a parallel request gets the winner's answer
        // (waiting for it if it is still being made); past the grace, it is reuse.
        const fresh = await strapi.db.query(TOKEN).findOne({ where: { id: row.id }, select: ['rotatedAt'] });
        const rotatedAt = fresh?.rotatedAt ? new Date(fresh.rotatedAt).getTime() : 0;
        if (now.getTime() - rotatedAt <= grace) {
          const answer = await waitForWinner(hash);
          if (answer && !(await familyRevoked(row.family))) return answer;
          throw new GrantError('temporarily_unavailable', 'a refresh of this token is already in progress; retry shortly');
        }
        await revokeFamily(row.family, now);
        throw new GrantError('invalid_grant', 'refresh token was already used');
      }
      const scope = granted.filter((p) => p !== OFFLINE).join(' ');
      const making = (async () => {
        const answer = await issue((row.grant as { id: number }).id, clientId, row.resource, scope, true, row.family, now);
        await strapi.db.query(TOKEN).update({ where: { id: row.id }, data: { replacedBy: hashToken(answer.refresh_token as string) } });
        await strapi.db.query(GRANT).update({ where: { id: (row.grant as { id: number }).id }, data: { lastUsedAt: now } });
        remember(hash, answer, now.getTime());
        return answer;
      })();
      inflight.set(hash, making);
      try {
        return await making;
      } finally {
        inflight.delete(hash);
      }
    },

    /** RFC 7009: revokes the token if it belongs to the client (a refresh token takes its family). Never says whether it existed. */
    async revoke(input: Record<string, unknown>, now = new Date()): Promise<void> {
      const { token, client_id: clientId } = input;
      if (typeof token !== 'string' || !token || token.length > 512 || typeof clientId !== 'string') return;
      const row = (await strapi.db.query(TOKEN).findOne({ where: { tokenHash: hashToken(token) } })) as TokenRow | null;
      if (!row || row.clientId !== clientId) return;
      if (row.kind === 'refresh') await revokeFamily(row.family, now);
      else await strapi.db.query(TOKEN).update({ where: { id: row.id }, data: { revokedAt: now } });
    },

    /** Revokes every grant of a user and every token of them (a ban, a demotion, sharing turned off). */
    revokeUser: (userId: number, now = new Date()) => revokeUser(userId, now),

    /** Revokes one grant and every token of it (Connected apps). */
    async revokeGrant(grantId: number, now = new Date()): Promise<void> {
      await strapi.db.query(GRANT).update({ where: { id: grantId }, data: { revokedAt: now, areas: {}, ceiling: {} } });
      const families = (await strapi.db.query(FAMILY).findMany({ where: { grant: { id: grantId } }, select: ['family'] })) as Array<{ family: string }>;
      for (const { family } of families) await revokeFamily(family, now);
      await strapi.db.query(TOKEN).updateMany({ where: { grant: { id: grantId }, revokedAt: null }, data: { revokedAt: now } });
    },
  };
};
