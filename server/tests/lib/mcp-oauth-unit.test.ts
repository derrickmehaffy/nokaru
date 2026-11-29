import { createHash } from 'node:crypto';

import { cacheSeconds, checkClientIdUrl, fetchClientMetadata, type Transport } from '../../src/plugins/end-users-mcp/server/lib/cimd';
import { isPublicAddress } from '../../src/plugins/end-users-mcp/server/lib/ip-policy';
import { matchRedirect, parseScope, verifyPkce } from '../../src/plugins/end-users-mcp/server/lib/oauth-params';

const CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const doc = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ client_id: CLIENT_ID, client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none', ...over });

/** A transport that answers `addresses` for DNS and `reply` for the GET, and records what was fetched. */
const fake = (addresses: string[], reply: Partial<{ status: number; headers: Record<string, string>; body: string }> | Error = {}) => {
  const fetched: string[] = [];
  const transport: Transport = {
    lookup: async () => addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    get: async (url) => {
      fetched.push(url.toString());
      if (reply instanceof Error) throw reply;
      return { status: reply.status ?? 200, headers: reply.headers ?? { 'content-type': 'application/json' }, body: reply.body ?? doc() };
    },
  };
  return { transport, fetched };
};
const opts = (transport: Transport) => ({ allowedHosts: ['claude.ai'], transport, timeoutMs: 2000, maxBytes: 5120, minCacheSeconds: 300, maxCacheSeconds: 86400 });

describe('PKCE S256', () => {
  const verifier = 'a'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  it('the right verifier passes; a wrong, short or missing one fails', () => {
    expect(verifyPkce(verifier, challenge)).toBe(true);
    expect(verifyPkce('b'.repeat(43), challenge)).toBe(false);
    expect(verifyPkce('a'.repeat(42), challenge)).toBe(false);
    expect(verifyPkce(undefined, challenge)).toBe(false);
  });
});

describe('redirect matching', () => {
  const registered = ['https://claude.ai/api/mcp/auth_callback', 'http://127.0.0.1/callback'];
  it('https must match exactly', () => {
    expect(matchRedirect(registered, 'https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(matchRedirect(registered, 'https://claude.ai/api/mcp/auth_callback/')).toBe(false);
    expect(matchRedirect(registered, 'https://claude.ai/api/mcp/auth_callback?x=1')).toBe(false);
    expect(matchRedirect(registered, 'https://evil.example.test/api/mcp/auth_callback')).toBe(false);
  });
  it('loopback matches on any port, same host and path', () => {
    expect(matchRedirect(registered, 'http://127.0.0.1:53682/callback')).toBe(true);
    expect(matchRedirect(registered, 'http://127.0.0.1:53682/other')).toBe(false);
    expect(matchRedirect(registered, 'http://localhost:53682/callback')).toBe(false);
  });
  it('fragments, userinfo and plain http are refused', () => {
    expect(matchRedirect(['https://a.example.test/cb#x'], 'https://a.example.test/cb#x')).toBe(false);
    expect(matchRedirect(['https://u@a.example.test/cb'], 'https://u@a.example.test/cb')).toBe(false);
    expect(matchRedirect(['http://a.example.test/cb'], 'http://a.example.test/cb')).toBe(false);
  });
});

describe('scope', () => {
  it('the resource scope and offline_access only', () => {
    expect(parseScope(undefined, ['nokaru.read'])).toEqual({ scope: 'nokaru.read', offline: false });
    expect(parseScope('nokaru.read offline_access', ['nokaru.read'])).toEqual({ scope: 'nokaru.read', offline: true });
    expect(parseScope('nokaru.write', ['nokaru.read'])).toBeNull();
    // With a write scope configured: asked for, it's added to the base one (never instead of it)
    expect(parseScope('nokaru.write offline_access', ['nokaru.read', 'nokaru.write'])).toEqual({ scope: 'nokaru.read nokaru.write', offline: true });
    expect(parseScope('nokaru.read', ['nokaru.read', 'nokaru.write'])).toEqual({ scope: 'nokaru.read', offline: false });
  });
});

describe('IP policy', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2001:db8::1', '224.0.0.1', 'not-an-ip'])(
    '%s is not public',
    (address) => expect(isPublicAddress(address)).toBe(false)
  );
  it.each(['160.79.104.10', '2607:6bc0::10'])('%s is public', (address) => expect(isPublicAddress(address)).toBe(true));
});

