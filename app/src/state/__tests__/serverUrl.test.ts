import Storage from 'expo-sqlite/kv-store';

import { SERVER_URL_KEY, getServerUrl, setServerUrl, useServerUrl } from '@/state/serverUrl';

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
