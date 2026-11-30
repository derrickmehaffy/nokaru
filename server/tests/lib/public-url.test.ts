/**
 * The public URL: NOKARU_PUBLIC_URL, else CLOUD_APP_URL (Strapi Cloud's https://<default domain>),
 * else PUBLIC_URL. The same precedence for server.url, CORS and the connector.
 */
import serverConfig from '../../config/server';
import pluginsConfig from '../../config/plugins';
import { corsOrigins } from '../../src/lib/cors-origins';
import { publicUrlFrom, publicUrlSourceMessage } from '../../src/lib/public-url';

const OURS = 'https://api.nokaru.app';
const CLOUD = 'https://nokaru-api.strapiapp.com';
const CLOUD_APP = 'https://api.nokaru.app';
const OVERRIDE = 'https://override.example.test';

describe('publicUrlFrom', () => {
  it('NOKARU_PUBLIC_URL, then CLOUD_APP_URL, then PUBLIC_URL', () => {
    expect(publicUrlFrom({ NOKARU_PUBLIC_URL: OVERRIDE, CLOUD_APP_URL: CLOUD_APP, PUBLIC_URL: CLOUD })).toEqual({ url: OVERRIDE, source: 'NOKARU_PUBLIC_URL' });
    expect(publicUrlFrom({ CLOUD_APP_URL: CLOUD_APP, PUBLIC_URL: CLOUD })).toEqual({ url: CLOUD_APP, source: 'CLOUD_APP_URL' });
    expect(publicUrlFrom({ NOKARU_PUBLIC_URL: ' ', CLOUD_APP_URL: CLOUD_APP, PUBLIC_URL: CLOUD })).toEqual({ url: CLOUD_APP, source: 'CLOUD_APP_URL' });
    expect(publicUrlFrom({ CLOUD_APP_URL: '', PUBLIC_URL: CLOUD })).toEqual({ url: CLOUD, source: 'PUBLIC_URL' });
  });
  it('NOKARU_PUBLIC_URL wins over PUBLIC_URL', () => {
    expect(publicUrlFrom({ NOKARU_PUBLIC_URL: OURS, PUBLIC_URL: CLOUD })).toEqual({ url: OURS, source: 'NOKARU_PUBLIC_URL' });
  });
  it('falls back to PUBLIC_URL when ours is unset, empty or blank', () => {
    for (const own of [undefined, '', '   ']) {
      expect(publicUrlFrom({ NOKARU_PUBLIC_URL: own, PUBLIC_URL: CLOUD })).toEqual({ url: CLOUD, source: 'PUBLIC_URL' });
    }
  });
  it('neither set: empty, no source', () => {
    expect(publicUrlFrom({})).toEqual({ url: '', source: null });
    expect(publicUrlFrom({ NOKARU_PUBLIC_URL: ' ', PUBLIC_URL: '' })).toEqual({ url: '', source: null });
  });
  it('trims the value', () => {
    expect(publicUrlFrom({ NOKARU_PUBLIC_URL: `  ${OURS}  ` }).url).toBe(OURS);
  });
});

describe('the boot log line names the variable only, never its value', () => {
  it.each([
    [{ NOKARU_PUBLIC_URL: OURS, PUBLIC_URL: CLOUD }, '[public-url] from NOKARU_PUBLIC_URL'],
    [{ CLOUD_APP_URL: CLOUD_APP, PUBLIC_URL: CLOUD }, '[public-url] from CLOUD_APP_URL'],
    [{ PUBLIC_URL: CLOUD }, '[public-url] from PUBLIC_URL'],
    [{}, '[public-url] none of NOKARU_PUBLIC_URL, CLOUD_APP_URL or PUBLIC_URL is set'],
  ])('%o', (env, line) => {
    const message = publicUrlSourceMessage(env);
    expect(message).toBe(line);
    expect(message).not.toMatch(/https?:|nokaru\.app|strapiapp/);
  });
});

describe('every reader uses the same precedence', () => {
  /** A Strapi `env` over fixed variables. */
  const envOf = (vars: Record<string, string>) =>
    Object.assign((key: string, fallback?: string) => vars[key] ?? fallback, {
      array: (key: string, fallback?: string[]) => (vars[key] !== undefined ? vars[key].split(',') : fallback),
      bool: (_key: string, fallback?: boolean) => fallback,
      int: (_key: string, fallback?: number) => fallback,
    });
  const both = { NOKARU_PUBLIC_URL: OURS, PUBLIC_URL: CLOUD, APP_KEYS: 'a,b' };
  const cloudOnly = { PUBLIC_URL: CLOUD, APP_KEYS: 'a,b' };
  const cloudApp = { CLOUD_APP_URL: CLOUD_APP, PUBLIC_URL: CLOUD, APP_KEYS: 'a,b' };

  it('server.url', () => {
    expect((serverConfig({ env: envOf(both) } as never) as { url: string }).url).toBe(OURS);
    expect((serverConfig({ env: envOf(cloudOnly) } as never) as { url: string }).url).toBe(CLOUD);
    expect((serverConfig({ env: envOf(cloudApp) } as never) as { url: string }).url).toBe(CLOUD_APP);
  });

  it('the connector’s publicUrl', () => {
    const publicUrl = (vars: Record<string, string>) => (pluginsConfig({ env: envOf(vars) } as never) as { 'end-users-mcp': { config: { publicUrl: string } } })['end-users-mcp'].config.publicUrl;
    expect(publicUrl(both)).toBe(OURS);
    expect(publicUrl(cloudOnly)).toBe(CLOUD);
    expect(publicUrl(cloudApp)).toBe(CLOUD_APP);
  });

  it('the CORS origins', () => {
    expect(corsOrigins({ NODE_ENV: 'production', ...both })).toEqual([OURS]);
    expect(corsOrigins({ NODE_ENV: 'production', ...cloudOnly })).toEqual([CLOUD]);
    expect(corsOrigins({ NODE_ENV: 'production', ...cloudApp })).toEqual([CLOUD_APP]);
  });

  it('a bad value names the variable it came from', () => {
    expect(() => corsOrigins({ NODE_ENV: 'production', NOKARU_PUBLIC_URL: 'api.nokaru.app', PUBLIC_URL: CLOUD })).toThrow(/^NOKARU_PUBLIC_URL is not a URL/);
    expect(() => corsOrigins({ NODE_ENV: 'production', PUBLIC_URL: 'nokaru-api.strapiapp.com' })).toThrow(/^PUBLIC_URL is not a URL/);
  });
});