describe('CIMD fetch (SSRF)', () => {
  it('a host not on the allowlist is never fetched', async () => {
    const { transport, fetched } = fake(['160.79.104.10']);
    await expect(fetchClientMetadata('https://evil.example.test/client', opts(transport))).rejects.toThrow(/not allowed/);
    expect(fetched).toEqual([]);
  });

  it.each([
    ['http://claude.ai/client', /https/],
    ['https://user@claude.ai/client', /userinfo/],
    ['https://claude.ai/client#x', /fragment/],
    ['https://claude.ai/a/../client', /normal form/],
    ['https://claude.ai/', /path/],
  ])('%s is refused before any fetch', (clientId, message) => {
    expect(() => checkClientIdUrl(clientId, ['claude.ai'])).toThrow(message);
  });

  it.each(['127.0.0.1', '10.0.0.5', '169.254.169.254', '::ffff:127.0.0.1', '::1'])('a host resolving to %s is refused (DNS rebinding), with no fetch', async (address) => {
    const { transport, fetched } = fake([address]);
    await expect(fetchClientMetadata(CLIENT_ID, opts(transport))).rejects.toThrow(/non-public/);
    expect(fetched).toEqual([]);
  });

  it('one private address among public ones is refused', async () => {
    const { transport } = fake(['160.79.104.10', '10.0.0.5']);
    await expect(fetchClientMetadata(CLIENT_ID, opts(transport))).rejects.toThrow(/non-public/);
  });

  it('a redirect is refused, not followed', async () => {
    const { transport } = fake(['160.79.104.10'], { status: 302, headers: { location: 'http://127.0.0.1/' } });
    await expect(fetchClientMetadata(CLIENT_ID, opts(transport))).rejects.toThrow(/redirects/);
  });

  it('more than 5 KB is refused', async () => {
    const { transport } = fake(['160.79.104.10'], { body: doc({ client_name: 'x'.repeat(6000) }) });
    await expect(fetchClientMetadata(CLIENT_ID, opts(transport))).rejects.toThrow(/too large/);
  });

  it('a timeout (a transport error) fails', async () => {
    const { transport } = fake(['160.79.104.10'], new Error('ETIMEDOUT'));
    await expect(fetchClientMetadata(CLIENT_ID, opts(transport))).rejects.toThrow(/fetch failed/);
  });

  it('client_id must equal the URL; a secret or a secret method is refused', async () => {
    for (const body of [doc({ client_id: 'https://claude.ai/other' }), doc({ client_secret: 's' }), doc({ token_endpoint_auth_method: 'client_secret_basic' })]) {
      const { transport } = fake(['160.79.104.10'], { body });
      await expect(fetchClientMetadata(CLIENT_ID, opts(transport))).rejects.toThrow();
    }
  });

  it('a valid document passes, cached within its min and max', async () => {
    const { transport } = fake(['160.79.104.10'], { headers: { 'cache-control': 'max-age=60' } });
    const { metadata, ttlSeconds } = await fetchClientMetadata(CLIENT_ID, opts(transport));
    expect(metadata).toEqual({ clientId: CLIENT_ID, clientName: 'Claude', redirectUris: ['https://claude.ai/api/mcp/auth_callback'] });
    expect(ttlSeconds).toBe(300);
    expect(cacheSeconds('public, max-age=999999', 300, 86400)).toBe(86400);
    expect(cacheSeconds('max-age=3600', 300, 86400)).toBe(3600);
    expect(cacheSeconds(undefined, 300, 86400)).toBe(300);
  });
});

describe('cursors', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createCursors } = require('../../src/plugins/end-users-mcp/server/lib/cursor');
  const c = createCursors('secret');
  it('round-trips only for the same user and tool, and only when signed with the same secret', () => {
    const cursor = c.encode(1, 'list_meals', { value: '2026-11-01', id: 5 });
    expect(c.decode(1, 'list_meals', cursor)).toEqual({ value: '2026-11-01', id: 5 });
    expect(() => c.decode(2, 'list_meals', cursor)).toThrow(/another user or tool/);
    expect(() => c.decode(1, 'get_weights', cursor)).toThrow(/another user or tool/);
    expect(() => createCursors('other').decode(1, 'list_meals', cursor)).toThrow(/invalid/);
  });
});
