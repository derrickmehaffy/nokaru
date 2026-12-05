/**
 * Downloads the 10 Nutrition5k overhead images the golden photo set uses (about 4.0 MB in all),
 * one public file each, from Google's bucket: never the 181 GB archive, depth images or videos.
 * Each file must have the byte size listed in cases.json and be a PNG, or it is refused.
 *
 *   npm run golden:photo:fetch -- --yes
 *
 * Needs explicit go-ahead (`--yes`): the download was agreed with the owner first. Writes to
 * tests/golden/photos/images/nutrition5k/<dish_id>.png, which is git-ignored: the images are never
 * committed, only cases.json and ATTRIBUTION.md (CC BY 4.0).
 */
import fs from 'node:fs';
import path from 'node:path';

import { loadCases, mealImagePath } from './photo-set';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function main(): Promise<void> {
  const cases = loadCases();
  const missing = cases.meals.filter((c) => {
    const file = mealImagePath(c.dishId);
    return !fs.existsSync(file) || fs.statSync(file).size !== c.bytes;
  });
  const total = missing.reduce((n, c) => n + c.bytes, 0);
  console.log(`${cases.meals.length - missing.length} of ${cases.meals.length} images present; ${missing.length} to fetch (${(total / 1e6).toFixed(1)} MB).`);
  if (missing.length === 0) return;
  if (!process.argv.includes('--yes')) {
    console.error('Not downloading without --yes (the download needs the owner\'s OK).');
    process.exit(2);
  }

  fs.mkdirSync(path.dirname(mealImagePath(missing[0].dishId)), { recursive: true });
  for (const c of missing) {
    const url = cases.source.urlTemplate.replace('{dishId}', c.dishId);
    const res = await fetch(url, { redirect: 'error' });
    if (!res.ok) throw new Error(`${c.dishId}: HTTP ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length !== c.bytes) throw new Error(`${c.dishId}: ${body.length} bytes, expected ${c.bytes}`);
    if (!body.subarray(0, 8).equals(PNG_MAGIC)) throw new Error(`${c.dishId}: not a PNG`);
    fs.writeFileSync(mealImagePath(c.dishId), body);
    console.log(`${c.dishId}: ${body.length} bytes`);
  }
}

void main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
