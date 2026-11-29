import { createHash } from 'node:crypto';

import type { Core } from '@strapi/strapi';

const TOKEN = 'plugin::end-users-mcp.mcp-token';

/** Tokens are stored only as their SHA-256 (hex). */
export const hashToken = (raw: string): string => createHash('sha256').update(raw, 'utf8').digest('hex');

export interface AccessGrant {
  userId: number;
  grantId: number;
  clientId: string;
  scope: string[];
  includeHealthConnect: boolean;
}

/**
 * Looks up a presented access token. Answers the grant behind it, or null when the token is
 * unknown, not an access token, expired, revoked, issued for another resource (audience), or its
 * grant is revoked or has no user.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async verifyAccess(raw: string, resource: string, now = new Date()): Promise<AccessGrant | null> {
    if (!raw || raw.length > 512) return null;
    const row = (await strapi.db.query(TOKEN).findOne({
      where: { tokenHash: hashToken(raw) },
      populate: { grant: { populate: { user: { select: ['id'] } } } },
    })) as null | {
      kind: string;
      resource: string;
      scope: string | null;
      clientId: string;
      expiresAt: string | Date;
      revokedAt: string | Date | null;
      grant: null | { id: number; revokedAt: string | Date | null; includeHealthConnect: boolean | null; user: null | { id: number } };
    };
    if (!row || row.kind !== 'access' || row.revokedAt) return null;
    if (new Date(row.expiresAt).getTime() <= now.getTime()) return null;
    if (row.resource !== resource) return null;
    const grant = row.grant;
    if (!grant || grant.revokedAt || !grant.user) return null;
    return {
      userId: grant.user.id,
      grantId: grant.id,
      clientId: row.clientId,
      scope: (row.scope ?? '').split(' ').filter(Boolean),
      includeHealthConnect: Boolean(grant.includeHealthConnect),
    };
  },
});
