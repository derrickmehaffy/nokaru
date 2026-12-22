/**
 * "Export my data" (export.md §1, §4; #953): POST /api/me/export (?photos=1 only when switched on)
 * on a 180 s timeout; a zip without its end-of-central-directory record (a stream cut partway) is
 * never shared; the file lives in the cache's share/ folder only while the share sheet is open; each
 * error answer has its own plain line; the row shows only with app-config dataExport; the photos
 * switch is off each time; the screen says what isn't included (phone-only data); offline it's off.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiError } from '@/api/client';
import { device } from '@/setup/profile';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { DbProvider } from '@/data/DbProvider';
import { useNetwork } from '@/state/network';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { exportCopy } from '../copy';
import { useAppConfig } from '@/features/appConfig/appConfig';

import { EXPORT_TIMEOUT_MS, exportErrorOf, exportFileName, exportMyData, isCompleteZip, isCompleteZipParts, streamErrorOf } from '../exportData';
import { exportLine, ExportScreen } from '../ExportScreen';

const mockFs = { files: new Map<string, Uint8Array>(), deleted: [] as string[], download: jest.fn() };
jest.mock('expo-file-system', () => {
  class MockFile {
    uri: string;
    constructor(base: { uri: string } | string, name?: string) {
      this.uri = typeof base === 'string' ? base : `${base.uri}${name}`;
    }
    get exists() {
      return mockFs.files.has(this.uri);
    }
    create() {
      mockFs.files.set(this.uri, new Uint8Array());
    }
    write(b: Uint8Array) {
      mockFs.files.set(this.uri, b);
    }
    delete() {
      mockFs.files.delete(this.uri);
      mockFs.deleted.push(this.uri);
    }
    /** A FileHandle over the stored bytes: size, offset and readBytes, as the stream check uses. */
    open() {
      const bytes = mockFs.files.get(this.uri) ?? new Uint8Array();
      const h = {
        size: bytes.length as number | null,
        offset: 0 as number | null,
        readBytes: async (n: number) => {
          const at = h.offset ?? 0;
          const out = bytes.slice(at, at + n);
          h.offset = at + out.length;
          return out;
        },
        close: () => {
          h.size = null;
          h.offset = null;
        },
      };
      return h;
    }
    /** The native download: what the test's `download` mock answers is written, or it rejects. */
    static async downloadFileAsync(url: string, dest: MockFile, options: unknown) {
      const body = (await mockFs.download(url, options)) as Uint8Array;
      mockFs.files.set(dest.uri, body);
      return dest;
    }
  }
  class MockDirectory {
    uri: string;
    constructor(base: { uri: string }, name: string) {
      this.uri = `${base.uri}${name}/`;
    }
    get exists() {
      return true;
    }
    create() {}
    list() {
      return [];
    }
  }
  return { Paths: { cache: { uri: 'file:///cache/' } }, File: MockFile, Directory: MockDirectory };
});
jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn() }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));
jest.mock('@/api/client', () => ({ ...jest.requireActual<object>('@/api/client'), apiFetch: jest.fn(), authorizedUrl: jest.fn() }));
const sharing = jest.requireMock<{ shareAsync: jest.Mock }>('expo-sharing');
const client = jest.requireMock<{ apiFetch: jest.Mock; authorizedUrl: jest.Mock }>('@/api/client');

/** A real, minimal zip: one stored file, its central directory and the end record. */
function zipOf(name: string, data: string): Uint8Array {
  const enc = new TextEncoder();
  const n = enc.encode(name);
  const d = enc.encode(data);
  const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];
  const u32 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff];
  const local = [0x50, 0x4b, 0x03, 0x04, ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(d.length), ...u32(d.length), ...u16(n.length), ...u16(0), ...n, ...d];
  const central = [0x50, 0x4b, 0x01, 0x02, ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(d.length), ...u32(d.length), ...u16(n.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(0), ...n];
  const end = [0x50, 0x4b, 0x05, 0x06, ...u16(0), ...u16(0), ...u16(1), ...u16(1), ...u32(central.length), ...u32(local.length), ...u16(0)];
  return new Uint8Array([...local, ...central, ...end]);
}
const ZIP = zipOf('manifest.json', '{"exportVersion":1}');
const apiError = (status: number, details: Record<string, unknown>) => new ApiError('server', { status, body: { error: { status, details } } });

