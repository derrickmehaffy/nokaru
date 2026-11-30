import { DEFAULT_PROXY_MAX_IPS, enforceProxyHops, type ProxyApp, proxyConfig } from '../../src/lib/proxy';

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

describe('enforceProxyHops (the hop count holds at boot, whatever a config override did)', () => {
  const run = (app: ProxyApp, raw: string | undefined) => {
    const error = jest.fn();
    enforceProxyHops(app, raw, { error });
    return error;
  };

  it('trust on and the count as configured: unchanged, nothing logged', () => {
    const app = { proxy: true, proxyIpHeader: 'X-Forwarded-For', maxIpsCount: 1 };
    expect(run(app, undefined)).not.toHaveBeenCalled();
    expect(app.maxIpsCount).toBe(1);
  });

  it('trust on with no count (a { koa: true } override that dropped it): set to PROXY_MAX_IPS, logged as an error', () => {
    const app = { proxy: true, proxyIpHeader: 'X-Forwarded-For', maxIpsCount: 0 };
    const error = run(app, '2');
    expect(app.maxIpsCount).toBe(2);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toMatch(/spoofed/);
    expect(error.mock.calls[0][0]).toMatch(/set to 2 from PROXY_MAX_IPS/);
  });

  it('unset PROXY_MAX_IPS falls back to 1', () => {
    const app = { proxy: true, proxyIpHeader: 'X-Forwarded-For', maxIpsCount: 0 };
    run(app, undefined);
    expect(app.maxIpsCount).toBe(1);
  });

  it('a different count than configured is put back, and logged', () => {
    const app = { proxy: true, proxyIpHeader: 'X-Forwarded-For', maxIpsCount: 5 };
    const error = run(app, '1');
    expect(app.maxIpsCount).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('"off" but trust forced on by an override: 1, never every entry', () => {
    const app = { proxy: true, proxyIpHeader: 'X-Forwarded-For', maxIpsCount: 0 };
    const error = run(app, 'off');
    expect(app.maxIpsCount).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('another client-IP header (one a client could send itself) is put back to X-Forwarded-For, logged', () => {
    const app = { proxy: true, proxyIpHeader: 'X-Real-IP', maxIpsCount: 1 };
    const error = run(app, undefined);
    expect(app.proxyIpHeader).toBe('X-Forwarded-For');
    expect(app.maxIpsCount).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toMatch(/X-Real-IP/);
  });

  it('both header and count wrong: both fixed, one error each', () => {
    const app = { proxy: true, proxyIpHeader: '', maxIpsCount: 0 };
    const error = run(app, '2');
    expect(app).toEqual({ proxy: true, proxyIpHeader: 'X-Forwarded-For', maxIpsCount: 2 });
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('trust off: nothing to enforce, nothing logged', () => {
    const app = { proxy: false, proxyIpHeader: 'X-Real-IP', maxIpsCount: 0 };
    expect(run(app, 'off')).not.toHaveBeenCalled();
    expect(app).toEqual({ proxy: false, proxyIpHeader: 'X-Real-IP', maxIpsCount: 0 });
  });
});
