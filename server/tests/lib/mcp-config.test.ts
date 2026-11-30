import { defaultConfig, endpoints, validateConfig } from '../../src/plugins/end-users-mcp/server/config';
import { createRateLimiter } from '../../src/plugins/end-users-mcp/server/lib/rate-limit';

describe('end-users-mcp config', () => {
  it('the defaults are valid: claude.ai only, 1 h access, 30 d refresh', () => {
    expect(() => validateConfig(defaultConfig)).not.toThrow();
    expect(defaultConfig.allowedClientIdHosts).toEqual(['claude.ai']);
    expect(defaultConfig.accessTokenTtl).toBe(3600);
    expect(defaultConfig.refreshTokenTtl).toBe(30 * 86400);
  });

  it('refuses a non-https public URL, a bad host list and non-positive lifetimes', () => {
    expect(() => validateConfig({ ...defaultConfig, publicUrl: 'http://api.example.test' })).toThrow(/https/);
    expect(() => validateConfig({ ...defaultConfig, publicUrl: 'nope' })).toThrow(/not a URL/);
    expect(() => validateConfig({ ...defaultConfig, allowedClientIdHosts: ['https://claude.ai/x'] })).toThrow(/host names/);
    expect(() => validateConfig({ ...defaultConfig, accessTokenTtl: 0 })).toThrow(/accessTokenTtl/);
  });

  it('the issuer is the public origin and the resource is the MCP URL exactly', () => {
    const e = endpoints({ ...defaultConfig, publicUrl: 'https://api.example.test/ignored' });
    expect(e.issuer).toBe('https://api.example.test');
    expect(e.resource).toBe('https://api.example.test/api/fitness/mcp');
    expect(e.allowedHosts).toEqual(['api.example.test']);
  });
});

describe('end-users-mcp rate limiter', () => {
  it('allows max calls per window, then answers the seconds to wait', () => {
    const limiter = createRateLimiter({ max: 2, windowMs: 60_000 });
    expect(limiter.consume('u', 0)).toEqual({ ok: true });
    expect(limiter.consume('u', 1000)).toEqual({ ok: true });
    expect(limiter.consume('u', 2000)).toEqual({ ok: false, retryAfter: 58 });
    expect(limiter.consume('other', 2000)).toEqual({ ok: true });
    expect(limiter.consume('u', 60_001)).toEqual({ ok: true });
  });
});

describe('end-users-mcp Host/Origin guard with a public URL', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { hostOriginGuard } = require('../../src/plugins/end-users-mcp/server/lib/guards');
  const guard = hostOriginGuard(() => ({ ...defaultConfig, publicUrl: 'https://api.example.test' }));
  const run = async (headers: Record<string, string>) => {
    const ctx = { request: { headers }, status: 404, body: undefined as unknown, set() {} };
    let reached = false;
    await guard(ctx, async () => {
      reached = true;
    });
    return { reached, status: ctx.status };
  };

  it('only the public host and origin pass; localhost no longer does', async () => {
    expect(await run({ host: 'api.example.test' })).toEqual({ reached: true, status: 404 });
    expect(await run({ host: 'api.example.test', origin: 'https://api.example.test' })).toEqual({ reached: true, status: 404 });
    expect(await run({ host: 'localhost:1337' })).toEqual({ reached: false, status: 403 });
    expect(await run({ host: 'api.example.test', origin: 'https://claude.ai' })).toEqual({ reached: false, status: 403 });
    expect(await run({ host: 'api.example.test', origin: 'http://api.example.test' })).toEqual({ reached: false, status: 403 });
  });

  it('Origin: null stays refused (a no-referrer page would send it); the pages send same-origin instead', async () => {
    expect(await run({ host: 'api.example.test', origin: 'null' })).toEqual({ reached: false, status: 403 });
  });
});

describe('end-users-mcp metadata with a public URL', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const m = require('../../src/plugins/end-users-mcp/server/lib/metadata');
  const config = { ...defaultConfig, publicUrl: 'https://api.example.test' };

  it('the request origin is ignored: everything comes from the public URL', () => {
    expect(m.protectedResourceMetadata(config, 'http://evil.example.test').resource).toBe('https://api.example.test/api/fitness/mcp');
    expect(m.authorizationServerMetadata(config, 'http://evil.example.test').issuer).toBe('https://api.example.test');
    expect(m.bearerChallenge(config, 'http://evil.example.test', 'invalid_token')).toBe(
      'Bearer resource_metadata="https://api.example.test/.well-known/oauth-protected-resource/api/fitness/mcp", scope="nokaru.read", error="invalid_token"'
    );
  });
});

describe('SEC-035 (c) and the copy overrides', () => {
  it('extraScopes must stay empty until the consent screen offers each one', () => {
    expect(() => validateConfig({ ...defaultConfig, extraScopes: ['nokaru.write'] })).toThrow(/extraScopes must stay empty/);
  });
  it('copy overrides must be known keys; the privacy policy link must be https', () => {
    expect(() => validateConfig({ ...defaultConfig, copy: { 'consent.title': 'Allow?' } })).not.toThrow();
    expect(() => validateConfig({ ...defaultConfig, copy: { 'consent.nope': 'x' } })).toThrow(/copy/);
    expect(() => validateConfig({ ...defaultConfig, privacyPolicyUrl: 'http://example.test/p' })).toThrow(/https/);
  });
});
