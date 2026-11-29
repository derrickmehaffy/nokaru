import { DEFAULT_PROXY_MAX_IPS, proxyConfig } from '../../src/lib/proxy';

describe('proxyConfig (PROXY_MAX_IPS)', () => {
  it('unset or empty: trust 1 proxy (SEC-001: the nearest proxy appends, so the last entry is real)', () => {
    expect(DEFAULT_PROXY_MAX_IPS).toBe(1);
    const one = { koa: true, ipHeader: 'X-Forwarded-For', maxIpsCount: 1 };
    expect(proxyConfig(undefined)).toEqual(one);
    expect(proxyConfig('')).toEqual(one);
    expect(proxyConfig('  ')).toEqual(one);
  });

  it('N: trust the last N X-Forwarded-For entries', () => {
    expect(proxyConfig(' 2 ')).toEqual({ koa: true, ipHeader: 'X-Forwarded-For', maxIpsCount: 2 });
  });

  it('off: no proxy trust (a server with no proxy in front)', () => {
    expect(proxyConfig('off')).toBeUndefined();
    expect(proxyConfig('OFF')).toBeUndefined();
  });

  it.each(['0', '-1', '1.5', 'two', '11'])('refuses %p with a message naming the variable (0 would mean "trust every entry")', (raw) => {
    expect(() => proxyConfig(raw)).toThrow(/PROXY_MAX_IPS/);
  });
});
