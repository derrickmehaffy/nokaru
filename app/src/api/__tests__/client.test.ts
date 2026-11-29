import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';
import { apiFetch, ApiError, onUnauthorized, onForbidden, resetUnauthorized } from '../client';
import { isAllowedServerUrl } from '../guardUrl';
import { setServerUrl } from '../../state/serverUrl';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn() }));

const getToken = SecureStore.getItemAsync as jest.Mock;
const fetchMock = jest.fn();

function res(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as unknown as Response;
}

beforeEach(() => {
  fetchMock.mockReset();
  getToken.mockReset().mockResolvedValue(null);
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  setServerUrl('http://localhost:1337/');
  resetUnauthorized();
});

describe('apiFetch', () => {
  it('adds bearer header', async () => {
    getToken.mockResolvedValue('tok123');
    fetchMock.mockResolvedValue(res(200, { ok: true }));
    await apiFetch('/api/me');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://localhost:1337/api/me');
    expect(getToken).toHaveBeenCalledWith('auth.token');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer tok123');
    expect(new Headers(init.headers).get('accept')).toBe('application/json');
  });

  it('omits auth header without token and sets content-type with body', async () => {
    fetchMock.mockResolvedValue(res(200, {}));
    await apiFetch('/api/x', { method: 'PUT', body: JSON.stringify({ a: 1 }) });
    const h = new Headers(fetchMock.mock.calls[0][1].headers);
    expect(h.get('authorization')).toBeNull();
    expect(h.get('content-type')).toBe('application/json');
  });

  it('network failure → ApiError offline', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));
    await expect(apiFetch('/api/me')).rejects.toMatchObject({ kind: 'offline' });
    await expect(apiFetch('/api/me')).rejects.toBeInstanceOf(ApiError);
  });

  it('401 → unauthorized and onUnauthorized fires once', async () => {
    const l = jest.fn();
    const off = onUnauthorized(l);
    fetchMock.mockResolvedValue(res(401, { error: {} }));
    await expect(apiFetch('/api/me')).rejects.toMatchObject({ kind: 'unauthorized', status: 401 });
    await expect(apiFetch('/api/me')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(l).toHaveBeenCalledTimes(1);
    resetUnauthorized();
    await expect(apiFetch('/api/me')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(l).toHaveBeenCalledTimes(2);
    off();
  });

  it('403 → forbidden and onForbidden fires each time', async () => {
    const l = jest.fn();
    const off = onForbidden(l);
    fetchMock.mockResolvedValue(res(403, {}));
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'forbidden', status: 403 });
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'forbidden' });
    expect(l).toHaveBeenCalledTimes(2);
    off();
  });

  it('409 → conflict', async () => {
    fetchMock.mockResolvedValue(res(409, {}));
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'conflict', status: 409 });
  });

  it('400 → invalid with issues', async () => {
    const issues = [{ path: ['name'], message: 'Required' }];
    fetchMock.mockResolvedValue(res(400, { error: { details: { issues } } }));
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'invalid', status: 400, issues });
  });

  it('500 → server', async () => {
    fetchMock.mockResolvedValue(res(500, {}));
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'server', status: 500 });
  });

  it('schema parse failure → invalid; success returns parsed', async () => {
    const schema = z.object({ n: z.number() });
    fetchMock.mockResolvedValueOnce(res(200, { n: 'x' }));
    await expect(apiFetch('/api/x', { schema })).rejects.toMatchObject({ kind: 'invalid' });
    fetchMock.mockResolvedValueOnce(res(200, { n: 3 }));
    await expect(apiFetch('/api/x', { schema })).resolves.toEqual({ n: 3 });
  });

  it('refuses a disallowed base URL without calling fetch', async () => {
    setServerUrl('http://example.com');
    await expect(apiFetch('/api/me')).rejects.toMatchObject({ kind: 'invalid' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('timeout abort → offline', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'offline' });
  });
});

describe('isAllowedServerUrl', () => {
  it.each([
    ['http://10.0.0.100:1337', true],
    ['http://localhost:1337', true],
    ['http://10.0.2.2:1337', true],
    ['http://192.168.1.5', true],
    ['http://example.com', false],
    ['https://x.strapiapp.com', true],
    ['http://172.31.0.1', true],
    ['http://172.16.0.1', true],
    ['http://172.15.0.1', false],
    ['http://172.32.0.1', false],
    ['http://127.0.0.1:1337', true],
    ['http://10.0.0.100.evil.com', false],
    ['http://localhost@evil.com', false],
    ['http://user:pw@localhost', false],
    ['ftp://localhost', false],
    ['not a url', false],
    ['', false],
  ])('%s → %s', (url, expected) => {
    expect(isAllowedServerUrl(url)).toBe(expected);
  });
});
