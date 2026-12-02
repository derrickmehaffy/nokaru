/**
 * Security's conditions for the barcode module (#384 P9): no network code in it, ZXing core only at
 * an exact version, and product formats only.
 */
import fs from 'fs';
import path from 'path';

const MODULE = path.join(__dirname, '../../../../../modules/nokaru-barcode');

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'build' ? [] : sources(p);
    return /\.(kt|java|ts|xml|gradle)$/.test(e.name) ? [p] : [];
  });
}

/** The code only: comments may name what's banned, to say so. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '');

const BANNED = [/java\.net/, /okhttp/i, /HttpURLConnection/, /android\.net/, /WebView/, /\bfetch\(/, /XMLHttpRequest/, /<uses-permission/, /android:exported/];

it('has no network code, no permissions and no exported components', () => {
  const files = sources(MODULE);
  // index.ts, build.gradle, AndroidManifest.xml, BarcodeModule.kt
  expect(files.length).toBeGreaterThanOrEqual(4);
  for (const f of files) {
    const text = code(fs.readFileSync(f, 'utf8'));
    for (const re of BANNED) expect({ file: path.relative(MODULE, f), banned: re.source, found: re.test(text) }).toMatchObject({ found: false });
  }
});

it('depends on ZXing core alone, at an exact version', () => {
  // Comments may name what's forbidden (to say so); only the build lines count
  const gradle = fs.readFileSync(path.join(MODULE, 'android/build.gradle'), 'utf8').replace(/\/\/.*$/gm, '');
  const deps = [...gradle.matchAll(/^\s*(implementation|api|compileOnly|runtimeOnly)\s+['"]([^'"]+)['"]/gm)].map((m) => m[2]);
  expect(deps).toEqual(['com.google.zxing:core:3.5.3']);
  expect(gradle).not.toMatch(/zxing-android-embedded|com\.google\.mlkit|play-services/);
});

it('reads product barcodes only: EAN-13, EAN-8, UPC-A and UPC-E', () => {
  const kt = fs.readFileSync(path.join(MODULE, 'android/src/main/java/app/nokaru/barcode/BarcodeModule.kt'), 'utf8');
  const formats = [...kt.matchAll(/BarcodeFormat\.([A-Z_0-9]+)/g)].map((m) => m[1]);
  expect([...new Set(formats)].sort()).toEqual(['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E']);
  expect(kt).toMatch(/MAX_SIDE = 2048/);
  expect(kt).toMatch(/inSampleSize/);
  expect(kt).toMatch(/finally \{\s*try \{\s*file\?\.delete\(\)/);
});
