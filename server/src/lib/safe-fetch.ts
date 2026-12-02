import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

import { Agent, request } from 'undici';

/**
 * The guarded fetch behind recipe import from a link (docs/contracts/recipe-import.md §5): a public
 * https page and nothing else. Every failure is an {@link ImportFailed}, one error for the caller,
 * whatever went wrong. Nothing here logs the address.
 */

/** Every failure to fetch, whatever the cause (§5.1: one code, `import_failed`). */
export class ImportFailed extends Error {
  constructor(readonly why: string) {
    super('import_failed');
    this.name = 'ImportFailed';
  }
}

export const FETCH_LIMITS = { maxRedirects: 3, maxBytes: 2 * 1024 * 1024 } as const;
const HTML_TYPES = ['text/html', 'application/xhtml+xml'];
const USER_AGENT = 'Nokaru-RecipeImport/1.0';
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

// ---------------------------------------------------------------------------------------------
// §5.3: which addresses may be connected to: public unicast only

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], // this network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, the cloud metadata address included
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast included
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
/**
 * IPv6 is an allowlist: only global unicast (2000::/3) is public, minus the special ranges inside it.
 * Everything outside it (unspecified, loopback, IPv4-compatible ::/96, SIIT, unique-local, site-local,
 * link-local, multicast, discard, local NAT64) is refused by not being in it.
 */
const globalUnicast = new BlockList();
globalUnicast.addSubnet('2000::', 3, 'ipv6');
for (const [net, prefix] of [
  ['2001::', 23], // IETF protocol assignments: Teredo (2001::/32, an IPv4 hidden inside), benchmarking, ORCHID
  ['2001:db8::', 32], // documentation
  ['3fff::', 20], // documentation (RFC 9637)
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** The IPv4 address inside an IPv6 one that carries it (IPv4-mapped, NAT64, 6to4), or null. */
function embeddedIpv4(address: string): string | null {
  const words = expandIpv6(address);
  if (!words) return null;
  const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  // ::ffff:a.b.c.d (IPv4-mapped)
  if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) return v4(words[6], words[7]);
  // 64:ff9b::a.b.c.d (NAT64)
  if (words[0] === 0x64 && words[1] === 0xff9b && words.slice(2, 6).every((w) => w === 0)) return v4(words[6], words[7]);
  // 2002:AABB:CCDD::/16 (6to4)
  if (words[0] === 0x2002) return v4(words[1], words[2]);
  return null;
}

/** An IPv6 address as its eight 16-bit words, or null. */
function expandIpv6(address: string): number[] | null {
  if (isIP(address) !== 6) return null;
  let text = address.toLowerCase();
  // A dotted IPv4 tail becomes two words
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split('::');
  const part = (p: string | undefined) => (p ? p.split(':').map((w) => parseInt(w, 16)) : []);
  const front = part(head);
  const back = part(tail);
  const words = tail === undefined ? front : [...front, ...Array(8 - front.length - back.length).fill(0), ...back];
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : null;
}

/** Whether an address is public unicast (§5.3). IPv4 carried inside IPv6 is judged as itself. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family !== 6) return false;
  const inner = embeddedIpv4(address);
  if (inner) return isPublicAddress(inner);
  return globalUnicast.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

// ---------------------------------------------------------------------------------------------
// §5.2: which addresses may be asked for at all, before any lookup

/** The hosts that are this server's own (§5.2): never fetched. */
export function ownHosts(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const hosts = new Set(['nokaru.app', 'api.nokaru.app']);
  for (const value of [env.NOKARU_PUBLIC_URL, env.CLOUD_APP_URL, env.PUBLIC_URL]) {
    try {
      if (value) hosts.add(new URL(value).hostname.toLowerCase());
    } catch {
      // not a URL: nothing to add
    }
  }
  return hosts;
}

/** A URL's host as the checks compare it: lowercase, punycode (the WHATWG parse does both), no trailing dots. */
const normalHost = (url: URL) => url.hostname.toLowerCase().replace(/\.+$/, '');

/** A host written as a number: dotted, a single decimal, octal or hex (`2130706433`, `0x7f.1`, `0177.0.0.1`). */
const numericHost = (host: string) => host.split('.').every((label) => /^(0x[0-9a-f]*|[0-9]+)$/i.test(label));

/**
 * The URL, checked before any lookup (§5.2), as a URL to fetch; throws {@link ImportFailed}. https and
 * port 443 only; no user name or password; a DNS name that isn't an IP in any notation, has at least
 * two labels, isn't local or internal, isn't ours, and is at most 253 characters.
 */
export function checkUrl(input: string, own = ownHosts()): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new ImportFailed('not a url');
  }
  if (url.protocol !== 'https:') throw new ImportFailed('scheme');
  if (url.port !== '' && url.port !== '443') throw new ImportFailed('port');
  if (url.username || url.password) throw new ImportFailed('userinfo');
  // Normalised before any string check: the WHATWG parse has already lowercased it and turned an
  // internationalised name into punycode; every trailing dot goes too (`nokaru.app.`, `localhost..`)
  const host = normalHost(url);
  if (host.split('.').some((label) => label === '')) throw new ImportFailed('host');
  if (host.startsWith('[') || isIP(host) || numericHost(host)) throw new ImportFailed('ip literal');
  if (host.length > 253 || !host.includes('.')) throw new ImportFailed('host');
  if (host === 'localhost' || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) throw new ImportFailed('local host');
  if (own.has(host)) throw new ImportFailed('own host');
  return url;
}

