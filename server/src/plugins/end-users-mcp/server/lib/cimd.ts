import { promises as dns } from 'node:dns';
import https from 'node:https';

import { isAcceptableRedirect } from './oauth-params';
import { isPublicAddress } from './ip-policy';

export class ClientError extends Error {
  constructor(readonly code: 'invalid_client' | 'invalid_client_metadata' | 'invalid_redirect_uri', message: string) {
    super(message);
  }
}

export interface ClientMetadata {
  clientId: string;
  clientName: string | null;
  redirectUris: string[];
}

export interface FetchResult {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** How the fetcher reaches the network. Swappable for tests. */
export interface Transport {
  lookup(hostname: string): Promise<Array<{ address: string; family: number }>>;
  /** GET `url`, connecting only to `address` (the pinned, checked one). Never follows redirects. */
  get(url: URL, pin: { address: string; family: number }, limits: { timeoutMs: number; maxBytes: number }): Promise<FetchResult>;
}

export const nodeTransport: Transport = {
  lookup: (hostname) => dns.lookup(hostname, { all: true, verbatim: true }),
  get: (url, pin, { timeoutMs, maxBytes }) =>
    new Promise((resolve, reject) => {
      const req = https.request(
        url,
        {
          method: 'GET',
          headers: { accept: 'application/json', 'user-agent': 'end-users-mcp' },
          // The connection goes to the address already checked, whatever DNS says now
          lookup: ((_host: string, options: { all?: boolean }, cb: (...args: unknown[]) => void) =>
            options?.all ? cb(null, [pin]) : cb(null, pin.address, pin.family)) as never,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) {
              req.destroy(new ClientError('invalid_client', 'client metadata document too large'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
          res.on('error', reject);
        }
      );
      const deadline = setTimeout(() => req.destroy(new ClientError('invalid_client', 'client metadata fetch timed out')), timeoutMs);
      req.on('close', () => clearTimeout(deadline));
      req.on('error', reject);
      req.end();
    }),
};

/**
 * The checks on a client ID before anything is fetched (draft-ietf-oauth-client-id-metadata-document):
 * https, a host on the allowlist, no userinfo, fragment or dot segments (the URL must already be
 * in normal form), and a path other than `/`.
 */
export function checkClientIdUrl(clientId: string, allowedHosts: string[]): URL {
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    throw new ClientError('invalid_client', 'client_id is not a URL');
  }
  if (url.protocol !== 'https:') throw new ClientError('invalid_client', 'client_id must be https');
  if (url.username || url.password || clientId.includes('#')) throw new ClientError('invalid_client', 'client_id has userinfo or a fragment');
  if (url.href !== clientId) throw new ClientError('invalid_client', 'client_id is not in normal form');
  if (url.pathname === '/' || url.pathname === '') throw new ClientError('invalid_client', 'client_id needs a path');
  if (!allowedHosts.map((h) => h.toLowerCase()).includes(url.hostname.toLowerCase())) {
    throw new ClientError('invalid_client', 'client_id host is not allowed');
  }
  return url;
}

/** Seconds to cache from Cache-Control, clamped to [min, max]. */
export function cacheSeconds(header: string | string[] | undefined, min: number, max: number): number {
  const value = Array.isArray(header) ? header.join(',') : (header ?? '');
  const match = /(?:^|,)\s*max-age\s*=\s*(\d+)/i.exec(value);
  const asked = match ? Number(match[1]) : min;
  return Math.min(max, Math.max(min, asked));
}

/** Validates a fetched document. */
export function parseClientMetadata(clientId: string, body: string): ClientMetadata {
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(body);
  } catch {
    throw new ClientError('invalid_client_metadata', 'client metadata is not JSON');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new ClientError('invalid_client_metadata', 'client metadata is not an object');
  if (doc.client_id !== clientId) throw new ClientError('invalid_client_metadata', 'client_id does not match the document URL');
  if ('client_secret' in doc || 'client_secret_expires_at' in doc) throw new ClientError('invalid_client_metadata', 'a public client has no secret');
  const method = doc.token_endpoint_auth_method;
  if (method !== undefined && method !== 'none') throw new ClientError('invalid_client_metadata', 'token_endpoint_auth_method must be none');
  const uris = doc.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every(isAcceptableRedirect)) {
    throw new ClientError('invalid_client_metadata', 'redirect_uris must be https or loopback URLs');
  }
  const grantTypes = doc.grant_types;
  if (grantTypes !== undefined && (!Array.isArray(grantTypes) || !grantTypes.includes('authorization_code'))) {
    throw new ClientError('invalid_client_metadata', 'grant_types must include authorization_code');
  }
  const name = typeof doc.client_name === 'string' ? doc.client_name.trim().slice(0, 100) : null;
  return { clientId, clientName: name || null, redirectUris: uris as string[] };
}

/**
 * Fetches and checks a client ID metadata document: the URL checks, then DNS resolved once, every
 * address checked public, the first pinned for the connection; no redirects, a size cap and a
 * deadline. Answers the metadata and how long it may be cached.
 */
export async function fetchClientMetadata(
  clientId: string,
  opts: { allowedHosts: string[]; transport: Transport; timeoutMs: number; maxBytes: number; minCacheSeconds: number; maxCacheSeconds: number }
): Promise<{ metadata: ClientMetadata; ttlSeconds: number }> {
  const url = checkClientIdUrl(clientId, opts.allowedHosts);
  const addresses = await opts.transport.lookup(url.hostname).catch(() => {
    throw new ClientError('invalid_client', 'client_id host does not resolve');
  });
  if (addresses.length === 0 || !addresses.every((a) => isPublicAddress(a.address))) {
    throw new ClientError('invalid_client', 'client_id host resolves to a non-public address');
  }
  let res: FetchResult;
  try {
    res = await opts.transport.get(url, addresses[0], { timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes });
  } catch (error) {
    if (error instanceof ClientError) throw error;
    throw new ClientError('invalid_client', 'client metadata fetch failed');
  }
  if (res.status >= 300 && res.status < 400) throw new ClientError('invalid_client', 'client metadata redirects are not followed');
  if (res.status !== 200) throw new ClientError('invalid_client', 'client metadata fetch failed');
  if (Buffer.byteLength(res.body, 'utf8') > opts.maxBytes) throw new ClientError('invalid_client', 'client metadata document too large');
  const metadata = parseClientMetadata(clientId, res.body);
  return { metadata, ttlSeconds: cacheSeconds(res.headers['cache-control'], opts.minCacheSeconds, opts.maxCacheSeconds) };
}
