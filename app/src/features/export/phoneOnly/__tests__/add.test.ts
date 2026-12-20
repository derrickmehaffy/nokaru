/**
 * #1028: how the phone-only part reaches the share sheet. Merged into a new file normally; a sibling
 * file when the server zip is ZIP64 or near the limits, or the phone hasn't room for a merged copy;
 * the server zip as it is (and said so) when anything fails. The server zip comes from the server's
 * real writer. Files are an in-memory stand-in for expo-file-system.
 */
import { ZipWriter } from '../../../../../../server/src/lib/export/zip';
import { addPhoneOnly } from '../add';
import { entriesBytes, type Entry } from '../zipWrite';

const mockStore = new Map<string, Uint8Array>();
jest.mock('expo-file-system', () => {
  class MockHandle {
    offset: number | null = 0;
    readonly uri: string;
    constructor(u: string) {
      this.uri = u;
    }
    get size() {
      return (mockStore.get(this.uri) ?? new Uint8Array()).length;
    }
    async readBytes(n: number) {
      const b = mockStore.get(this.uri) ?? new Uint8Array();
      const at = this.offset ?? 0;
      const out = b.slice(at, at + n);
      this.offset = at + out.length;
      return out;
    }
    async writeBytes(w: Uint8Array) {
      const b = mockStore.get(this.uri) ?? new Uint8Array();
      const at = this.offset ?? 0;
      const next = new Uint8Array(Math.max(b.length, at + w.length));
      next.set(b);
      next.set(w, at);
      mockStore.set(this.uri, next);
      this.offset = at + w.length;
    }
    close() {}
  }
  class MockFile {
    uri: string;
    constructor(dir: { uri: string } | string, name?: string) {
      this.uri = typeof dir === 'string' ? dir : `${dir.uri}${name}`;
    }
    get exists() {
      return mockStore.has(this.uri);
    }
    get name() {
      return this.uri.split('/').pop();
    }
    create() {
      mockStore.set(this.uri, new Uint8Array());
    }
    delete() {
      mockStore.delete(this.uri);
    }
    open() {
      return new MockHandle(this.uri);
    }
  }
  return { File: MockFile, Paths: { availableDiskSpace: 0 }, Directory: class {} };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock module, as jest made it
const { File: MockFileClass } = require('expo-file-system') as { File: new (d: { uri: string }, n: string) => { uri: string; exists: boolean } };

const DIR = { uri: 'file:///cache/share/' } as never;
const enc = (s: string) => new TextEncoder().encode(s);
const ENTRIES: Entry[] = [
  { name: 'phone-only/README.txt', bytes: enc('kept only on this phone') },
  { name: 'phone-only/settings.json', bytes: enc('{}') },
];

async function putServerZip(): Promise<{ uri: string }> {
  const parts: Buffer[] = [];
  const zip = new ZipWriter((c) => void parts.push(Buffer.from(c)), new Date('2026-03-10T12:00:00Z'));
  await zip.add('manifest.json', '{"exportVersion":1}');
  await zip.finish();
  const f = new MockFileClass(DIR, 'nokaru-export-2026-03-10.zip');
  mockStore.set(f.uri, new Uint8Array(Buffer.concat(parts)));
  return f;
}

const lots = () => 10_000_000_000;

beforeEach(() => mockStore.clear());

it('merges into a new "-with-phone" file and leaves the export as it was', async () => {
  const server = await putServerZip();
  const before = mockStore.get(server.uri)!.slice();
  const r = await addPhoneOnly(server as never, DIR, 'nokaru-export-2026-03-10.zip', ENTRIES, lots);
  expect(r.outcome).toBe('added');
  expect(r.files.map((f) => f.uri)).toEqual(['file:///cache/share/nokaru-export-2026-03-10-with-phone.zip']);
  expect(mockStore.get(server.uri)).toEqual(before);
});

it('a ZIP64 export gets a sibling "-phone-only" file, shared after it (PM)', async () => {
  const server = await putServerZip();
  const z = mockStore.get(server.uri)!;
  const endAt = z.length - 22;
  const zip64 = z.slice();
  zip64[endAt + 8] = 0xff;
  zip64[endAt + 9] = 0xff;
  zip64[endAt + 10] = 0xff;
  zip64[endAt + 11] = 0xff;
  mockStore.set(server.uri, zip64);
  const r = await addPhoneOnly(server as never, DIR, 'nokaru-export-2026-03-10.zip', ENTRIES, lots);
  expect(r.outcome).toBe('sibling');
  expect(r.files.map((f) => f.uri)).toEqual([server.uri, 'file:///cache/share/nokaru-export-2026-03-10-phone-only.zip']);
});

it('no room on the phone for a merged copy: the sibling; no room at all: the export alone', async () => {
  const server = await putServerZip();
  const size = mockStore.get(server.uri)!.length;
  // Room for the small sibling (its bytes and the spare), not for a second copy of the export too
  expect(size).toBeGreaterThan(1);
  const r = await addPhoneOnly(server as never, DIR, 'x.zip', ENTRIES, () => 50 * 1024 * 1024 + entriesBytes(ENTRIES) + 1);
  expect(r.outcome).toBe('sibling');
  mockStore.clear();
  const again = await putServerZip();
  const none = await addPhoneOnly(again as never, DIR, 'x.zip', ENTRIES, () => 0);
  expect(none).toEqual({ files: [again], outcome: 'skipped' });
});

it('a failure part way shares the export as it is, says so, and leaves no half-made file', async () => {
  const server = await putServerZip();
  const broken: Entry[] = [...ENTRIES, { name: 'phone-only/progress-photos/2026-03-01-front-1.jpg', size: 10, open: () => { throw new Error('gone'); } }];
  const r = await addPhoneOnly(server as never, DIR, 'nokaru-export-2026-03-10.zip', broken, lots);
  expect(r).toEqual({ files: [server], outcome: 'skipped' });
  expect([...mockStore.keys()]).toEqual([server.uri]);
});
