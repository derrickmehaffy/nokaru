import { createHash } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { CONNECTOR_PATHS, connectorKey, type McpConnector } from '../config';
import { inGoodStanding } from '../lib/standing';
import { pluginConfig } from '../routes';

const TOKEN = 'plugin::end-users-mcp.mcp-token';
const FAMILY = 'plugin::end-users-mcp.mcp-family';

/** Tokens are stored only as their SHA-256 (hex). */
export const hashToken = (raw: string): string => createHash('sha256').update(raw, 'utf8').digest('hex');

export interface AccessGrant {
  userId: number;
  userDocumentId: string;
  grantId: number;
  clientId: string;
  /** The host the user saw on the consent screen: an MCP write marks its entries with it (`byClient`). */
  clientHost: string;
  scope: string[];
  includeHealthConnect: boolean;
  /**
   * The level per area in effect now (M7, docs/contracts/mcp-write.md §1), read with the grant on
   * every call, so a change in the app reaches live tokens at once. Opaque to the plugin: the app
   * defines the areas and enforces them in its readers. Null on a grant from before areas.
   */
  areas: Record<string, string> | null;
  /** The consent wording version stored on the grant (memo 23), or null on one from before it was logged. */
  consentVersion?: string | null;
  /** The connector (OAuth resource) the grant is for (mcp-live-gym.md §7): `main` (also when absent), or `gym`. */
  connector?: McpConnector;
}

/** The connector a resource URL's path names (the gate passes one of this server's own resources). */
const connectorOfPath = (resource: string): McpConnector | null => {
  let path: string;
  try {
    path = new URL(resource).pathname;
  } catch {
    return null;
  }
  return (Object.entries(CONNECTOR_PATHS) as Array<[McpConnector, string]>).find(([, p]) => p === path)?.[0] ?? null;
};

/**
 * Whether the user may use MCP access at all right now: sharing switched on (an admin edit included,
 * SEC-036) and in good standing (not banned, an allowed role: SEC-021). The token check's rule, and
 * the live gym commands' (mcp-live-gym.md §3: a command of a user who fails it is never applied).
 */
export async function accessAllowed(strapi: Core.Strapi, userDocumentId: string, now = new Date()): Promise<boolean> {
  if (!(await strapi.plugin('end-users-mcp').service('sharing').isOn(userDocumentId))) return false;
  return inGoodStanding(strapi, userDocumentId, pluginConfig().allowedRoles, now.getTime());
}

/**
 * Looks up a presented access token. Answers the grant behind it, or null when the token is
 * unknown, not an access token, expired, revoked, issued for another resource (audience), or its
 * grant is revoked or is for another connector, or its user is gone, banned or no longer holds an allowed role (SEC-021: checked
 * on every call, so a demotion or a ban takes effect at once). An end-users session token or a
 * Strapi JWT is simply unknown here.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async verifyAccess(raw: string, resource: string, now = new Date()): Promise<AccessGrant | null> {
    if (!raw || raw.length > 512) return null;
    const row = (await strapi.db.query(TOKEN).findOne({
      where: { tokenHash: hashToken(raw) },
      populate: { grant: { populate: { user: { select: ['id', 'documentId'] } } } },
    })) as null | {
      kind: string;
      family: string;
      resource: string;
      scope: string | null;
      clientId: string;
      expiresAt: string | Date;
      revokedAt: string | Date | null;
      grant: null | {
        id: number;
        clientHost: string | null;
        revokedAt: string | Date | null;
        includeHealthConnect: boolean | null;
        areas: unknown;
        consentVersion?: string | null;
        connector?: string | null;
        user: null | { id: number; documentId: string };
      };
    };
    if (!row || row.kind !== 'access' || row.revokedAt) return null;
    if (new Date(row.expiresAt).getTime() <= now.getTime()) return null;
    if (row.resource !== resource) return null;
    // SEC-020: a revoked family takes every token of it, including one written during the revocation
    const family = await strapi.db.query(FAMILY).findOne({ where: { family: row.family }, select: ['revokedAt'] });
    if (family?.revokedAt) return null;
    const grant = row.grant;
    if (!grant || grant.revokedAt || !grant.user) return null;
    // A grant belongs to one connector: a token for it is valid only at that connector's resource
    const connector = connectorOfPath(resource);
    if (!connector || connectorKey(grant.connector) !== connector) return null;
    // mcp-one-connector.md §7: past its connector's cutoff, the grant is ended and the token refused
    if (await strapi.plugin('end-users-mcp').service('registry').pastCutoff(connector, { id: grant.id, userId: grant.user.id, clientId: row.clientId, areas: grant.areas }, now)) return null;
    // SEC-036: sharing switched off (an admin edit included) ends access too
    if (!(await accessAllowed(strapi, grant.user.documentId, now))) {
      // SEC-033: durable, so a ban written straight to the database and lifted later doesn't bring the tokens back
      await strapi.plugin('end-users-mcp').service('oauth').revokeUser(grant.user.id, now);
      return null;
    }
    // Only a stored null is the legacy grant; anything else that isn't a plain object (a string,
    // an array) is malformed and reads as no areas at all: fail closed, never open (security)
    const stored = grant.areas === null || grant.areas === undefined ? null : typeof grant.areas === 'object' && !Array.isArray(grant.areas) ? (grant.areas as Record<string, string>) : {};
    // mcp-food-profile.md §2: the app's per-user filter, before anything else sees the grant
    const areas = (await strapi.plugin('end-users-mcp').service('registry').filterAreas(grant.user.id, stored)) as Record<string, string> | null;
    return {
      userId: grant.user.id,
      userDocumentId: grant.user.documentId,
      grantId: grant.id,
      clientId: row.clientId,
      clientHost: String(grant.clientHost ?? '').slice(0, 255),
      scope: (row.scope ?? '').split(' ').filter(Boolean),
      includeHealthConnect: Boolean(grant.includeHealthConnect),
      areas,
      consentVersion: typeof grant.consentVersion === 'string' ? grant.consentVersion : null,
      connector,
    };
  },
});
