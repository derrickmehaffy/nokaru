import { randomBytes } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { verifyPkce } from '../lib/oauth-params';
import { pluginConfig } from '../routes';
import { hashToken } from './tokens';

const CODE = 'plugin::end-users-mcp.mcp-code';
const TOKEN = 'plugin::end-users-mcp.mcp-token';
const GRANT = 'plugin::end-users-mcp.mcp-grant';

export class GrantError extends Error {
  constructor(readonly code: 'invalid_grant' | 'invalid_request' | 'invalid_target' | 'invalid_scope' | 'invalid_client', message: string) {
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
const OFFLINE = 'offline_access';

type CodeRow = { id: number; clientId: string; redirectUri: string; codeChallenge: string; resource: string; scope: string; expiresAt: string | Date; usedAt: string | Date | null; grant: { id: number; revokedAt: string | Date | null } | null };
type TokenRow = { id: number; kind: string; family: string; clientId: string; resource: string; scope: string; expiresAt: string | Date; rotatedAt: string | Date | null; revokedAt: string | Date | null; grant: { id: number; revokedAt: string | Date | null } | null };

/**
 * Authorization codes and tokens. Everything is stored as SHA-256 only. Codes are single use and
 * short-lived; refresh tokens rotate, with a short grace for a retried refresh, and reuse after
 * the grace revokes the whole family.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  /** The answer to a just-rotated refresh token, kept in memory for the grace window only. */
  const recent = new Map<string, { until: number; answer: TokenResponse }>();
  const remember = (hash: string, answer: TokenResponse, now: number) => {
    for (const [key, value] of recent) if (value.until <= now) recent.delete(key);
    recent.set(hash, { until: now + pluginConfig().refreshGraceSeconds * 1000, answer });
  };

  const revokeFamily = (family: string, now: Date) => strapi.db.query(TOKEN).updateMany({ where: { family, revokedAt: null }, data: { revokedAt: now } });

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
    return answer;
  };

  return {
    /** A code for the grant, bound to the client, redirect, PKCE challenge, resource and scope. */
    async createCode(input: { grantId: number; clientId: string; redirectUri: string; codeChallenge: string; resource: string; scope: string }, now = new Date()) {
      const code = secret();
      await strapi.db.query(CODE).create({
        data: { codeHash: hashToken(code), grant: input.grantId, clientId: input.clientId, redirectUri: input.redirectUri, codeChallenge: input.codeChallenge, resource: input.resource, scope: input.scope, expiresAt: new Date(now.getTime() + pluginConfig().codeTtl * 1000) },
      });
      return code;
    },

    /** grant_type=authorization_code. */
    async exchangeCode(input: Record<string, unknown>, expectedResource: string, now = new Date()): Promise<TokenResponse> {
      const { code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier, resource } = input;
      if (typeof code !== 'string' || !code || code.length > 512) throw new GrantError('invalid_request', 'code is required');
      if (typeof clientId !== 'string' || !clientId) throw new GrantError('invalid_client', 'client_id is required');
      const row = (await strapi.db.query(CODE).findOne({ where: { codeHash: hashToken(code) }, populate: { grant: { select: ['id', 'revokedAt'] } } })) as CodeRow | null;
      if (!row) throw new GrantError('invalid_grant', 'unknown code');
      // Single use: only one request can mark it
      const marked = await strapi.db.query(CODE).updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
      if (marked.count !== 1) throw new GrantError('invalid_grant', 'code already used');
      if (new Date(row.expiresAt).getTime() <= now.getTime()) throw new GrantError('invalid_grant', 'code expired');
      if (row.clientId !== clientId) throw new GrantError('invalid_grant', 'code was issued to another client');
      if (row.redirectUri !== redirectUri) throw new GrantError('invalid_grant', 'redirect_uri does not match');
      if (!verifyPkce(verifier, row.codeChallenge)) throw new GrantError('invalid_grant', 'PKCE verification failed');
      if (resource !== undefined && resource !== row.resource) throw new GrantError('invalid_target', 'resource does not match');
      if (row.resource !== expectedResource) throw new GrantError('invalid_target', 'resource does not match');
      if (!row.grant || row.grant.revokedAt) throw new GrantError('invalid_grant', 'access was revoked');
      const parts = row.scope.split(' ');
      const offline = parts.includes(OFFLINE);
      const scope = parts.filter((p) => p !== OFFLINE).join(' ');
      await strapi.db.query(GRANT).update({ where: { id: row.grant.id }, data: { lastUsedAt: now } });
      return issue(row.grant.id, clientId, row.resource, scope, offline, randomBytes(16).toString('hex'), now);
    },

    /** grant_type=refresh_token: rotation, a grace window for a retry, reuse detection. */
    async refresh(input: Record<string, unknown>, expectedResource: string, now = new Date()): Promise<TokenResponse> {
      const { refresh_token: raw, client_id: clientId, resource, scope: askedScope } = input;
      if (typeof raw !== 'string' || !raw || raw.length > 512) throw new GrantError('invalid_request', 'refresh_token is required');
      if (typeof clientId !== 'string' || !clientId) throw new GrantError('invalid_client', 'client_id is required');
      const hash = hashToken(raw);
      const row = (await strapi.db.query(TOKEN).findOne({ where: { tokenHash: hash }, populate: { grant: { select: ['id', 'revokedAt'] } } })) as TokenRow | null;
      if (!row || row.kind !== 'refresh' || row.revokedAt) throw new GrantError('invalid_grant', 'refresh token is not valid');
      if (row.clientId !== clientId) throw new GrantError('invalid_grant', 'refresh token was issued to another client');
      if (new Date(row.expiresAt).getTime() <= now.getTime()) throw new GrantError('invalid_grant', 'refresh token expired');
      if (resource !== undefined && resource !== row.resource) throw new GrantError('invalid_target', 'resource does not match');
      if (row.resource !== expectedResource) throw new GrantError('invalid_target', 'resource does not match');
      if (!row.grant || row.grant.revokedAt) throw new GrantError('invalid_grant', 'access was revoked');
      const granted = row.scope.split(' ');
      if (askedScope !== undefined && (typeof askedScope !== 'string' || askedScope.split(' ').filter(Boolean).some((s) => !granted.includes(s)))) {
        throw new GrantError('invalid_scope', 'scope exceeds the grant');
      }

      const grace = pluginConfig().refreshGraceSeconds * 1000;
      const rotate = await strapi.db.query(TOKEN).updateMany({ where: { id: row.id, rotatedAt: null }, data: { rotatedAt: now } });
      if (rotate.count !== 1) {
        // Already rotated: a retry within the grace gets the same answer; anything else is reuse
        const fresh = await strapi.db.query(TOKEN).findOne({ where: { id: row.id } });
        const rotatedAt = fresh?.rotatedAt ? new Date(fresh.rotatedAt).getTime() : 0;
        const kept = recent.get(hash);
        if (now.getTime() - rotatedAt <= grace && kept && kept.until > now.getTime()) return kept.answer;
        await revokeFamily(row.family, now);
        throw new GrantError('invalid_grant', 'refresh token was already used');
      }
      const scope = granted.filter((p) => p !== OFFLINE).join(' ');
      const answer = await issue(row.grant.id, clientId, row.resource, scope, true, row.family, now);
      await strapi.db.query(TOKEN).update({ where: { id: row.id }, data: { replacedBy: hashToken(answer.refresh_token as string) } });
      await strapi.db.query(GRANT).update({ where: { id: row.grant.id }, data: { lastUsedAt: now } });
      remember(hash, answer, now.getTime());
      return answer;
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
  };
};