beforeEach(() => {
  mockFs.files.clear();
  mockFs.deleted.length = 0;
  sharing.shareAsync.mockReset();
  client.apiFetch.mockReset();
  client.authorizedUrl.mockReset();
  mockFs.download.mockReset();
  useNetwork.setState({ online: true });
});

describe('the zip check', () => {
  it('a whole zip passes; one cut anywhere before its end record fails, as does no zip at all', () => {
    expect(isCompleteZip(ZIP)).toBe(true);
    for (const cut of [ZIP.length - 1, ZIP.length - 22, 40, 4]) expect(isCompleteZip(ZIP.slice(0, cut))).toBe(false);
    expect(isCompleteZip(new TextEncoder().encode('{"error":{}}'))).toBe(false);
  });

  it('the same answer from the first 2 bytes, the tail and the size (#1039)', () => {
    expect(isCompleteZipParts(ZIP.subarray(0, 2), ZIP, ZIP.length)).toBe(true);
    expect(isCompleteZipParts(ZIP.subarray(0, 2), ZIP.subarray(ZIP.length - 30), ZIP.length)).toBe(true);
    const cut = ZIP.slice(0, ZIP.length - 1);
    expect(isCompleteZipParts(cut.subarray(0, 2), cut, cut.length)).toBe(false);
    // A tail longer than the file it's said to end
    expect(isCompleteZipParts(ZIP.subarray(0, 2), ZIP, ZIP.length - 1)).toBe(false);
    // A file that doesn't start as a zip
    expect(isCompleteZipParts(new Uint8Array([0x7b, 0x22]), ZIP, ZIP.length)).toBe(false);
  });
});

describe('the streamed export (#1039, app-config exportStream)', () => {
  const TARGET = { uri: 'https://api.example.test/api/me/export', headers: { Authorization: 'Bearer test-token' } };
  beforeEach(() => useAppConfig.setState({ exportStream: true }));
  afterEach(() => useAppConfig.setState({ exportStream: false }));

  it('one native GET with the token in the header, never in the URL; the zip is shared and deleted; no POST', async () => {
    client.authorizedUrl.mockImplementation(async (path: string) => ({ ...TARGET, uri: `https://api.example.test${path}` }));
    mockFs.download.mockResolvedValue(ZIP);
    sharing.shareAsync.mockResolvedValue(undefined);
    await expect(exportMyData({ photos: true, dialogTitle: 'Nokaru export' })).resolves.toEqual({ kind: 'shared' });
    expect(client.authorizedUrl).toHaveBeenCalledWith('/api/me/export?photos=1');
    expect(mockFs.download).toHaveBeenCalledTimes(1);
    const [url, opts] = mockFs.download.mock.calls[0] as [string, { headers: Record<string, string>; signal: AbortSignal }];
    expect(url).toBe('https://api.example.test/api/me/export?photos=1');
    expect(url).not.toMatch(/token/i);
    expect(opts.headers.Authorization).toBe('Bearer test-token');
    expect(opts.signal).toBeInstanceOf(AbortSignal);
    expect(sharing.shareAsync).toHaveBeenCalledTimes(1);
    expect(mockFs.files.size).toBe(0);
    expect(client.apiFetch).not.toHaveBeenCalled();
  });

  it('a refusal is the user\'s answer, tried once: 429 without a wait time, 409, 413, anything else failed', async () => {
    client.authorizedUrl.mockResolvedValue(TARGET);
    for (const [status, kind] of [[429, 'rateLimited'], [409, 'inProgress'], [413, 'tooLarge'], [500, 'failed']] as const) {
      mockFs.download.mockReset();
      mockFs.download.mockRejectedValue(new Error(`UnableToDownload: status code ${status}`));
      const r = await exportMyData({ photos: false, dialogTitle: 'Nokaru export' });
      expect(r.kind).toBe(kind);
      if (r.kind === 'rateLimited') expect(r.hours).toBeNull();
      expect(mockFs.download).toHaveBeenCalledTimes(1);
    }
    expect(streamErrorOf(new Error('network lost'))).toEqual({ kind: 'failed' });
    expect(exportLine({ kind: 'rateLimited', hours: null }, false)).toBe(exportCopy.rateLimitedLater);
    expect(sharing.shareAsync).not.toHaveBeenCalled();
    expect(mockFs.files.size).toBe(0);
    expect(client.apiFetch).not.toHaveBeenCalled();
  });

  it('a file that isn\'t a whole zip is deleted and never shared', async () => {
    client.authorizedUrl.mockResolvedValue(TARGET);
    mockFs.download.mockResolvedValue(ZIP.slice(0, ZIP.length - 10));
    await expect(exportMyData({ photos: false, dialogTitle: 'Nokaru export' })).resolves.toEqual({ kind: 'failed' });
    expect(sharing.shareAsync).not.toHaveBeenCalled();
    expect(mockFs.files.size).toBe(0);
    expect(mockFs.download).toHaveBeenCalledTimes(1);
  });

  it('no token or no allowed server: nothing is requested', async () => {
    client.authorizedUrl.mockResolvedValue(null);
    await expect(exportMyData({ photos: false, dialogTitle: 'Nokaru export' })).resolves.toEqual({ kind: 'failed' });
    expect(mockFs.download).not.toHaveBeenCalled();
  });
});

