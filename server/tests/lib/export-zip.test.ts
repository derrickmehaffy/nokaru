/**
 * The export's zip writer and CSV cells (docs/contracts/export.md §1, §2): a standard zip (CRC and
 * sizes right, read back exactly), only safe entry names, and a zip cut before its central directory
 * is rejected; formula injection escaped on text cells only.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { csvCell } from '../../src/lib/export/build';
import { ZipWriter, isSafeEntryName, readZip } from '../../src/lib/export/zip';

const build = async (entries: Array<[string, string | Buffer]>, finish = true) => {
  const chunks: Buffer[] = [];
  const zip = new ZipWriter((c) => void chunks.push(c), new Date('2026-12-20T10:00:00Z'));
  for (const [name, data] of entries) await zip.add(name, data);
  if (finish) await zip.finish();
  return Buffer.concat(chunks);
};

describe('ZipWriter', () => {
  it('writes entries that read back exactly, with an end record', async () => {
    const big = Buffer.alloc(200_000, 7);
    const out = await build([['manifest.json', '{"a":1}\n'], ['json/meal-entries.json', '[]\n'], ['photos/meals/abc123.jpg', big]]);
    const files = readZip(out);
    expect([...files.keys()]).toEqual(['manifest.json', 'json/meal-entries.json', 'photos/meals/abc123.jpg']);
    expect(files.get('manifest.json')!.toString()).toBe('{"a":1}\n');
    expect(files.get('photos/meals/abc123.jpg')!.equals(big)).toBe(true);
  });

  it('a standard unzip opens it (when unzip is installed)', async () => {
    const out = await build([['README.txt', 'hello\n'], ['csv/meals.csv', 'a,b\r\n']]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-zip-'));
    try {
      const file = path.join(dir, 'x.zip');
      fs.writeFileSync(file, out);
      let listing: string;
      try {
        listing = execFileSync('unzip', ['-t', file], { encoding: 'utf8' });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; // no unzip here: readZip covers it
        throw e;
      }
      expect(listing).toMatch(/No errors detected/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a stream cut before the central directory is not a zip', async () => {
    const cut = await build([['manifest.json', '{}']], false);
    expect(() => readZip(cut)).toThrow(/end record/);
  });

  it('only fixed names and ids: no traversal, no absolute path, no spaces or user text', async () => {
    for (const bad of ['../x', '/etc/passwd', 'json/../x', 'photos/a b.jpg', 'json/./x', 'café.json', '']) expect(isSafeEntryName(bad)).toBe(false);
    for (const ok of ['manifest.json', 'json/meal-entries.json', 'photos/meals/a1b2.jpg']) expect(isSafeEntryName(ok)).toBe(true);
    await expect(build([['../evil', 'x']])).rejects.toThrow(/unsafe/);
  });
});

describe('csvCell', () => {
  it('escapes a formula on text cells only; numbers and booleans stay as they are; quotes and commas are quoted', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) expect(csvCell(`${lead}1+1`).replace(/^"|"$/g, '').startsWith(`'${lead}`)).toBe(true);
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(12.5)).toBe('12.5');
    expect(csvCell(true)).toBe('true');
    expect(csvCell(null)).toBe('');
    expect(csvCell('rice, beans')).toBe('"rice, beans"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });
});
