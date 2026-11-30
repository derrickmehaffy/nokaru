import Storage from 'expo-sqlite/kv-store';

import {
  DEFAULT_SERVER_URL,
  NO_SERVER_URL,
  SERVER_URL_KEY,
  getServerUrl,
  hostOf,
  isDefaultServer,
  isNoServer,
  resolveServerUrl,
  setServerUrl,
  useServerUrl,
} from '@/state/serverUrl';

describe('serverUrl', () => {
  it('is null until set', () => {
    setServerUrl(null);
    expect(getServerUrl()).toBeNull();
    expect(useServerUrl.getState().serverUrl).toBeNull();
  });

  it('persists under the server.url key and updates the store', () => {
    setServerUrl('http://10.0.2.2:1337');
    expect(SERVER_URL_KEY).toBe('server.url');
    expect(Storage.getItemSync('server.url')).toBe('http://10.0.2.2:1337');
    expect(getServerUrl()).toBe('http://10.0.2.2:1337');
    expect(useServerUrl.getState().serverUrl).toBe('http://10.0.2.2:1337');
  });

  it('clears the key when set to null', () => {
    setServerUrl('http://localhost:1337');
    setServerUrl(null);
    expect(Storage.getItemSync('server.url')).toBeNull();
  });
});

describe('resolveServerUrl: never a silent fallback to the live server', () => {
  const saved = process.env.EXPO_PUBLIC_SERVER_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_SERVER_URL;
    else process.env.EXPO_PUBLIC_SERVER_URL = saved;
  });

  it('with no chosen server and none built in: no server, never Nokaru Cloud', () => {
    delete process.env.EXPO_PUBLIC_SERVER_URL;
    const url = resolveServerUrl(null);
    expect(url).toBe(NO_SERVER_URL);
    expect(isDefaultServer(url)).toBe(false);
    expect(isNoServer(url)).toBe(true);
    expect(hostOf(url)).toBe('No server set');
    // .invalid never resolves (RFC 6761): requests fail like being offline
    expect(new URL(url).hostname.endsWith('.invalid')).toBe(true);
  });

  it("the build's EXPO_PUBLIC_SERVER_URL is used when nothing is chosen (a release build has Nokaru Cloud built in)", () => {
    process.env.EXPO_PUBLIC_SERVER_URL = 'https://api.nokaru.app';
    expect(resolveServerUrl(null)).toBe(DEFAULT_SERVER_URL);
    process.env.EXPO_PUBLIC_SERVER_URL = 'http://10.0.2.2:1341/';
    expect(resolveServerUrl(null)).toBe('http://10.0.2.2:1341');
  });

  it('a chosen server wins over the built-in one', () => {
    process.env.EXPO_PUBLIC_SERVER_URL = 'https://api.nokaru.app';
    expect(resolveServerUrl('http://localhost:1341')).toBe('http://localhost:1341');
  });
});
