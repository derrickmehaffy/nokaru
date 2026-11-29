/**
 * SEC-019: a custom-scheme link only navigates. expo-router maps
 * `nokaru://api/auth/verify-email?token=…` (and `nokaru:///api/auth/…`) to the
 * App Link route, which verifies at once. Any app can open a nokaru:// link,
 * so every incoming URL that isn't https is sent to the tap-to-verify screen
 * instead (query string kept). Only the https App Link, on the verified
 * domain, auto-verifies. Reset links only prefill, so they stay as they are.
 */
const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const VERIFY = /^\/*(?:--\/+)?api\/+auth\/+verify-email(?=[/?#]|$)\/*/i;

/** The path part of a non-https URL as expo-router reads it (a custom scheme's "host" is a path segment). */
function pathOf(url: string, scheme: string | null): string {
  if (!scheme) return url;
  const rest = url.slice(scheme.length + 1);
  if (scheme === 'http') return rest.replace(/^\/\/[^/?#]*/, '');
  return rest.replace(/^\/\//, '/');
}

export function toTapToVerify(url: string): string {
  const scheme = SCHEME.exec(url)?.[1].toLowerCase() ?? null;
  if (scheme === 'https') return url;
  const path = pathOf(url, scheme);
  const m = VERIFY.exec(path);
  if (!m) return url;
  const rest = path.slice(m[0].length);
  const query = rest.startsWith('?') ? rest.replace(/#.*$/, '') : '';
  return `/verify-email${query}`;
}

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return toTapToVerify(path);
  } catch {
    return path;
  }
}
