/**
 * The connector address from the server (app-config `connectorUrl`), with the built-in fallback.
 */
import { useAppConfig } from '@/features/appConfig/appConfig';
import { createMemoryDb } from '@/data/db.memory';
import { wipeLocal } from '@/features/settings/serverSwitch';

import { connectorAddress, MAX_CONNECTOR_URL } from '../connector';

const SERVER = 'https://api.nokaru.app';
const BUILT_IN = { kind: 'url', url: 'https://api.nokaru.app/api/fitness/mcp', fromServer: false };

describe('connectorAddress', () => {
  it('uses the address the server sends: https, on the same host', () => {
    expect(connectorAddress(SERVER, 'https://api.nokaru.app/api/fitness/mcp')).toEqual({
      kind: 'url',
      url: 'https://api.nokaru.app/api/fitness/mcp',
      fromServer: true,
    });
    expect(connectorAddress(SERVER, ' https://API.nokaru.app/connect ')).toEqual({ kind: 'url', url: 'https://API.nokaru.app/connect', fromServer: true });
  });

  it('null from the server: the connector is off on this server', () => {
    expect(connectorAddress(SERVER, null)).toEqual({ kind: 'off' });
  });

  it('not sent (an older server, or never read): the built-in path on this server', () => {
    expect(connectorAddress(SERVER, undefined)).toEqual(BUILT_IN);
    expect(connectorAddress('http://10.0.2.2:1341', undefined)).toEqual({ kind: 'url', url: 'http://10.0.2.2:1341/api/fitness/mcp', fromServer: false });
  });

  it('a sent address that fails a check falls back to the built-in one', () => {
    for (const bad of [
      'http://api.nokaru.app/api/fitness/mcp', // not https
      'https://evil.example/api/fitness/mcp', // another host
      'https://api.nokaru.app.evil.example/mcp', // a lookalike host
      'https://api.nokaru.app:8443/mcp', // another port
      'https://user:pw@api.nokaru.app/mcp', // credentials
      `https://api.nokaru.app/${'a'.repeat(MAX_CONNECTOR_URL)}`, // too long
      'javascript:alert(1)',
      'not a url',
      '',
      '   ',
    ]) {
      expect(connectorAddress(SERVER, bad)).toEqual(BUILT_IN);
    }
  });

  it('exactly 512 characters is accepted', () => {
    const base = 'https://api.nokaru.app/';
    const url = base + 'a'.repeat(MAX_CONNECTOR_URL - base.length);
    expect(url).toHaveLength(MAX_CONNECTOR_URL);
    expect(connectorAddress(SERVER, url)).toEqual({ kind: 'url', url, fromServer: true });
  });
});

describe('switching servers', () => {
  it("forgets the old server's app config, connector address included", () => {
    useAppConfig.setState({ connectorUrl: null, minVersionCode: 10200, fetchedAt: Date.now() });
    wipeLocal(createMemoryDb());
    expect(useAppConfig.getState()).toMatchObject({ connectorUrl: undefined, minVersionCode: null, fetchedAt: null });
  });
});
