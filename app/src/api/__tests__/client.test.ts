import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';
import { apiFetch, ApiError, onUnauthorized, onForbidden, resetUnauthorized } from '../client';
import { isAllowedServerUrl } from '../guardUrl';
import { setServerUrl } from '../../state/serverUrl';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));

const getToken = SecureStore.getItemAsync as jest.Mock;
const deleteToken = SecureStore.deleteItemAsync as jest.Mock;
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
  deleteToken.mockReset().mockResolvedValue(undefined);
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

  it('a FormData body (a photo) keeps its own multipart Content-Type', async () => {
    fetchMock.mockResolvedValue(res(200, {}));
    const form = new FormData();
    form.append('mode', 'label');
    await apiFetch('/api/estimate/photo', { method: 'POST', body: form });
    const init = fetchMock.mock.calls[0][1];
    expect(init.body).toBe(form);
    expect(new Headers(init.headers).get('content-type')).toBeNull();
  });

  it("responseAs 'bytes': a 2xx body comes back as bytes; an error answer is still the usual ApiError (the export, #953)", async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 3, 4]);
    fetchMock.mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => bytes.buffer, text: async () => 'x' } as unknown as Response);
    await expect(apiFetch('/api/me/export', { method: 'POST', responseAs: 'bytes' })).resolves.toEqual(bytes);
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('accept')).toBe('application/zip, application/json');
    fetchMock.mockResolvedValue(res(409, { error: { status: 409, details: { code: 'export_in_progress' } } }));
    await expect(apiFetch('/api/me/export', { method: 'POST', responseAs: 'bytes' })).rejects.toMatchObject({ status: 409, body: { error: { details: { code: 'export_in_progress' } } } });
    // A body cut partway: offline, never a partial file
    fetchMock.mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => Promise.reject(new TypeError('aborted')), text: async () => '' } as unknown as Response);
    await expect(apiFetch('/api/me/export', { method: 'POST', responseAs: 'bytes' })).rejects.toMatchObject({ kind: 'offline' });
  });

  it('timeoutMs replaces the usual request timeout', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation((_u: string, init: RequestInit) => new Promise((_r, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))));
      const p = apiFetch('/api/estimate/photo', { method: 'POST', timeoutMs: 60_000 });
      const settled = jest.fn();
      p.catch(settled);
      await jest.advanceTimersByTimeAsync(30_000);
      expect(settled).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(30_000);
      await expect(p).rejects.toMatchObject({ kind: 'offline' });
    } finally {
      jest.useRealTimers();
    }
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

  // Found checking #256 against the real server: a raise answers 401 step_up_required, and the
  // client signed the app out for it. A step-up is "confirm it's you", never a lost session.
  it.each(['step_up_required', 'step_up_failed'])('401 %s keeps the session: no token delete, no sign-out', async (code) => {
    const l = jest.fn();
    const off = onUnauthorized(l);
    getToken.mockResolvedValue('tok');
    fetchMock.mockResolvedValue(res(401, { error: { status: 401, message: 'Confirm it’s you first', details: { code } } }));
    await expect(apiFetch('/api/me/connected-apps/g1', { method: 'PATCH', body: '{}' })).rejects.toMatchObject({ kind: 'unauthorized', status: 401, code });
    expect(deleteToken).not.toHaveBeenCalled();
    expect(l).not.toHaveBeenCalled();
    // Any other 401 still signs out
    fetchMock.mockResolvedValue(res(401, { error: { details: { code: 'something_else' } } }));
    await expect(apiFetch('/api/me')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(deleteToken).toHaveBeenCalled();
    expect(l).toHaveBeenCalledTimes(1);
    off();
  });

  it("sends credentials: 'omit' so no cookie jar is ever used", async () => {
    fetchMock.mockResolvedValue(res(200, {}));
    await apiFetch('/api/me');
    expect(fetchMock.mock.calls[0][1].credentials).toBe('omit');
  });

  it('401 deletes auth.token before onUnauthorized fires', async () => {
    getToken.mockResolvedValue('tok123');
    let deletedBeforeEmit = false;
    const off = onUnauthorized(() => {
      deletedBeforeEmit = deleteToken.mock.calls.length > 0;
    });
    fetchMock.mockResolvedValue(res(401, {}));
    await expect(apiFetch('/api/me')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(deleteToken).toHaveBeenCalledWith('auth.token');
    expect(deletedBeforeEmit).toBe(true);
    off();
  });

  it('401 still throws unauthorized when deleting the token fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    deleteToken.mockRejectedValue(new Error('keystore'));
    fetchMock.mockResolvedValue(res(401, {}));
    await expect(apiFetch('/api/me')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('403 does not delete the token', async () => {
    getToken.mockResolvedValue('tok123');
    fetchMock.mockResolvedValue(res(403, {}));
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'forbidden' });
    expect(deleteToken).not.toHaveBeenCalled();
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

  it('redirect (3xx) is refused as server without parsing', async () => {
    const r = res(302, {});
    const text = jest.fn();
    (r as unknown as { text: unknown }).text = text;
    fetchMock.mockResolvedValue(r);
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'server', status: 302 });
    expect(text).not.toHaveBeenCalled();
  });

  it('final URL on another origin or plain http off-guard → server', async () => {
    fetchMock.mockResolvedValueOnce({ ...res(200, {}), url: 'http://evil.com/api/x' });
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ kind: 'server' });
    fetchMock.mockResolvedValueOnce({ ...res(200, {}), url: 'http://localhost:1337/api/x' });
    await expect(apiFetch('/api/x')).resolves.toEqual({});
  });

  it('204 empty body resolves undefined', async () => {
    fetchMock.mockResolvedValue(res(204));
    await expect(apiFetch('/api/x')).resolves.toBeUndefined();
  });

  it('409 preserves body', async () => {
    fetchMock.mockResolvedValue(res(409, { error: { message: 'dup' } }));
    const err = (await apiFetch('/api/x').catch((e) => e)) as ApiError;
    expect(err.body).toEqual({ error: { message: 'dup' } });
  });

  it('secure store rejection is treated as no token', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    getToken.mockRejectedValue(new Error('keystore'));
    fetchMock.mockResolvedValue(res(200, {}));
    await apiFetch('/api/x');
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('authorization')).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('already-aborted caller signal → offline; listener removed after', async () => {
    const ac = new AbortController();
    ac.abort();
    fetchMock.mockImplementation((_u: string, init: RequestInit) =>
      init.signal?.aborted
        ? Promise.reject(Object.assign(new Error('a'), { name: 'AbortError' }))
        : Promise.resolve(res(200, {})),
    );
    await expect(apiFetch('/api/x', { signal: ac.signal })).rejects.toMatchObject({ kind: 'offline' });
  });

  it('trims the configured base URL', async () => {
    setServerUrl('  http://localhost:1337/  ');
    fetchMock.mockResolvedValue(res(200, {}));
    await apiFetch('/api/x');
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:1337/api/x');
  });

  it('real 20s timeout aborts → offline', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_u: string, init: RequestInit) =>
          new Promise((_r, rej) => {
            init.signal?.addEventListener('abort', () =>
              rej(Object.assign(new Error('a'), { name: 'AbortError' })),
            );
          }),
      );
      const p = apiFetch('/api/x');
      const assertion = expect(p).rejects.toMatchObject({ kind: 'offline' });
      await jest.advanceTimersByTimeAsync(20_000);
      await assertion;
    } finally {
      jest.useRealTimers();
    }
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
    ['http://010.0.0.1', false],
    ['http://010.1.1.1:80', false],
    ['HTTP://LOCALHOST:1337', true],
    ['http://[::1]:1337', false],
    ['http://localhost.', false],
    ['http://0x7f.1', false],
    ['http://127.1', false],
    ['http://localhost%2e', false],
    ['http://localhost\\@evil.com', false],
    ['http://localhost@evil.com', false],
    ['http://localhost:99999', false],
    ['http://localhost:0', false],
  ])('%s → %s', (url, expected) => {
    expect(isAllowedServerUrl(url)).toBe(expected);
  });
});
