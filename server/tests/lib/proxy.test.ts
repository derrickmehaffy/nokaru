import { proxyConfig } from '../../src/lib/proxy';

describe('proxyConfig (PROXY_MAX_IPS)', () => {
  it('unset or empty: no proxy trust (the default, unchanged)', () => {
    expect(proxyConfig(undefined)).toBeUndefined();
    expect(proxyConfig('')).toBeUndefined();
    expect(proxyConfig('  ')).toBeUndefined();
  });

  it('N: trust the last N X-Forwarded-For entries', () => {
    expect(proxyConfig('1')).toEqual({ koa: true, ipHeader: 'X-Forwarded-For', maxIpsCount: 1 });
    expect(proxyConfig(' 2 ')).toEqual({ koa: true, ipHeader: 'X-Forwarded-For', maxIpsCount: 2 });
  });

  it.each(['0', '-1', '1.5', 'two', '11'])('refuses %p with a message naming the variable', (raw) => {
    expect(() => proxyConfig(raw)).toThrow(/PROXY_MAX_IPS/);
  });
});
