/**
 * Downloads the open-licence images of the golden photo set (photos/open-set.json): Wikimedia
 * Commons files (public domain, CC0, CC BY, CC BY-SA) and Open Food Facts nutrition photos
 * (CC BY-SA). About 8 MB in all, one https request per image, no redirects. Each file must match
 * the manifest's byte size and sha256, or it is refused.
 *
 *   npm run golden:photo:fetch-open -- --yes
 *
 * Writes to tests/golden/photos/images/open/<id>.<ext>, which is git-ignored: the images are never
 * committed, only the manifest and ATTRIBUTION.md. Needs `--yes`.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { sniffType } from '../../src/lib/image';
import { loadOpenSet, openImagePath } from './photo-set';

const USER_AGENT = 'nokaru-golden-eval/0.1 (open-licence test images; https://github.com/derrickmehaffy/nokaru)';
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function main(): Promise<void> {
  const { cases } = loadOpenSet();
  const missing = cases.filter((c) => {
    const file = openImagePath(c);
    return !fs.existsSync(file) || sha256(fs.readFileSync(file)) !== c.sha256;
  });
  const total = missing.reduce((n, c) => n + c.bytes, 0);
  console.log(`${cases.length - missing.length} of ${cases.length} images present; ${missing.length} to fetch (${(total / 1e6).toFixed(1)} MB).`);
  if (missing.length === 0) return;
  if (!process.argv.includes('--yes')) {
    console.error('Not downloading without --yes.');
    process.exit(2);
  }

  fs.mkdirSync(path.dirname(openImagePath(missing[0])), { recursive: true });
  for (const c of missing) {
    const res = await fetch(c.source.download, { redirect: 'error', headers: { 'user-agent': USER_AGENT } });
    if (!res.ok) throw new Error(`${c.id}: HTTP ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length !== c.bytes) throw new Error(`${c.id}: ${body.length} bytes, expected ${c.bytes}`);
    if (sha256(body) !== c.sha256) throw new Error(`${c.id}: sha256 mismatch`);
    const type = sniffType(body);
    if (!type || !c.file.endsWith(type === 'jpeg' ? '.jpg' : `.${type}`)) throw new Error(`${c.id}: ${type ?? 'unknown'} data in ${c.file}`);
    fs.writeFileSync(openImagePath(c), body);
    console.log(`${c.id}: ${body.length} bytes`);
  }
}

void main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
