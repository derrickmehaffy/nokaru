import { randomBytes } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { ClientError, checkClientIdUrl, fetchClientMetadata, nodeTransport, type Transport } from '../lib/cimd';
import { isAcceptableRedirect, isLoopback } from '../lib/oauth-params';
import { createRateLimiter } from '../lib/rate-limit';
import { pluginConfig } from '../routes';

const CLIENT = 'plugin::end-users-mcp.mcp-client';
/** Per host and minute: 7 fetches for client IDs not seen before, 3 kept for known ones (10 in all). */
const unknownFetchLimiter = createRateLimiter({ max: 7, windowMs: 60_000 });
const knownFetchLimiter = createRateLimiter({ max: 3, windowMs: 60_000 });
const DAY = 24 * 60 * 60 * 1000;

export interface ResolvedClient {
  clientId: string;
  kind: 'cimd' | 'dcr';
  clientName: string | null;
  /** The host the consent screen names: the client_id host (CIMD), or the redirect host (DCR). */
  clientHost: string;
  redirectUris: string[];
  /** Every redirect is loopback: any app on the computer could receive the code. */
  loopbackOnly: boolean;
}

type Row = { id: number; clientId: string; kind: 'cimd' | 'dcr'; clientName: string | null; clientHost: string | null; redirectUris: string[]; expiresAt: string | Date };

const resolved = (row: Row): ResolvedClient => ({
  clientId: row.clientId,
  kind: row.kind,
  clientName: row.clientName,
  clientHost: row.clientHost ?? '',
  redirectUris: row.redirectUris,
  loopbackOnly: row.redirectUris.every(isLoopback),
});

/**
 * The clients: client ID metadata documents (fetched from allowlisted hosts and cached; failures
 * are never cached) and, as the fallback, dynamically registered clients (restricted redirects,
 * expiring when unused).
 */
export default ({ strapi }: { strapi: Core.Strapi }) => ({
  /** The network the CIMD fetcher uses. Tests replace it. */
  transport: nodeTransport as Transport,

  async resolve(clientId: unknown, now = new Date()): Promise<ResolvedClient> {
    if (typeof clientId !== 'string' || !clientId || clientId.length > 512) throw new ClientError('invalid_client', 'client_id is missing');
    const query = strapi.db.query(CLIENT);
    const row = (await query.findOne({ where: { clientId } })) as Row | null;
    const live = row && new Date(row.expiresAt).getTime() > now.getTime();

    if (!clientId.startsWith('https://')) {
      if (!row || row.kind !== 'dcr' || !live) throw new ClientError('invalid_client', 'unknown client');
      return resolved(row);
    }
    // SEC-032: the URL and the allowlist are checked before any cached row is used, live or stale
    // (a host taken off the list stops working at once; a malformed URL is a 400, never a 500)
    const config = pluginConfig();
    const url = checkClientIdUrl(clientId, config.allowedClientIdHosts);
    const cached = row && row.kind === 'cimd' ? row : null;
    if (cached && live) return resolved(cached);

    // D9 / SEC-025 / SEC-032: per host, part of the fetch budget is kept for clients already known,
    // so a flood of unknown client IDs can't stop a known one from refreshing. With its share spent,
    // a known client keeps its stale document, but only up to maxCacheSeconds past its expiry.
    const host = url.hostname.toLowerCase();
    const allowed = (cached ? knownFetchLimiter : unknownFetchLimiter).consume(host).ok;
    if (!allowed) {
      const staleFor = cached ? now.getTime() - new Date(cached.expiresAt).getTime() : Infinity;
      if (cached && staleFor <= config.cimd.maxCacheSeconds * 1000) return resolved(cached);
      throw new ClientError('invalid_client', 'too many client metadata fetches; try again in a minute');
    }
    const { metadata, ttlSeconds } = await fetchClientMetadata(clientId, {
      allowedHosts: config.allowedClientIdHosts,
      transport: this.transport,
      ...config.cimd,
    });
    const data = {
      clientId,
      kind: 'cimd' as const,
      clientName: metadata.clientName,
      clientHost: new URL(clientId).hostname,
      redirectUris: metadata.redirectUris,
      fetchedAt: now,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    };
    const saved = (row ? await query.update({ where: { id: row.id }, data }) : await query.create({ data })) as Row;
    return resolved(saved);
  },

  /** RFC 7591 registration for public clients, redirects restricted to the allowed hosts and loopback. */
  async register(body: unknown, now = new Date()) {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const config = pluginConfig();
    const uris = input.redirect_uris;
    const allowed = (uri: unknown) =>
      isAcceptableRedirect(uri) && (isLoopback(uri) || config.allowedRedirectHosts.map((h) => h.toLowerCase()).includes(new URL(uri).hostname.toLowerCase()));
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every(allowed)) {
      throw new ClientError('invalid_redirect_uri', 'redirect_uris must be on an allowed host or loopback');
    }
    // SEC-024: a client is either a hosted callback or a local tool, never both
    const loopbacks = (uris as string[]).filter((u) => isLoopback(u)).length;
    if (loopbacks > 0 && loopbacks < uris.length) throw new ClientError('invalid_redirect_uri', 'redirect_uris cannot mix loopback and hosted addresses');
    const method = input.token_endpoint_auth_method;
    if (method !== undefined && method !== 'none') throw new ClientError('invalid_client_metadata', 'only public clients (none) can register');
    const grantTypes = input.grant_types ?? ['authorization_code', 'refresh_token'];
    if (!Array.isArray(grantTypes) || !grantTypes.every((g) => g === 'authorization_code' || g === 'refresh_token') || !grantTypes.includes('authorization_code')) {
      throw new ClientError('invalid_client_metadata', 'grant_types must be authorization_code and refresh_token');
    }
    const responseTypes = input.response_types ?? ['code'];
    if (!Array.isArray(responseTypes) || responseTypes.length !== 1 || responseTypes[0] !== 'code') {
      throw new ClientError('invalid_client_metadata', 'response_types must be code');
    }
    const clientName = typeof input.client_name === 'string' ? input.client_name.trim().slice(0, 100) || null : null;
    const clientId = `dcr_${randomBytes(24).toString('base64url')}`;
    const firstHttps = (uris as string[]).find((u) => !isLoopback(u));
    await strapi.db.query(CLIENT).create({
      data: {
        clientId,
        kind: 'dcr',
        clientName,
        clientHost: firstHttps ? new URL(firstHttps).hostname : 'localhost',
        redirectUris: uris,
        fetchedAt: now,
        expiresAt: new Date(now.getTime() + config.dcrExpiryDays * DAY),
      },
    });
    return {
      client_id: clientId,
      client_id_issued_at: Math.floor(now.getTime() / 1000),
      client_name: clientName ?? undefined,
      redirect_uris: uris,
      grant_types: grantTypes,
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  },

  /** A registered client was used: it lives another dcrExpiryDays. */
  async touch(clientId: string, now = new Date()) {
    const row = (await strapi.db.query(CLIENT).findOne({ where: { clientId } })) as Row | null;
    if (!row) return;
    const data: Record<string, unknown> = { lastUsedAt: now };
    if (row.kind === 'dcr') data.expiresAt = new Date(now.getTime() + pluginConfig().dcrExpiryDays * DAY);
    await strapi.db.query(CLIENT).update({ where: { id: row.id }, data });
  },
});
