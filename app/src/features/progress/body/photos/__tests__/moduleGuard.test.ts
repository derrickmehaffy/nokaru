/**
 * Security's conditions for the progress-photo camera module (P10 PR B, design §4, C1–C6):
 * CameraX core, camera2 and lifecycle only, at one exact version, with video, extensions and ML Kit
 * excluded; no network code, permission or exported component; capture to a File in the cache only
 * (never MediaStore); no video or audio; no logging.
 */
import fs from 'fs';
import path from 'path';

const MODULE = path.join(__dirname, '../../../../../../modules/nokaru-body-camera');
const KT = path.join(MODULE, 'android/src/main/java/app/nokaru/bodycamera');

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'build' ? [] : sources(p);
    return /\.(kt|java|ts|xml|gradle)$/.test(e.name) ? [p] : [];
  });
}

/** The code only: comments may name what's banned, to say so. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '');

const BANNED = [
  // Network (C1)
  /java\.net/, /okhttp/i, /HttpURLConnection/, /android\.net\.(?!Uri\b)/, /WebView/, /\bfetch\(/, /XMLHttpRequest/,
  // No permission or exported component of its own (C5)
  /<uses-permission/, /android:exported/, /<service/, /<provider/, /<receiver/,
  // Capture to a File only (C2), no video or audio
  /MediaStore/, /ContentValues/, /contentResolver/i, /VideoCapture/, /\bRecorder\b/, /AudioRecord/, /ImageAnalysis/,
  // Google components (C1)
  /com\.google\.mlkit/, /play-services/, /gms/,
  // No logging (C6)
  /android\.util\.Log\b/, /\bLog\.[dviwe]\(/, /println\(/, /printStackTrace/, /console\./,
];

it('has no network code, permission, exported component, MediaStore, video, audio or logging', () => {
  const files = sources(MODULE);
  // index.ts, build.gradle, AndroidManifest.xml, BodyCameraModule.kt, BodyCameraView.kt
  expect(files.length).toBeGreaterThanOrEqual(5);
  for (const f of files) {
    const text = code(fs.readFileSync(f, 'utf8'));
    for (const re of BANNED) expect({ file: path.relative(MODULE, f), banned: re.source, found: re.test(text) }).toMatchObject({ found: false });
  }
});

it('C1: CameraX core, camera2 and lifecycle alone, at one exact version; video, extensions and ML Kit excluded', () => {
  const gradle = fs.readFileSync(path.join(MODULE, 'android/build.gradle'), 'utf8').replace(/\/\/.*$/gm, '');
  const deps = [...gradle.matchAll(/^\s*(implementation|api|compileOnly|runtimeOnly)\s*\(?\s*['"]([^'"]+)['"]/gm)].map((m) => m[2]);
  expect(deps).toEqual(['androidx.camera:camera-core:1.7.0', 'androidx.camera:camera-camera2:1.7.0', 'androidx.camera:camera-lifecycle:1.7.0']);
  // Not camera-view: every release depends on camera-video
  expect(gradle).not.toMatch(/camera-view|com\.google\.mlkit|play-services/);
  const excluded = [...gradle.matchAll(/exclude group: 'androidx\.camera', module: '([^']+)'/g)].map((m) => m[1]).sort();
  expect(excluded).toEqual(['camera-extensions', 'camera-mlkit-vision', 'camera-video']);
});

it('C2: ImageCapture writes to a File in cacheDir only; the module keeps files in noBackupFilesDir and deletes the source in finally', () => {
  const view = code(fs.readFileSync(path.join(KT, 'BodyCameraView.kt'), 'utf8'));
  expect(view).toMatch(/OutputFileOptions\.Builder\(file\)/);
  expect(view).toMatch(/File\(context\.cacheDir, CAPTURE_DIR\)/);
  expect(view).not.toMatch(/getExternal|externalCacheDir|Environment\./);
  const mod = code(fs.readFileSync(path.join(KT, 'BodyCameraModule.kt'), 'utf8'));
  expect(mod).toMatch(/File\(context\.noBackupFilesDir, DIR\)/);
  expect(mod).toMatch(/finally \{\s*try \{\s*source\?\.delete\(\)/);
  expect(mod).toMatch(/SecureRandom/);
  expect(mod).toMatch(/\^\[0-9a-f\]\{32\}\\\\\.jpg\$/);
  expect(mod).not.toMatch(/getExternal|externalCacheDir|Environment\.|filesDir\b(?!.*noBackup)/);
});

it('C3: the camera is unbound on unmount and on background', () => {
  const view = code(fs.readFileSync(path.join(KT, 'BodyCameraView.kt'), 'utf8'));
  expect(view).toMatch(/Lifecycle\.Event\.ON_STOP -> stop\(\)/);
  expect(view).toMatch(/p\.unbind\(pv, ic\)/);
  expect(view).toMatch(/fun release\(\)[\s\S]*registry\.currentState = Lifecycle\.State\.DESTROYED/);
  const mod = code(fs.readFileSync(path.join(KT, 'BodyCameraModule.kt'), 'utf8'));
  expect(mod).toMatch(/OnViewDestroys \{ view: BodyCameraView ->\s*view\.release\(\)/);
});

it('S4: keep() takes only a regular file:// file inside cacheDir, at most 20 MB (QA 1 on #475: these lines were unpinned)', () => {
  const mod = code(fs.readFileSync(path.join(KT, 'BodyCameraModule.kt'), 'utf8'));
  // The scheme: file only
  expect(mod).toMatch(/if \(parsed\.scheme != "file"\) return null/);
  // Inside the cache folder, after resolving `..` and links
  expect(mod).toMatch(/val file = File\(path\)\.canonicalFile/);
  expect(mod).toMatch(/val cache = context\.cacheDir\.canonicalFile/);
  expect(mod).toMatch(/return if \(file\.path\.startsWith\(cache\.path \+ File\.separator\) && file\.isFile\) file else null/);
  // The size cap, checked before the copy
  expect(mod).toMatch(/private const val MAX_BYTES = 20L \* 1024 \* 1024/);
  expect(mod).toMatch(/file\.length\(\) > MAX_BYTES -> promise\.resolve\(mapOf\("error" to "too_big"\)\)/);
  expect(mod.indexOf('file.length() > MAX_BYTES')).toBeLessThan(mod.indexOf('file.copyTo('));
  // Refused before anything is read
  expect(mod).toMatch(/file == null -> promise\.resolve\(mapOf\("error" to "not_allowed"\)\)/);
});

it('the capture answers its upright size, so the app can resize it (QA 1 on #475)', () => {
  const view = code(fs.readFileSync(path.join(KT, 'BodyCameraView.kt'), 'utf8'));
  expect(view).toMatch(/"width" to w, "height" to h/);
  expect(view).toMatch(/ORIENTATION_ROTATE_90, ExifInterface\.ORIENTATION_ROTATE_270/);
  expect(view).toMatch(/inJustDecodeBounds = true/);
});