describe('the export', () => {
  it("is named by the phone's date: a late evening in the Americas is still today, not UTC's tomorrow", () => {
    // 21:30 in Los Angeles on Dec 21 is 05:30 UTC on Dec 22
    const evening = Date.parse('2026-12-21T21:30:00-08:00');
    expect(new Date(evening).toISOString().slice(0, 10)).toBe('2026-12-22');
    expect(exportFileName(evening, 'America/Los_Angeles')).toBe('nokaru-export-2026-12-21.zip');
    expect(exportFileName(Date.parse('2026-12-21T23:59:00-05:00'), 'America/New_York')).toBe('nokaru-export-2026-12-21.zip');
    // And the default reads the phone's zone
    const spy = jest.spyOn(device, 'resolvedTimeZone').mockReturnValue('America/Los_Angeles');
    try {
      expect(exportFileName(evening)).toBe('nokaru-export-2026-12-21.zip');
    } finally {
      spy.mockRestore();
    }
  });

  it('POST, no photos by default, its own 180 s timeout; the zip is shared from share/ and deleted after', async () => {
    client.apiFetch.mockResolvedValue(ZIP);
    sharing.shareAsync.mockImplementation(async (uri: string) => {
      expect(uri).toMatch(/^file:\/\/\/cache\/share\/nokaru-export-\d{4}-\d{2}-\d{2}\.zip$/);
      expect(mockFs.files.get(uri)).toEqual(ZIP);
    });
    expect(await exportMyData({ photos: false, dialogTitle: exportCopy.dialogTitle })).toEqual({ kind: 'shared' });
    expect(client.apiFetch).toHaveBeenCalledWith('/api/me/export', { method: 'POST', responseAs: 'bytes', timeoutMs: EXPORT_TIMEOUT_MS });
    expect(EXPORT_TIMEOUT_MS).toBe(180_000);
    expect(sharing.shareAsync).toHaveBeenCalledWith(expect.any(String), { mimeType: 'application/zip', dialogTitle: 'Nokaru export' });
    expect(mockFs.files.size).toBe(0);
  });

  it('with photos: ?photos=1; cancel or a share failure still deletes the file', async () => {
    client.apiFetch.mockResolvedValue(ZIP);
    sharing.shareAsync.mockRejectedValue(new Error('x'));
    expect(await exportMyData({ photos: true, dialogTitle: 'Nokaru export' })).toEqual({ kind: 'failed' });
    expect(client.apiFetch.mock.calls[0][0]).toBe('/api/me/export?photos=1');
    expect(mockFs.files.size).toBe(0);
  });

  it('a cut stream is never written or shared', async () => {
    client.apiFetch.mockResolvedValue(ZIP.slice(0, ZIP.length - 10));
    expect(await exportMyData({ photos: false, dialogTitle: 'x' })).toEqual({ kind: 'failed' });
    expect(sharing.shareAsync).not.toHaveBeenCalled();
    expect(mockFs.files.size).toBe(0);
  });

  it('each answer: 429 with retryAfter in hours, 409, 413, anything else failed', () => {
    expect(exportErrorOf(apiError(429, { code: 'export_rate_limited', retryAfter: 5 * 3600 + 60 }))).toEqual({ kind: 'rateLimited', hours: 6 });
    expect(exportErrorOf(apiError(429, { code: 'export_rate_limited', retryAfter: 300 }))).toEqual({ kind: 'rateLimited', hours: 1 });
    expect(exportErrorOf(apiError(409, { code: 'export_in_progress' }))).toEqual({ kind: 'inProgress' });
    expect(exportErrorOf(apiError(413, { code: 'export_too_large' }))).toEqual({ kind: 'tooLarge' });
    expect(exportErrorOf(apiError(400, { code: 'invalid_query' }))).toEqual({ kind: 'failed' });
    expect(exportErrorOf(new ApiError('offline'))).toEqual({ kind: 'failed' });
    expect(exportLine({ kind: 'rateLimited', hours: 6 }, false)).toBe('You can export again in about 6 hours.');
    expect(exportLine({ kind: 'rateLimited', hours: 1 }, false)).toBe('You can export again in about an hour.');
    expect(exportLine({ kind: 'tooLarge' }, true)).toBe('Your data is too large to export in one file. Try without meal photos.');
    expect(exportLine({ kind: 'tooLarge' }, false)).toBe('Your data is too large to export in one file.');
    expect(exportLine({ kind: 'failed' }, false)).toBe('The export didn’t finish. Try again.');
    expect(exportLine({ kind: 'shared' }, false)).toBeNull();
    // #1028: the phone-only part, said only when it isn't simply in the file
    expect(exportLine({ kind: 'shared', phoneOnly: 'added' }, false)).toBeNull();
    expect(exportLine({ kind: 'shared', phoneOnly: 'sibling' }, false)).toBe(exportCopy.phoneOnlySibling);
    expect(exportLine({ kind: 'shared', phoneOnly: 'skipped' }, false)).toBe(exportCopy.phoneOnlySkipped);
  });
});