/** The host of the URL the user sent, for `site` (§5.1): plain, lowercase, at most 100, else null. */
export function siteOf(url: URL): string | null {
  const host = normalHost(url);
  return host.length <= 100 ? host : null;
}

// ---------------------------------------------------------------------------------------------
// §5.3–§5.4: the connection

type Resolve = (hostname: string, callback: (error: Error | null, addresses: LookupAddress[]) => void) => void;
const systemResolve: Resolve = (hostname, callback) => dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => callback(error, addresses ?? []));

/**
 * The connection's own lookup (§5.3): resolves the name and refuses it unless **every** address is
 * public; the socket connects only to an address this checked. Used on every hop.
 */
export function checkedLookup(resolve: Resolve = systemResolve): LookupFunction {
  return ((hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    resolve(hostname, (error, addresses) => {
      if (error) return callback(new ImportFailed('dns'));
      if (addresses.length === 0 || !addresses.every((a) => isPublicAddress(a.address))) return callback(new ImportFailed('blocked address'));
      if (options?.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  }) as unknown as LookupFunction;
}

/**
 * A dispatcher for one import only (§5.4): the checked lookup, TLS verification on, no proxy from the
 * environment (an undici Agent never reads HTTP(S)_PROXY), and closed after the import, so no
 * connection is kept for another user's import.
 */
export function importDispatcher(resolve?: Resolve): Agent {
  return new Agent({ connect: { lookup: checkedLookup(resolve), rejectUnauthorized: true }, pipelining: 0, keepAliveTimeout: 1, keepAliveMaxTimeout: 1 });
}

/** One HTTP hop, as the fetch sees it (a seam for tests). */
export interface Hop {
  status: number;
  location?: string;
  contentType?: string;
  body: AsyncIterable<Uint8Array>;
  close(): Promise<void>;
}
export type HopFn = (url: URL, signal: AbortSignal) => Promise<Hop>;

/** The real hop: a GET through the import's own dispatcher, no redirect followed, no cookies or Referer. */
export const undiciHop = (dispatcher: Agent): HopFn => async (url, signal) => {
  const res = await request(url, {
    method: 'GET',
    dispatcher,
    signal,
    maxRedirections: 0,
    headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml', 'accept-encoding': 'identity' },
  });
  // fetchPage closes a body it doesn't read (a redirect, another status, another type, past 2 MB),
  // and the deadline can abort one. Destroying or aborting an undici body emits 'error', so the body
  // always has a listener; a body being read still rejects its own for-await, which fetchPage turns
  // into ImportFailed.
  res.body.on('error', () => {});
  const header = (name: string) => {
    const value = res.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  return {
    status: res.statusCode,
    location: header('location'),
    contentType: header('content-type'),
    body: res.body,
    close: async () => {
      res.body.destroy();
    },
  };
};

/**
 * Fetches a page (§5.4): the URL checked (§5.2), at most 3 redirects each checked again in full and
 * https only, an html or xhtml type before the body is read, and the body cut off past 2 MB. The
 * `signal` carries the one deadline of the whole import. Answers the page's text; throws
 * {@link ImportFailed} for anything else.
 */
export async function fetchPage(start: URL, hop: HopFn, signal: AbortSignal, own = ownHosts()): Promise<string> {
  let url = start;
  for (let redirects = 0; ; redirects++) {
    let res: Hop;
    try {
      res = await hop(url, signal);
    } catch (error) {
      throw error instanceof ImportFailed ? error : new ImportFailed('request');
    }
    if (res.status >= 300 && res.status < 400) {
      await res.close();
      if (redirects >= FETCH_LIMITS.maxRedirects) throw new ImportFailed('too many redirects');
      if (!res.location) throw new ImportFailed('redirect without location');
      let next: URL;
      try {
        next = new URL(res.location, url);
      } catch {
        throw new ImportFailed('bad redirect');
      }
      url = checkUrl(next.href, own);
      continue;
    }
    if (res.status !== 200) {
      await res.close();
      throw new ImportFailed('status');
    }
    const type = (res.contentType ?? '').split(';')[0].trim().toLowerCase();
    if (!HTML_TYPES.includes(type)) {
      await res.close();
      throw new ImportFailed('type');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of res.body) {
        size += chunk.byteLength;
        if (size > FETCH_LIMITS.maxBytes) {
          await res.close();
          throw new ImportFailed('too big');
        }
        chunks.push(Buffer.from(chunk));
      }
    } catch (error) {
      throw error instanceof ImportFailed ? error : new ImportFailed('read');
    }
    return Buffer.concat(chunks).toString('utf8');
  }
}
