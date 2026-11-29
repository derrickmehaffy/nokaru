// Parsed by regex rather than `URL`: React Native's URL polyfill is incomplete
// (hostname access has historically thrown), and we want strict, predictable rules.
const URL_RE = /^(https?):\/\/([^/?#@\s]+)(?:[/?#]\S*)?$/i;

function isPrivateIPv4(host: string): boolean {
  // Leading-zero octets are octal to real resolvers (010.0.0.1 is 8.0.0.1): reject them.
  const m = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.exec(host);
  if (!m) return false;
  const o = m.slice(1).map(Number);
  if (o.some((n) => n > 255)) return false;
  const [a, b] = o;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * https: any host. http: only localhost, 127.0.0.1, 10.0.2.2 (emulator host)
 * and RFC 1918 addresses. Userinfo (`user@host`), other schemes and invalid
 * URLs are rejected.
 */
export function isAllowedServerUrl(url: string): boolean {
  const m = URL_RE.exec(url.trim());
  if (!m) return false;
  const scheme = m[1].toLowerCase();
  const authority = m[2];
  // IPv6 literals and anything with a colon-less host only: split optional :port.
  const hp = /^([^:]+)(?::(\d{1,5}))?$/.exec(authority);
  if (!hp) return false;
  const host = hp[1].toLowerCase();
  if (hp[2] !== undefined) {
    const port = Number(hp[2]);
    if (port < 1 || port > 65535) return false;
  }
  if (scheme === 'https') return true;
  return host === 'localhost' || host === '127.0.0.1' || host === '10.0.2.2' || isPrivateIPv4(host);
}