describe('the screen', () => {
  // A memory database the screen's live reads follow (#1028: whether there are progress photos). Set
  // before each render and left in place: resetting it re-subscribes a mounted screen to the real one.
  let db: ReturnType<typeof createMemoryDb>;
  beforeEach(() => {
    db = createMemoryDb();
    setDbChangeSource(memoryChangeSource(db));
  });
  const screenDb = () => db;

  const draw = () =>
    render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
          <DbProvider db={screenDb()}>
            <ExportScreen />
          </DbProvider>
        </ThemeProvider>
      </SafeAreaProvider>,
    );

  it('says what is and isn’t in it (phone-only data), photos off; Export sends and shows the answer', async () => {
    client.apiFetch.mockRejectedValue(apiError(409, { code: 'export_in_progress' }));
    await draw();
    expect(screen.getByText(exportCopy.included)).toBeOnTheScreen();
    expect(screen.getByTestId('export-not-included')).toHaveTextContent(/added here, never sent to Nokaru: recovery nights, Period dates and this phone’s settings/);
    // #1028: no progress photos on this phone, so no switch for them
    expect(screen.queryByTestId('export-progress-photos')).toBeNull();
    expect(screen.getByRole('switch', { name: `${exportCopy.photos}, ${exportCopy.photosSub}` }).props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByText(exportCopy.caution)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByTestId('export-line')).toHaveTextContent(exportCopy.inProgress);
  });

  it('offline: Export is off and says it needs a connection', async () => {
    useNetwork.setState({ online: false });
    await draw();
    expect(screen.getByText(exportCopy.offline)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Export' }));
    expect(client.apiFetch).not.toHaveBeenCalled();
  });
});
