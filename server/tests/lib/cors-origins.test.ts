import { DEV_ORIGINS, corsOrigins } from '../../src/lib/cors-origins';

describe('corsOrigins', () => {
  it('production: only the PUBLIC_URL origin (no path, no trailing slash)', () => {
    expect(corsOrigins({ NODE_ENV: 'production', PUBLIC_URL: 'https://nokaru-api.strapiapp.com/' })).toEqual(['https://nokaru-api.strapiapp.com']);
    expect(corsOrigins({ NODE_ENV: 'production', PUBLIC_URL: 'https://api.example.test/some/path' })).toEqual(['https://api.example.test']);
  });

  it('production without PUBLIC_URL: no origin at all', () => {
    expect(corsOrigins({ NODE_ENV: 'production', PUBLIC_URL: '' })).toEqual([]);
    expect(corsOrigins({ NODE_ENV: 'production' })).toEqual([]);
  });

  it('outside production: PUBLIC_URL plus the local development origins', () => {
    expect(corsOrigins({ NODE_ENV: 'development', PUBLIC_URL: 'https://api.example.test' })).toEqual(['https://api.example.test', ...DEV_ORIGINS]);
    expect(corsOrigins({ NODE_ENV: 'test' })).toEqual(DEV_ORIGINS);
  });

  it('never a wildcard or a reflected origin', () => {
    for (const env of [{ NODE_ENV: 'production', PUBLIC_URL: 'https://a.example.test' }, { NODE_ENV: 'development' }]) {
      const origins = corsOrigins(env);
      expect(origins).not.toContain('*');
      expect(origins.every((o) => /^https?:\/\/[^/]+$/.test(o))).toBe(true);
    }
  });

  it('a PUBLIC_URL that is not a URL stops the boot with a clear message', () => {
    expect(() => corsOrigins({ NODE_ENV: 'production', PUBLIC_URL: 'nokaru-api.strapiapp.com' })).toThrow(/PUBLIC_URL is not a URL/);
  });
});
