import { createHash, timingSafeEqual } from 'node:crypto';

/** RFC 7636: 43–128 unreserved characters. */
const PKCE = /^[A-Za-z0-9\-._~]{43,128}$/;

export const isPkceValue = (value: unknown): value is string => typeof value === 'string' && PKCE.test(value);

/** S256: BASE64URL(SHA256(verifier)) equals the challenge, compared in constant time. */
export function verifyPkce(verifier: unknown, challenge: string): boolean {
  if (!isPkceValue(verifier)) return false;
  const computed = Buffer.from(createHash('sha256').update(verifier, 'ascii').digest('base64url'));
  const expected = Buffer.from(challenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

const parse = (value: string): URL | null => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

/** An http loopback redirect (RFC 8252 §7.3): any port is accepted at authorize time. */
export function isLoopback(uri: string): boolean {
  const url = parse(uri);
  return url !== null && url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

/** A redirect URI that is acceptable at all: https or http loopback, no fragment, no userinfo. */
export function isAcceptableRedirect(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length > 2048) return false;
  const url = parse(uri);
  if (!url || url.hash || uri.includes('#') || url.username || url.password) return false;
  return url.protocol === 'https:' || isLoopback(uri);
}

/**
 * The requested redirect matches a registered one: https exactly (string equality), loopback on
 * scheme, host and path with any port (and the same query).
 */
export function matchRedirect(registered: string[], requested: unknown): boolean {
  if (!isAcceptableRedirect(requested)) return false;
  if (!isLoopback(requested)) return registered.includes(requested);
  const want = new URL(requested);
  return registered.some((r) => {
    if (!isLoopback(r)) return false;
    const have = new URL(r);
    return have.hostname === want.hostname && have.pathname === want.pathname && have.search === want.search;
  });
}

/**
 * The scope a client asked for, checked against what the server grants: the resource scope and,
 * optionally, `offline_access`. An absent scope means the resource scope. `null` when it asks for
 * anything else.
 */
export function parseScope(requested: unknown, resourceScope: string): { scope: string; offline: boolean } | null {
  if (requested === undefined || requested === null || requested === '') return { scope: resourceScope, offline: false };
  if (typeof requested !== 'string' || requested.length > 256) return null;
  const parts = requested.split(' ').filter(Boolean);
  if (parts.some((p) => p !== resourceScope && p !== 'offline_access')) return null;
  return { scope: resourceScope, offline: parts.includes('offline_access') };
}
